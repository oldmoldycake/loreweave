import asyncio
import uuid
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager

import anyio.to_thread
import httpx
import pytest
import uvicorn
from botocore.exceptions import ClientError, ReadTimeoutError
from fastapi import FastAPI
from sqlalchemy import text

from app.core.config import get_settings
from app.main import create_app
from app.services import storage
from tests.conftest import CSRF_HEADER, app_client
from tests.test_media import _png, _upload_target, media_env  # noqa: F401  (fixture reuse)


@pytest.fixture
def key_prefix() -> str:
    return f"worlds/{uuid.uuid4()}/media/{uuid.uuid4()}"


@asynccontextmanager
async def _hanging_storage(*, read_timeout: float = 1, start: bytes = b"") -> AsyncIterator[list]:
    """Storage that takes every connection, sends `start` and then nothing
    more. Yields the connections so far. The time to give up is shorter than
    the real one, which test_when_to_give_up_on_storage checks."""
    connections: list[asyncio.StreamWriter] = []

    def connected(_, writer: asyncio.StreamWriter) -> None:
        connections.append(writer)
        writer.write(start)

    server = await asyncio.start_server(connected, "127.0.0.1", 0)
    port = server.sockets[0].getsockname()[1]
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(get_settings(), "s3_endpoint_url", f"http://127.0.0.1:{port}")
        patch.setattr(storage, "READ_TIMEOUT", read_timeout)
        patch.setattr(storage, "_client", None)
        try:
            yield connections
        finally:
            server.close()
            for writer in connections:
                writer.close()


async def _until(condition: Callable[[], bool]) -> None:
    for _ in range(1000):
        if condition():
            return
        await asyncio.sleep(0.01)
    raise AssertionError("still not so after 10 seconds")


async def test_put_get_roundtrip(key_prefix: str) -> None:
    key = f"{key_prefix}/original.png"
    await storage.put_object(key, b"png-bytes", "image/png")
    assert await storage.get_object_bytes(key) == b"png-bytes"
    await storage.delete_object(key)


async def test_stream_yields_all_chunks(key_prefix: str) -> None:
    key = f"{key_prefix}/original.png"
    payload = b"x" * 200_000  # > 2 chunks at 64 KiB
    await storage.put_object(key, payload, "image/png")
    stream, size = await storage.open_object_stream(key)
    chunks = [c async for c in stream]
    assert size == len(payload)
    assert len(chunks) >= 2
    assert b"".join(chunks) == payload
    await storage.delete_object(key)


async def test_missing_key_raises_before_streaming(key_prefix: str) -> None:
    with pytest.raises(ClientError) as excinfo:
        await storage.open_object_stream(f"{key_prefix}/nope.png")
    assert excinfo.value.response["Error"]["Code"] in ("NoSuchKey", "404")
    assert excinfo.value.response["ResponseMetadata"]["RetryAttempts"] == 0


async def test_delete_is_idempotent(key_prefix: str) -> None:
    # S3 semantics: deleting a missing key succeeds.
    await storage.delete_object(f"{key_prefix}/never-existed.png")


def test_when_to_give_up_on_storage() -> None:
    config = storage.client().meta.config
    assert (config.connect_timeout, config.read_timeout) == (10, 20)
    assert config.retries["total_max_attempts"] == 2


def test_each_storage_call_at_once_keeps_its_connection() -> None:
    at_once = storage._reads.total_tokens + storage._writes.total_tokens
    assert storage.client().meta.config.max_pool_connections >= at_once


async def test_the_site_works_while_storage_hangs(media_env, database_engine) -> None:  # noqa: F811
    client, _, world, entity = media_env
    files = {"file": ("art.png", _png(), "image/png")}
    uploads = {}
    for kind in ("entity", "new map", "cover"):
        url, fields, _ = await _upload_target(client, world, entity, kind)
        resp = await client.post(url, files=files, data=fields)
        assert resp.status_code in (200, 201), resp.text
        uploads[kind] = resp.json()["id"]
    async with database_engine.begin() as conn:
        for made_ready in (
            "UPDATE media SET thumb_status = 'ready', thumb_key = object_key",
            "UPDATE maps SET image_status = 'ready', thumb_key = object_key",
            "UPDATE worlds SET cover_status = 'ready', cover_thumb_key = cover_object_key,"
            " published = true",
        ):
            await conn.execute(text(made_ready))
    media, world_map = f"media/{uploads['entity']}", f"maps/{uploads['new map']}"
    private, public = f"/api/worlds/{world['id']}", f"/api/public/{world['slug']}"
    urls = [f"{private}/{world_map}/file"]
    for base in (private, public):
        urls += [f"{base}/{media}/file", f"{base}/{media}/thumb"]
        urls += [f"{base}/{world_map}/render", f"{base}/{world_map}/thumb"]
        urls += [f"{base}/cover", f"{base}/cover/thumb"]

    app = create_app()
    async with (
        app_client(headers=CSRF_HEADER, app=app) as visitor,
        _hanging_storage(read_timeout=3) as connections,
    ):
        visitor.cookies = client.cookies
        images = [asyncio.create_task(visitor.get(url)) for url in urls * 2]
        await _until(lambda: len(connections) >= len(images))
        assert app.state.engine.pool.checkedout() == 0
        async with asyncio.timeout(1):
            assert (await visitor.get("/api/readyz")).status_code == 200
        answers = await asyncio.gather(*images)
        assert len(connections) == 2 * len(images)  # two tries each
    assert {(answer.status_code, answer.text) for answer in answers} == {
        (502, '{"detail":"The image storage isn\'t answering"}')
    }


@asynccontextmanager
async def _served(app: FastAPI) -> AsyncIterator[httpx.AsyncClient]:
    """A client that gets its answers from `app` over a real connection."""
    server = uvicorn.Server(uvicorn.Config(app, port=0, log_level="critical"))
    serving = asyncio.create_task(server.serve())
    await _until(lambda: server.started)
    port = server.servers[0].sockets[0].getsockname()[1]
    try:
        async with httpx.AsyncClient(base_url=f"http://127.0.0.1:{port}") as visitor:
            yield visitor
    finally:
        server.should_exit = True
        await serving


async def test_an_image_that_storage_cuts_off_looks_cut_off(media_env) -> None:  # noqa: F811
    client, _, world, entity = media_env
    url, _, _ = await _upload_target(client, world, entity, "cover")
    assert (await client.post(url, files={"file": ("a.png", _png(), "image/png")})).is_success
    await client.patch(f"/api/worlds/{world['id']}", json={"published": True})
    half = b"HTTP/1.1 200 OK\r\nContent-Length: 200000\r\n\r\n" + b"x" * 100_000
    async with (
        _served(create_app()) as visitor,
        _hanging_storage(read_timeout=0.2, start=half),
        visitor.stream("GET", f"/api/public/{world['slug']}/cover") as download,
    ):
        assert (download.status_code, download.headers["content-length"]) == (200, "200000")
        with pytest.raises(httpx.RemoteProtocolError):
            await download.aread()


async def test_uploads_say_so_when_storage_hangs(media_env) -> None:  # noqa: F811
    client, _, world, entity = media_env
    kinds = ("entity", "new map", "map image", "cover")
    targets = [await _upload_target(client, world, entity, kind) for kind in kinds]
    async with _hanging_storage(read_timeout=0.2):
        answers = await asyncio.gather(
            *(
                client.post(url, files={"file": ("art.png", _png(), "image/png")}, data=fields)
                for url, fields, _ in targets
            )
        )
    assert [(answer.status_code, answer.json()["detail"]) for answer in answers] == [
        (502, "Object storage upload failed")
    ] * len(kinds)


@pytest.mark.parametrize(
    ("code", "answer"),
    [
        ("NoSuchKey", (404, "Object missing from storage")),
        ("AccessDenied", (502, "The image storage isn't answering")),
    ],
)
async def test_an_image_storage_refuses(media_env, monkeypatch, code, answer) -> None:  # noqa: F811
    client, _, world, entity = media_env
    url, _, _ = await _upload_target(client, world, entity, "cover")
    assert (await client.post(url, files={"file": ("a.png", _png(), "image/png")})).is_success

    async def refuse(key: str):
        raise ClientError({"Error": {"Code": code}}, "GetObject")

    monkeypatch.setattr(storage, "open_object_stream", refuse)
    resp = await client.get(url)
    assert (resp.status_code, resp.json()["detail"]) == answer


async def test_hanging_calls_take_no_threads_from_other_work() -> None:
    shared = anyio.to_thread.current_default_thread_limiter()
    async with _hanging_storage(read_timeout=0.5) as connections:
        calls = [
            asyncio.create_task(call)
            for call in (
                storage.get_object_bytes("a"),
                storage.open_object_stream("a"),
                storage.put_object("a", b"", "image/png"),
                storage.delete_object("a"),
            )
        ]
        await _until(lambda: len(connections) >= len(calls))
        assert shared.borrowed_tokens == 0
        ends = await asyncio.gather(*calls, return_exceptions=True)
    assert [type(end) for end in ends] == [ReadTimeoutError] * len(calls)


async def test_a_download_that_stalls_takes_no_threads_from_other_work() -> None:
    head = b"HTTP/1.1 200 OK\r\nContent-Length: 100000\r\n\r\n"
    async with _hanging_storage(read_timeout=0.5, start=head + b"x" * 70_000):
        stream, _ = await storage.open_object_stream("a")
        assert len(await anext(stream)) == 64 * 1024
        rest = asyncio.create_task(anext(stream))
        await asyncio.sleep(0.1)
        assert not rest.done()
        assert anyio.to_thread.current_default_thread_limiter().borrowed_tokens == 0
        with pytest.raises(ReadTimeoutError):
            await rest


async def test_an_upload_doesnt_wait_for_hanging_downloads(monkeypatch) -> None:
    monkeypatch.setattr(storage._reads, "total_tokens", 1)
    async with _hanging_storage(read_timeout=0.5):
        reads = [asyncio.create_task(storage.get_object_bytes("a")) for _ in range(2)]
        await _until(lambda: storage._reads.statistics().tasks_waiting == 1)
        upload = asyncio.create_task(storage.put_object("a", b"", "image/png"))
        await _until(lambda: storage._writes.borrowed_tokens == 1)
        assert storage._reads.statistics().tasks_waiting == 1
        await asyncio.gather(*reads, upload, return_exceptions=True)

import gzip
from pathlib import Path

import httpx
import pytest
from fastapi import FastAPI
from fastapi.responses import FileResponse, Response, StreamingResponse

from app.core.compress import CompressMiddleware
from app.main import create_app
from app.spa import mount_spa
from tests.conftest import app_client

SCRIPT = "console.log('hello');\n" * 10_000  # several of FileResponse's chunks


@pytest.fixture
async def files(tmp_path: Path):
    (tmp_path / "assets").mkdir()
    (tmp_path / "index.html").write_text("<!doctype html>" + "<p>hi</p>" * 500)
    (tmp_path / "assets" / "app.js").write_text(SCRIPT)
    (tmp_path / "assets" / "font.woff2").write_bytes(b"f" * 5000)

    app = FastAPI()
    app.add_middleware(CompressMiddleware)

    @app.get("/api/tiny")
    async def tiny() -> dict:
        return {"ok": True}

    @app.get("/api/image")
    async def image() -> Response:
        async def chunks():
            for _ in range(3):
                yield b"i" * 5000

        headers = {"ETag": '"abc"'}
        return StreamingResponse(chunks(), media_type="image/webp", headers=headers)

    @app.get("/api/unknown")
    async def unknown() -> Response:
        # A font, to an image whose Python doesn't know its file type.
        return Response(b"f" * 5000, media_type="application/octet-stream")

    @app.get("/api/big.json")
    async def big() -> FileResponse:
        return FileResponse(tmp_path / "assets" / "app.js", media_type="application/json")

    mount_spa(app, tmp_path)
    transport = httpx.ASGITransport(app=app)
    # httpx asks for gzip by default, and unpacks it.
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
        yield c


async def _raw(client: httpx.AsyncClient, url: str, **headers: str) -> tuple[httpx.Response, bytes]:
    async with client.stream("GET", url, headers=headers) as r:
        return r, b"".join([chunk async for chunk in r.aiter_raw()])


@pytest.mark.parametrize("url", ["/assets/app.js", "/worlds/some-page", "/api/big.json"])
async def test_text_is_compressed(files, url) -> None:
    r, body = await _raw(files, url)
    plain, plain_body = await _raw(files, url, **{"Accept-Encoding": "identity"})
    assert r.headers["content-encoding"] == "gzip"
    assert "content-encoding" not in plain.headers
    assert gzip.decompress(body) == plain_body
    assert len(body) < len(plain_body) / 5
    # Caches must keep the two apart.
    assert r.headers["vary"] == plain.headers["vary"] == "Accept-Encoding"


async def test_cache_headers_survive(files) -> None:
    r = await files.get("/assets/app.js")
    assert r.headers["cache-control"] == "public, max-age=31536000, immutable"
    again = await files.get("/assets/app.js", headers={"If-None-Match": r.headers["etag"]})
    assert again.status_code == 304


@pytest.mark.parametrize("url", ["/assets/font.woff2", "/api/unknown", "/api/image", "/api/tiny"])
async def test_what_compression_would_not_help_is_left_alone(files, url) -> None:
    r = await files.get(url)
    assert r.status_code == 200
    assert "content-encoding" not in r.headers


async def test_image_etag_is_untouched(files) -> None:
    """The media routes compare it to If-None-Match exactly."""
    assert (await files.get("/api/image")).headers["etag"] == '"abc"'


async def test_partial_responses_are_not_compressed(files) -> None:
    r, body = await _raw(files, "/assets/app.js", Range="bytes=10-3009")
    assert r.status_code == 206
    assert "content-encoding" not in r.headers
    assert body.decode() == SCRIPT[10:3010]


async def test_compressed_download_cannot_be_resumed_with_plain_bytes(files) -> None:
    etag = (await files.get("/assets/app.js")).headers["etag"]
    r, _ = await _raw(files, "/assets/app.js", **{"Range": "bytes=500-", "If-Range": etag})
    assert r.status_code == 200  # the whole file again, not a piece


async def test_the_app_compresses_api_responses(database_engine) -> None:
    async with app_client(app=create_app()) as client:
        r = await client.get("/api/openapi.json")
        assert r.headers["content-encoding"] == "gzip"
        assert r.json()["info"]["title"] == "Loreweave"
        # The CSRF and rate limit layers turn every response into a stream, so
        # from outside them the size of this one couldn't be seen.
        r = await client.get("/api/auth/me")
        assert r.status_code == 401
        assert "content-encoding" not in r.headers

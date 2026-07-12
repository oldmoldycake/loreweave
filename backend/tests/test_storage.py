import uuid

import pytest
from botocore.exceptions import ClientError

from app.services import storage


@pytest.fixture
def key_prefix() -> str:
    return f"worlds/{uuid.uuid4()}/media/{uuid.uuid4()}"


async def test_put_get_roundtrip(key_prefix: str) -> None:
    key = f"{key_prefix}/original.png"
    await storage.put_object(key, b"png-bytes", "image/png")
    assert await storage.get_object_bytes(key) == b"png-bytes"
    await storage.delete_object(key)


async def test_stream_yields_all_chunks(key_prefix: str) -> None:
    key = f"{key_prefix}/original.png"
    payload = b"x" * 200_000  # > 2 chunks at 64 KiB
    await storage.put_object(key, payload, "image/png")
    chunks = [c async for c in await storage.open_object_stream(key)]
    assert len(chunks) >= 2
    assert b"".join(chunks) == payload
    await storage.delete_object(key)


async def test_missing_key_raises_before_streaming(key_prefix: str) -> None:
    with pytest.raises(ClientError) as excinfo:
        await storage.open_object_stream(f"{key_prefix}/nope.png")
    assert excinfo.value.response["Error"]["Code"] in ("NoSuchKey", "404")


async def test_delete_is_idempotent(key_prefix: str) -> None:
    # S3 semantics: deleting a missing key succeeds.
    await storage.delete_object(f"{key_prefix}/never-existed.png")

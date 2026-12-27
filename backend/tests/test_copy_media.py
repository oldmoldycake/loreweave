"""scripts/copy_media.py against real object storage: a scratch bucket plays the
old server, the app's own bucket is the destination."""

import uuid

import pytest

from app.core.config import get_settings
from app.services import storage
from scripts.copy_media import copy_bucket


@pytest.fixture
def old_bucket():
    client = storage.client()
    name = f"old-{uuid.uuid4().hex[:12]}"
    client.create_bucket(Bucket=name)
    yield name
    for obj in client.list_objects_v2(Bucket=name).get("Contents", []):
        client.delete_object(Bucket=name, Key=obj["Key"])
    client.delete_bucket(Bucket=name)


async def test_copies_missing_and_changed_objects_only(old_bucket):
    client, bucket = storage.client(), get_settings().s3_bucket
    prefix = f"test-copy/{uuid.uuid4()}"
    keys = [f"{prefix}/{name}" for name in ("new.png", "same.png", "truncated.png")]
    for key in keys:
        client.put_object(Bucket=old_bucket, Key=key, Body=b"original", ContentType="image/png")
    client.put_object(Bucket=bucket, Key=keys[1], Body=b"original")
    client.put_object(Bucket=bucket, Key=keys[2], Body=b"orig")  # interrupted copy

    try:
        assert copy_bucket(client, old_bucket, client, bucket) == (2, 1)
        for key in keys:
            assert await storage.get_object_bytes(key) == b"original"
        assert client.head_object(Bucket=bucket, Key=keys[0])["ContentType"] == "image/png"
        # The source is untouched, and running it again is a no-op.
        assert copy_bucket(client, old_bucket, client, bucket) == (0, 3)
    finally:
        for key in keys:
            await storage.delete_object(key)

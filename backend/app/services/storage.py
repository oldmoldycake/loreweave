"""The ONLY module that talks to object storage (S3).

boto3 (sync) over aioboto3: boto3 is first-party-maintained and stable; our
media calls are short and few per request, so `anyio.to_thread` offloading
is enough. Swapping in presigned URLs later only touches this file and the
two serve routes (see the deferred-optimization note in app/api/media.py).
"""

import functools
from collections.abc import AsyncIterator

import anyio
import anyio.to_thread
import boto3
from botocore.config import Config
from botocore.exceptions import ClientError

from app.core.config import get_settings

# A storage server can hang instead of failing. A try ends when it takes this
# many seconds to connect, or to send the next piece of an answer. While a file
# is being uploaded, the first of the two also limits how long storage may take
# in nothing, so it leaves room for a pause.
CONNECT_TIMEOUT = 10
READ_TIMEOUT = 20

# Its own threads, so that calls that hang leave anyio's shared ones to
# everything else. Writes don't queue behind reads: an upload holds a database
# connection until its write ends.
_THREADS = 40
_reads = anyio.CapacityLimiter(_THREADS)
_writes = anyio.CapacityLimiter(_THREADS)

_client = None


def client():
    global _client
    if _client is None:
        settings = get_settings()
        _client = boto3.client(
            "s3",
            endpoint_url=settings.s3_endpoint_url,
            aws_access_key_id=settings.s3_access_key,
            aws_secret_access_key=settings.s3_secret_key,
            region_name=settings.s3_region,
            config=Config(
                # Self-hosted S3 servers serve buckets by path, not virtual host.
                s3={"addressing_style": "path"},
                connect_timeout=CONNECT_TIMEOUT,
                read_timeout=READ_TIMEOUT,
                # One for each thread: a connection beyond these isn't kept.
                max_pool_connections=2 * _THREADS,
                # Two tries. Its "max_attempts" would be the tries after the first.
                retries={"total_max_attempts": 2},
            ),
        )
    return _client


async def put_object(key: str, data: bytes, content_type: str) -> None:
    settings = get_settings()
    await anyio.to_thread.run_sync(
        functools.partial(
            client().put_object,
            Bucket=settings.s3_bucket,
            Key=key,
            Body=data,
            ContentType=content_type,
        ),
        limiter=_writes,
    )


async def get_object_bytes(key: str) -> bytes:
    settings = get_settings()

    def _read() -> bytes:
        obj = client().get_object(Bucket=settings.s3_bucket, Key=key)
        try:
            return obj["Body"].read()
        finally:
            obj["Body"].close()

    return await anyio.to_thread.run_sync(_read, limiter=_reads)


async def open_object_stream(
    key: str, chunk_size: int = 64 * 1024
) -> tuple[AsyncIterator[bytes], int | None]:
    """(content, size in bytes if storage says it). The S3 GET runs EAGERLY
    (missing keys raise ClientError here, where the route can still turn them
    into a 404); bytes then stream lazily."""
    settings = get_settings()
    obj = await anyio.to_thread.run_sync(
        functools.partial(client().get_object, Bucket=settings.s3_bucket, Key=key),
        limiter=_reads,
    )
    body = obj["Body"]

    async def _iterate() -> AsyncIterator[bytes]:
        try:
            while True:
                chunk = await anyio.to_thread.run_sync(body.read, chunk_size, limiter=_reads)
                if not chunk:
                    return
                yield chunk
        finally:
            body.close()  # only closes the socket: no thread to wait for

    return _iterate(), obj.get("ContentLength")


def is_missing(exc: ClientError) -> bool:
    """Whether storage works but doesn't have that key."""
    return exc.response.get("Error", {}).get("Code") in ("NoSuchKey", "404")


async def delete_object(key: str) -> None:
    settings = get_settings()
    await anyio.to_thread.run_sync(
        functools.partial(client().delete_object, Bucket=settings.s3_bucket, Key=key),
        limiter=_writes,
    )

"""Enqueue seam for arq background jobs.

Routes depend on `get_enqueuer` (never on arq directly), so API tests
override this dependency with a recording stub — no Redis in the API test
path. The pool is created lazily on FIRST enqueue: the API must boot and
serve without Redis.

CONTRACT — enqueue failure must NOT fail the request path. The `enqueue`
callable NEVER raises for infrastructure failures (Redis down, pool
creation failed, enqueue failed): it logs the exception and returns False.
True means the job was queued. Callers decide what False means for their
resource — e.g. the media upload path sets thumb_status='failed' and the
upload still succeeds without Redis. The recording stub used in tests
returns True to match the successful-enqueue shape.

The worker reads the same queue, so what both sides have to agree on is here
too: how to log in to Redis, and how a job is written. Anything that reads or
writes a job or a result needs serialize_job and deserialize_job; arq's own
default is pickle."""

import asyncio
import json
from collections.abc import Awaitable, Callable
from typing import Annotated, Any

import structlog
from arq import create_pool
from arq.connections import RedisSettings
from fastapi import Depends, Request

from app.core.config import get_settings

logger = structlog.get_logger()

EnqueueFn = Callable[..., Awaitable[bool]]

# Far more than any job needs: their arguments are ids.
_MAX_JOB_BYTES = 64 * 1024


def serialize_job(job: dict[str, Any]) -> bytes:
    """Arguments have to be ids or other plain values, not lists or objects.
    Also used for results. The one of a failed job is an exception, which goes
    as its text."""
    data = json.dumps(job, default=str).encode()
    deserialize_job(data)  # raises here what the worker would otherwise drop
    return data


def deserialize_job(data: bytes) -> dict[str, Any]:
    """Raises on anything but a job as arq builds it, types included: arq drops
    what this refuses, and relies on the rest."""
    if len(data) > _MAX_JOB_BYTES:
        raise ValueError(f"job of {len(data)} bytes")
    job = json.loads(data)
    function, args, kwargs, job_try, enqueued_ms = (job[key] for key in ("f", "a", "k", "t", "et"))
    if not (
        isinstance(function, str)
        and isinstance(args, list)
        and not any(isinstance(arg, list | dict) for arg in args)
        and isinstance(kwargs, dict)
        and isinstance(job_try, int | None)
        and isinstance(enqueued_ms, int)
        and 0 <= enqueued_ms < 10**13  # the year 2286
    ):
        raise ValueError("malformed job")
    return job


def redis_settings() -> RedisSettings:
    settings = get_settings()
    redis = RedisSettings.from_dsn(settings.redis_url)
    redis.password = redis.password or settings.redis_password or None
    return redis


async def _get_pool(request: Request):
    pool = getattr(request.app.state, "arq_pool", None)
    if pool is not None:
        return pool
    # No await between the check and the set, so this lazy lock creation
    # cannot interleave within one event loop — at most one lock per app.
    lock = getattr(request.app.state, "arq_pool_lock", None)
    if lock is None:
        lock = asyncio.Lock()
        request.app.state.arq_pool_lock = lock
    async with lock:
        # Double-check: a concurrent first enqueue may have won the race.
        pool = getattr(request.app.state, "arq_pool", None)
        if pool is None:
            redis = redis_settings()
            # Bound request-path latency when Redis is down: two quick
            # attempts, then report failure (arq defaults to 5 x 1s).
            redis.conn_retries = 2
            pool = await create_pool(
                redis, job_serializer=serialize_job, job_deserializer=deserialize_job
            )
            request.app.state.arq_pool = pool
        return pool


async def _enqueue_via_pool(request: Request, job_name: str, *args: object) -> bool:
    try:
        pool = await _get_pool(request)
        await pool.enqueue_job(job_name, *args)
    except Exception:
        logger.exception("arq_enqueue_failed", job_name=job_name)
        return False
    return True


def get_enqueuer(request: Request) -> EnqueueFn:
    async def enqueue(job_name: str, *args: object) -> bool:
        return await _enqueue_via_pool(request, job_name, *args)

    return enqueue


Enqueuer = Annotated[EnqueueFn, Depends(get_enqueuer)]

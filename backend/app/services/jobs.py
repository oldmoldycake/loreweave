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
returns True to match the successful-enqueue shape."""

import asyncio
from collections.abc import Awaitable, Callable
from typing import Annotated

import structlog
from fastapi import Depends, Request

from app.core.config import get_settings

logger = structlog.get_logger()

EnqueueFn = Callable[..., Awaitable[bool]]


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
            from arq import create_pool
            from arq.connections import RedisSettings

            redis_settings = RedisSettings.from_dsn(get_settings().redis_url)
            # Bound request-path latency when Redis is down: two quick
            # attempts, then report failure (arq defaults to 5 x 1s).
            redis_settings.conn_retries = 2
            pool = await create_pool(redis_settings)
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

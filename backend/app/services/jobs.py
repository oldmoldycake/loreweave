"""Enqueue seam for arq background jobs.

Routes depend on `get_enqueuer` (never on arq directly), so API tests
override this dependency with a recording stub — no Redis in the API test
path. The pool is created lazily on FIRST enqueue: the API must boot and
serve without Redis."""

from collections.abc import Awaitable, Callable
from typing import Annotated

from fastapi import Depends, Request

from app.core.config import get_settings

EnqueueFn = Callable[..., Awaitable[None]]


async def _enqueue_via_pool(request: Request, job_name: str, *args: object) -> None:
    pool = getattr(request.app.state, "arq_pool", None)
    if pool is None:
        from arq import create_pool
        from arq.connections import RedisSettings

        pool = await create_pool(RedisSettings.from_dsn(get_settings().redis_url))
        request.app.state.arq_pool = pool
    await pool.enqueue_job(job_name, *args)


def get_enqueuer(request: Request) -> EnqueueFn:
    async def enqueue(job_name: str, *args: object) -> None:
        await _enqueue_via_pool(request, job_name, *args)

    return enqueue


Enqueuer = Annotated[EnqueueFn, Depends(get_enqueuer)]

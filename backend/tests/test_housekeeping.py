"""The worker's scheduled jobs: lost image jobs and expired sessions."""

import pytest
from arq import create_pool
from arq.connections import RedisSettings
from arq.constants import default_queue_name, job_key_prefix
from arq.jobs import Job
from arq.worker import Worker
from sqlalchemy import text
from sqlalchemy.ext.asyncio import async_sessionmaker

from app import worker
from app.core.config import get_settings
from tests.test_covers import _upload_cover
from tests.test_maps import _png, _upload_map, maps_env  # noqa: F401  (fixture reuse)

_JOBS = {
    "media": "generate_thumbnail",
    "maps": "process_map_image",
    "worlds": "process_cover_image",
}
_STATUS = {"media": "thumb_status", "maps": "image_status", "worlds": "cover_status"}


class FakeRedis:
    """Just the two calls the rescue makes itself."""

    def __init__(self) -> None:
        self.keys: set[str] = set()
        self.enqueued: list[tuple] = []

    async def set(self, key, value, *, nx, ex):
        if key in self.keys:
            return None
        self.keys.add(key)
        return True

    async def enqueue_job(self, *job):
        self.enqueued.append(job)


async def _add_media(client, world, entity_name="Frodo"):
    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    entity = await client.post(
        f"/api/worlds/{world['id']}/entities",
        json={"entity_type_id": types[0]["id"], "name": entity_name},
    )
    resp = await client.post(
        f"/api/worlds/{world['id']}/entities/{entity.json()['id']}/media",
        files={"file": ("a.png", _png(), "image/png")},
    )
    assert resp.status_code == 201
    return resp.json()["id"]


async def _make_older(database_engine, table, row_id):
    column = "created_at" if table == "media" else "updated_at"
    async with database_engine.begin() as conn:
        await conn.execute(
            text(f"UPDATE {table} SET {column} = now() - interval '6 minutes' WHERE id = :i"),
            {"i": row_id},
        )


async def _status(database_engine, table, row_id):
    async with database_engine.connect() as conn:
        return await conn.scalar(
            text(f"SELECT {_STATUS[table]} FROM {table} WHERE id = :i"), {"i": row_id}
        )


@pytest.fixture
async def images(maps_env):  # noqa: F811
    """One image of each kind, all pending: {table: row id}."""
    client, _, world = maps_env
    map_id = (await _upload_map(client, world)).json()["id"]
    media_id = await _add_media(client, world)
    assert (await _upload_cover(client, world)).status_code == 200
    return {"media": media_id, "maps": map_id, "worlds": world["id"]}


@pytest.fixture
def rescue(database_engine, monkeypatch):
    """Runs the rescue; `queued` are the jobs still in the queue."""
    redis = FakeRedis()

    async def run(queued=frozenset()):
        async def _queued(_):
            return set(queued)

        monkeypatch.setattr(worker, "_queued_jobs", _queued)
        redis.keys.discard("loreweave:rescue-lock")  # it only lasts a minute
        redis.enqueued.clear()
        sessionmaker = async_sessionmaker(database_engine, expire_on_commit=False)
        await worker.rescue_stuck_images({"redis": redis, "sessionmaker": sessionmaker})
        return redis.enqueued

    run.redis = redis
    return run


@pytest.mark.parametrize("table", _JOBS)
async def test_lost_job_is_queued_once_more_then_given_up(images, rescue, database_engine, table):
    await _make_older(database_engine, table, images[table])
    assert await rescue() == [(_JOBS[table], images[table])]
    assert await _status(database_engine, table, images[table]) == "pending"
    # That job got lost too, as it would if the file crashes the worker.
    await _make_older(database_engine, table, images[table])
    assert await rescue() == []
    assert await _status(database_engine, table, images[table]) == "failed"


async def test_new_uploads_are_left_alone(images, rescue, database_engine):
    assert await rescue() == []
    assert await _status(database_engine, "media", images["media"]) == "pending"


async def test_images_still_in_the_queue_are_left_alone(images, rescue, database_engine):
    """A long queue, or a worker that was off for a while."""
    for table, row_id in images.items():
        await _make_older(database_engine, table, row_id)
    waiting = {(_JOBS[table], row_id) for table, row_id in images.items()}
    for _ in range(3):
        assert await rescue(queued=waiting) == []
    for table, row_id in images.items():
        assert await _status(database_engine, table, row_id) == "pending"


async def test_finished_images_are_left_alone(images, rescue, database_engine):
    async with database_engine.begin() as conn:
        await conn.execute(text("UPDATE maps SET image_status = 'ready'"))
        await conn.execute(text("UPDATE media SET thumb_status = 'failed'"))
        await conn.execute(text("UPDATE worlds SET cover_status = NULL"))
    for table, row_id in images.items():
        await _make_older(database_engine, table, row_id)
    assert await rescue() == []


async def test_replaced_image_gets_its_own_second_try(maps_env, rescue, database_engine):  # noqa: F811
    client, _, world = maps_env
    for _ in range(2):
        await _upload_cover(client, world)
        await _make_older(database_engine, "worlds", world["id"])
        assert await rescue() == [("process_cover_image", world["id"])]


async def test_two_workers_do_not_both_rescue(images, rescue, database_engine):
    await _make_older(database_engine, "media", images["media"])
    await rescue()
    # The other worker comes along within the same minute.
    sessionmaker = async_sessionmaker(database_engine, expire_on_commit=False)
    await worker.rescue_stuck_images({"redis": rescue.redis, "sessionmaker": sessionmaker})
    assert await _status(database_engine, "media", images["media"]) == "pending"


async def test_only_expired_sessions_are_deleted(client, bob, database_engine):
    ana = {"email": "ana@example.com", "password": "correct horse battery", "display_name": "Ana"}
    assert (await client.post("/api/auth/register", json=ana)).status_code == 201
    async with database_engine.begin() as conn:
        await conn.execute(
            text(
                "UPDATE sessions SET expires_at = now() - interval '1 second' WHERE user_id ="
                " (SELECT id FROM users WHERE email = 'ana@example.com')"
            )
        )
    sessionmaker = async_sessionmaker(database_engine, expire_on_commit=False)
    await worker.delete_expired_sessions({"sessionmaker": sessionmaker})
    async with database_engine.connect() as conn:
        assert await conn.scalar(text("SELECT count(*) FROM sessions")) == 1
    bob_client, _ = bob
    assert (await bob_client.get("/api/auth/me")).status_code == 200


@pytest.mark.worker
async def test_real_worker_rescues_a_lost_job(client, world, database_engine):
    """The real schedule, queue and worker (needs compose redis)."""
    redis_settings = RedisSettings.from_dsn(get_settings().redis_url)
    redis = await create_pool(redis_settings)

    async def forget(media_id, *, expired):
        for job_id in await redis.zrange(default_queue_name, 0, -1):
            info = await Job(job_id.decode(), redis).info()
            if info is not None and info.args == (media_id,):
                await redis.delete(job_key_prefix + job_id.decode())
                if not expired:
                    await redis.zrem(default_queue_name, job_id)
                return
        raise AssertionError("the upload queued no job")

    lost = await _add_media(client, world, "Lost with Redis")
    await forget(lost, expired=False)
    expired = await _add_media(client, world, "Waited over a day")
    await forget(expired, expired=True)
    waiting = await _add_media(client, world, "Still waiting")
    for media_id in (lost, expired, waiting):
        await _make_older(database_engine, "media", media_id)

    queued = await worker._queued_jobs(redis)
    assert ("generate_thumbnail", waiting) in queued
    assert not {("generate_thumbnail", lost), ("generate_thumbnail", expired)} & queued

    await redis.delete("loreweave:rescue-lock")
    w = Worker(
        functions=worker.WorkerSettings.functions,
        cron_jobs=worker.WorkerSettings.cron_jobs,
        redis_settings=redis_settings,
        on_startup=worker.startup,
        on_shutdown=worker.shutdown,
        burst=True,
        poll_delay=0.01,
    )
    try:
        await w.async_run()
    finally:
        await w.close()
        await redis.aclose()
    for media_id in (lost, expired, waiting):
        assert await _status(database_engine, "media", media_id) == "ready"

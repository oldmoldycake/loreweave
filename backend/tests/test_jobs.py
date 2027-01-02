"""The enqueue seam's failure contract: infrastructure failures NEVER
propagate to the request path — enqueue returns False instead of raising,
and the request (e.g. a media upload) succeeds without Redis. Also what jobs
look like on their way through Redis, and how the app logs in there."""

import json
import pickle

import arq.jobs
import pytest
from fastapi import FastAPI

from app.core.config import get_settings
from app.services import jobs


class _Request:
    """The seam only touches request.app.state — a stub Request suffices."""

    def __init__(self, app: FastAPI) -> None:
        self.app = app


async def test_enqueue_returns_false_when_redis_unreachable(monkeypatch) -> None:
    # Nothing listens on port 1: connection refused on every attempt.
    bad = get_settings().model_copy(update={"redis_url": "redis://127.0.0.1:1/0"})
    monkeypatch.setattr(jobs, "get_settings", lambda: bad)

    app = FastAPI()
    enqueue = jobs.get_enqueuer(_Request(app))  # type: ignore[arg-type]

    assert await enqueue("thumbnail_generate", "media-id") is False
    # No half-created pool may be cached — the next enqueue retries fresh.
    assert getattr(app.state, "arq_pool", None) is None


async def test_recording_enqueuer_matches_real_shape(jobs_recording_client) -> None:
    """The test seam must return True like a successful real enqueue, so
    routes built against the recording stub behave identically in prod."""
    from app.services.jobs import get_enqueuer

    client, recorded = jobs_recording_client
    app = client._transport.app
    enqueue = app.dependency_overrides[get_enqueuer]()

    assert await enqueue("thumbnail_generate", "media-id") is True
    assert recorded == [("thumbnail_generate", "media-id")]


def _job(**changes) -> bytes:
    job = {"t": None, "f": "generate_thumbnail", "a": ["id"], "k": {}, "et": 1_800_000_000_000}
    return json.dumps(job | changes).encode()


# Also used in test_housekeeping.py, where a real worker meets them.
UNREADABLE_JOBS = {
    "pickled": pickle.dumps({"t": None, "f": "generate_thumbnail", "a": (), "k": {}, "et": 1}),
    "empty": b"",
    "cut off": _job()[:-1],
    "not text": b"\xff\xfe\xfa",
    "null": b"null",
    "a list": b"[]",
    "a number": b"1",
    "no keys": b"{}",
    "no arguments": b'{"t": null, "f": "generate_thumbnail", "k": {}, "et": 1}',
    "function is a list": _job(f=[]),
    "function is null": _job(f=None),
    "arguments are text": _job(a="id"),
    "arguments are null": _job(a=None),
    "argument is a list": _job(a=[["id"]]),
    "argument is an object": _job(a=[{"id": 1}]),
    "keywords are a list": _job(k=[]),
    "try is text": _job(t="9"),
    "time is null": _job(et=None),
    "time is text": _job(et="now"),
    "time is not a number": _job(et=float("nan")),
    "time is out of range": _job(et=10**30),
    "time is before 1970": _job(et=-(10**15)),
    "deeply nested": b"[" * 50_000,
    "deeply nested keyword": _job(k={"x": 1})[:-1] + b', "x": ' + b"[" * 50_000,
    "huge": _job(a=["x" * 10_000_000]),
}


def test_jobs_travel_as_json() -> None:
    data = arq.jobs.serialize_job("f", ("id", 1), {}, None, 5, serializer=jobs.serialize_job)
    assert json.loads(data) == {"t": None, "f": "f", "a": ["id", 1], "k": {}, "et": 5}
    job = arq.jobs.deserialize_job(data, deserializer=jobs.deserialize_job)
    assert (job.function, *job.args) == ("f", "id", 1)


def test_results_travel_as_json() -> None:
    """A failed job's result is its exception."""
    job = {"function": "f", "args": ("id",), "kwargs": {}, "job_try": 1, "enqueue_time_ms": 5}
    outcome = {"success": False, "result": ValueError("broken image")}
    times = {"start_ms": 6, "finished_ms": 7}
    names = {"ref": "f", "queue_name": "queue", "job_id": "job"}
    data = arq.jobs.serialize_result(
        **job, **outcome, **times, **names, serializer=jobs.serialize_job
    )
    result = arq.jobs.deserialize_result(data, deserializer=jobs.deserialize_job)
    assert (result.function, result.success, result.result) == ("f", False, "broken image")


@pytest.mark.parametrize("arg", [["id"], {"id": 1}, "x" * 100_000], ids=["list", "object", "huge"])
def test_jobs_the_worker_would_refuse_are_not_sent(arg) -> None:
    with pytest.raises(arq.jobs.SerializationError):
        arq.jobs.serialize_job("f", (arg,), {}, None, 5, serializer=jobs.serialize_job)


@pytest.mark.parametrize("data", UNREADABLE_JOBS.values(), ids=UNREADABLE_JOBS)
def test_malformed_jobs_are_refused(data) -> None:
    """Only this error makes arq drop a job and go on."""
    with pytest.raises(arq.jobs.DeserializationError):
        arq.jobs.deserialize_job_raw(data, deserializer=jobs.deserialize_job)


@pytest.mark.parametrize(
    ("url", "setting", "login"),
    [
        ("redis://redis:6379/0", "", (None, None)),
        ("redis://redis:6379/0", "a$b\"c'd\\ e#%40@:/ü", (None, "a$b\"c'd\\ e#%40@:/ü")),
        ("redis://:@redis:6379/0", "setting", (None, "setting")),
        ("redis://ana@redis:6379/0", "setting", ("ana", "setting")),
        ("redis://:address@redis:6379/0", "setting", (None, "address")),
        ("redis://ana:address@redis:6379/0", "", ("ana", "address")),
    ],
)
def test_redis_login(monkeypatch, url, setting, login) -> None:
    settings = get_settings().model_copy(update={"redis_url": url, "redis_password": setting})
    monkeypatch.setattr(jobs, "get_settings", lambda: settings)
    redis = jobs.redis_settings()
    assert (redis.username or None, redis.password) == login
    assert (redis.host, redis.port, redis.database) == ("redis", 6379, 0)

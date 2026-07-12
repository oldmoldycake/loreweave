"""The enqueue seam's failure contract: infrastructure failures NEVER
propagate to the request path — enqueue returns False instead of raising,
and the request (e.g. a media upload) succeeds without Redis."""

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

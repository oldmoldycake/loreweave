import httpx
import pytest
from asgi_lifespan import LifespanManager  # same helper conftest's app_client uses

from app.core.config import get_settings
from app.core.ratelimit import TokenBucketLimiter
from tests.conftest import CSRF_HEADER


def test_burst_then_deny() -> None:
    limiter = TokenBucketLimiter(capacity=3, refill_per_sec=1.0)
    assert all(limiter.allow("ip1", now=100.0) for _ in range(3))
    assert limiter.allow("ip1", now=100.0) is False


def test_refill_restores_tokens() -> None:
    limiter = TokenBucketLimiter(capacity=2, refill_per_sec=1.0)
    assert limiter.allow("ip1", now=100.0)
    assert limiter.allow("ip1", now=100.0)
    assert limiter.allow("ip1", now=100.0) is False
    assert limiter.allow("ip1", now=101.5)  # 1.5 tokens refilled


def test_keys_are_independent() -> None:
    limiter = TokenBucketLimiter(capacity=1, refill_per_sec=0.001)
    assert limiter.allow("ip1", now=100.0)
    assert limiter.allow("ip2", now=100.0)
    assert limiter.allow("ip1", now=100.0) is False


def test_prune_bounds_memory() -> None:
    limiter = TokenBucketLimiter(capacity=1, refill_per_sec=1.0)
    for i in range(100):
        limiter.allow(f"ip{i}", now=100.0)
    limiter.allow("fresh", now=100.0 + 3600)
    assert len(limiter._buckets) < 100  # stale full buckets dropped


@pytest.fixture
async def tiny_limit_anon(database_engine, monkeypatch):
    monkeypatch.setenv("PUBLIC_RATE_LIMIT_RPM", "60")
    monkeypatch.setenv("PUBLIC_RATE_LIMIT_BURST", "3")
    get_settings.cache_clear()
    from app.main import create_app

    app = create_app()
    async with LifespanManager(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
            yield c
    get_settings.cache_clear()


async def test_public_routes_429_after_burst(tiny_limit_anon) -> None:
    for _ in range(3):
        r = await tiny_limit_anon.get("/api/public/nope")
        assert r.status_code == 404  # limiter passes, world doesn't exist
    r = await tiny_limit_anon.get("/api/public/nope")
    assert r.status_code == 429
    assert r.headers["retry-after"] == "10"


async def test_private_routes_unaffected(tiny_limit_anon) -> None:
    for _ in range(5):
        r = await tiny_limit_anon.get("/api/auth/me")
        assert r.status_code != 429


@pytest.fixture
async def rpm_zero_anon(database_engine, monkeypatch):
    monkeypatch.setenv("PUBLIC_RATE_LIMIT_RPM", "0")
    monkeypatch.setenv("PUBLIC_RATE_LIMIT_BURST", "3")
    get_settings.cache_clear()
    from app.main import create_app

    app = create_app()
    async with LifespanManager(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
            yield c
    get_settings.cache_clear()


async def test_rpm_zero_disables_limiter(rpm_zero_anon) -> None:
    for _ in range(10):
        r = await rpm_zero_anon.get("/api/public/nope")
        assert r.status_code != 429
        assert r.status_code == 404  # limiter never installed, world still doesn't exist


_MEDIA_ID = "00000000-0000-0000-0000-000000000000"
_MEDIA_FILE_URL = f"/api/public/nope/media/{_MEDIA_ID}/file"
_MEDIA_THUMB_URL = f"/api/public/nope/media/{_MEDIA_ID}/thumb"


async def test_media_routes_have_their_own_bucket_separate_from_main(tiny_limit_anon) -> None:
    # tiny_limit_anon sets a tiny MAIN bucket (burst=3); the media bucket is
    # left at its (much larger) default. Hammering media routes well past
    # what would exhaust the main bucket must never 429 — media doesn't
    # share, or count against, the main bucket.
    for _ in range(6):
        r = await tiny_limit_anon.get(_MEDIA_THUMB_URL)
        assert r.status_code == 404  # limiter passes (world doesn't exist), never 429
        r = await tiny_limit_anon.get(_MEDIA_FILE_URL)
        assert r.status_code == 404
    # The main bucket, untouched by all those media calls above, still has
    # its own tiny burst available and still enforces it for non-media
    # public requests.
    for _ in range(3):
        r = await tiny_limit_anon.get("/api/public/nope")
        assert r.status_code == 404
    r = await tiny_limit_anon.get("/api/public/nope")
    assert r.status_code == 429


@pytest.fixture
async def tiny_media_limit_anon(database_engine, monkeypatch):
    monkeypatch.setenv("PUBLIC_MEDIA_RATE_LIMIT_RPM", "60")
    monkeypatch.setenv("PUBLIC_MEDIA_RATE_LIMIT_BURST", "3")
    get_settings.cache_clear()
    from app.main import create_app

    app = create_app()
    async with LifespanManager(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
            yield c
    get_settings.cache_clear()


async def test_media_routes_429_after_media_burst(tiny_media_limit_anon) -> None:
    for _ in range(3):
        r = await tiny_media_limit_anon.get(_MEDIA_THUMB_URL)
        assert r.status_code == 404
    r = await tiny_media_limit_anon.get(_MEDIA_THUMB_URL)
    assert r.status_code == 429
    assert r.headers["retry-after"] == "10"


async def test_non_media_public_routes_unaffected_by_tiny_media_limit(
    tiny_media_limit_anon,
) -> None:
    # Main bucket is left at its (much larger) default in this fixture, so
    # exhausting the tiny media bucket above must not touch it.
    for _ in range(10):
        r = await tiny_media_limit_anon.get("/api/public/nope")
        assert r.status_code != 429


@pytest.fixture
async def media_rpm_zero_anon(database_engine, monkeypatch):
    monkeypatch.setenv("PUBLIC_RATE_LIMIT_RPM", "60")
    monkeypatch.setenv("PUBLIC_RATE_LIMIT_BURST", "3")
    monkeypatch.setenv("PUBLIC_MEDIA_RATE_LIMIT_RPM", "0")
    get_settings.cache_clear()
    from app.main import create_app

    app = create_app()
    async with LifespanManager(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
            yield c
    get_settings.cache_clear()


async def test_media_rpm_zero_disables_media_limit_but_not_main(media_rpm_zero_anon) -> None:
    for _ in range(20):
        r = await media_rpm_zero_anon.get(_MEDIA_THUMB_URL)
        assert r.status_code == 404  # media unlimited when its rpm is 0
    for _ in range(3):
        r = await media_rpm_zero_anon.get("/api/public/nope")
        assert r.status_code == 404
    r = await media_rpm_zero_anon.get("/api/public/nope")
    assert r.status_code == 429  # main bucket still enforced


@pytest.fixture
async def auth_limited_client(database_engine, monkeypatch):
    monkeypatch.setenv("AUTH_RATE_LIMIT_RPM", "60")
    monkeypatch.setenv("AUTH_RATE_LIMIT_BURST", "3")
    get_settings.cache_clear()
    from app.main import create_app

    app = create_app()
    async with LifespanManager(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
            yield c
    get_settings.cache_clear()


async def test_login_is_rate_limited(auth_limited_client):
    """Unlimited login = unlimited password guessing, and each miss costs a
    full argon2 verify, so it doubles as a CPU-exhaustion vector."""
    payload = {"email": "victim@example.com", "password": "wrong-guess"}

    statuses = [
        (
            await auth_limited_client.post("/api/auth/login", json=payload, headers=CSRF_HEADER)
        ).status_code
        for _ in range(8)
    ]

    assert 429 in statuses, f"login was never throttled: {statuses}"


async def test_register_is_rate_limited(auth_limited_client):
    statuses = [
        (
            await auth_limited_client.post(
                "/api/auth/register",
                json={"email": f"flood{i}@example.com", "password": "hunter2hunter2"},
                headers=CSRF_HEADER,
            )
        ).status_code
        for i in range(8)
    ]

    assert 429 in statuses, f"register was never throttled: {statuses}"

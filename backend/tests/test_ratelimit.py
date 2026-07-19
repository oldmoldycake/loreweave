import httpx
import pytest
from asgi_lifespan import LifespanManager  # same helper conftest's app_client uses

from app.core.config import get_settings
from app.core.ratelimit import TokenBucketLimiter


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

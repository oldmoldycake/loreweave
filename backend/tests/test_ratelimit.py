import httpx
import pytest
from asgi_lifespan import LifespanManager  # same helper conftest's app_client uses
from fastapi import Request

from app.core.config import get_settings
from app.core.ratelimit import TokenBucketLimiter, client_key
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
    assert list(limiter._buckets) == ["fresh"]  # full buckets dropped


@pytest.mark.parametrize("full_after", [20.0, 3600.0, 86400.0])
def test_a_key_is_remembered_until_its_bucket_is_full(full_after: float) -> None:
    limiter = TokenBucketLimiter(capacity=20, refill_per_sec=20 / full_after)

    def spend_at(time: float) -> int:
        # Each new key has the limiter look for others to forget.
        limiter.allow(f"new at {time}", now=time * full_after)
        return [limiter.allow("ann", now=time * full_after) for _ in range(30)].count(True)

    assert spend_at(0) == 20
    assert spend_at(0.525) == 10  # and a half
    assert spend_at(1.225) == 14
    limiter.allow("last", now=2.25 * full_after)
    assert list(limiter._buckets) == ["last"]


def _key(peer: str, *forwarded: str, trusted_proxies: int = 1) -> str:
    headers = [(b"x-forwarded-for", value.encode()) for value in forwarded]
    request = Request({"type": "http", "client": (peer, 1234), "headers": headers})
    return client_key(request, trusted_proxies)


PROXY = "172.18.0.1"


@pytest.mark.parametrize(
    ("key", "expected"),
    [
        (_key("8.8.8.8"), "8.8.8.8"),
        (_key(PROXY), PROXY),
        (_key(PROXY, "9.9.9.9"), "9.9.9.9"),
        # The proxy appends the real address after whatever the caller sent,
        # in the same header or as a second one.
        (_key(PROXY, "1.1.1.1, 9.9.9.9"), "9.9.9.9"),
        (_key(PROXY, "1.1.1.1", "9.9.9.9"), "9.9.9.9"),
        (_key(PROXY, "1.1.1.1, 192.168.1.50"), "192.168.1.50"),
        # Called straight from the internet: no proxy, so nothing to believe.
        (_key("8.8.8.8", "1.1.1.1"), "8.8.8.8"),
        (_key("2606:4700::1", "1.1.1.1"), "2606:4700::/64"),
        # Another number of proxies.
        (_key(PROXY, "1.1.1.1, 9.9.9.9, 8.8.4.4", trusted_proxies=2), "9.9.9.9"),
        (_key(PROXY, "9.9.9.9", trusted_proxies=2), "9.9.9.9"),
        (_key(PROXY, "1.1.1.1", trusted_proxies=0), PROXY),
        # Parts of an address the caller can vary freely don't count.
        (_key(PROXY, "2606:4700:1:2:aaaa::1"), "2606:4700:1:2::/64"),
        (_key(PROXY, "9.9.9.9:40001"), "9.9.9.9"),
        (_key(PROXY, "[2606:4700:1:2::9]:40001"), "2606:4700:1:2::/64"),
        (_key(PROXY, "::ffff:9.9.9.9"), "9.9.9.9"),
        # Nothing usable.
        (_key(PROXY, ""), PROXY),
        (_key(PROXY, " , "), PROXY),
        (_key(PROXY, "unknown"), "unknown"),
        (client_key(Request({"type": "http", "headers": []}), 1), "unknown"),
    ],
)
def test_client_key(key: str, expected: str) -> None:
    assert key == expected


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


async def test_forged_addresses_do_not_dodge_the_login_limit(auth_limited_client):
    """A new made-up address per guess used to mean a new bucket per guess."""
    statuses = [
        (
            await auth_limited_client.post(
                "/api/auth/login",
                json={"email": "victim@example.com", "password": "wrong-guess"},
                headers={**CSRF_HEADER, "X-Forwarded-For": f"1.1.1.{i}, 9.9.9.9"},
            )
        ).status_code
        for i in range(8)
    ]

    assert statuses[:3] == [401, 401, 401]
    assert statuses.count(429) >= 4, statuses  # 60 rpm may refill one token

import base64
import hashlib

import httpx
import pytest
from fastapi import FastAPI

from app.core.securityheaders import SecurityHeadersMiddleware
from app.main import create_app
from app.spa import mount_spa
from tests.conftest import app_client

THEME_SCRIPT = "\n  document.documentElement.dataset.theme = 'dark' // é\n"
PAGE = (
    f"<!doctype html><script>{THEME_SCRIPT}</script>"
    '<script type="module" crossorigin src="/assets/index.js"></script>'
)


def _policy(response: httpx.Response) -> dict[str, list[str]]:
    parts = (p.split() for p in response.headers["content-security-policy"].split(";"))
    return {name: sources for name, *sources in parts}


@pytest.fixture
async def site(tmp_path):
    (tmp_path / "assets").mkdir()
    (tmp_path / "index.html").write_text(PAGE, encoding="utf-8")
    app = FastAPI()
    mount_spa(app, tmp_path)
    app.add_middleware(SecurityHeadersMiddleware, page=PAGE)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
        yield c


async def test_only_the_pages_own_inline_script_is_allowed(site) -> None:
    digest = base64.b64encode(hashlib.sha256(THEME_SCRIPT.encode()).digest()).decode()
    policy = _policy(await site.get("/worlds/some-page"))
    assert policy["script-src"] == ["'self'", f"'sha256-{digest}'"]
    assert policy["default-src"] == ["'self'"]


async def test_images_from_other_sites_stay_allowed(site) -> None:
    """Entity text is Markdown, and may hold them."""
    assert "*" in _policy(await site.get("/"))["img-src"]


async def test_every_answer_of_the_app_has_them(database_engine) -> None:
    async with app_client(app=create_app()) as client:
        refused = await client.post("/api/auth/login", headers={"X-Requested-With": ""})
        assert refused.status_code == 403
        for r in (await client.get("/api/auth/me"), await client.get("/api/nope"), refused):
            assert _policy(r)["frame-ancestors"] == ["'none'"]
            assert _policy(r)["script-src"] == ["'self'"]
            assert r.headers["x-content-type-options"] == "nosniff"
            assert r.headers["x-frame-options"] == "DENY"
            assert r.headers["referrer-policy"] == "same-origin"


async def test_api_docs_can_load_their_script(database_engine) -> None:
    async with app_client(app=create_app()) as client:
        r = await client.get("/api/docs")
        assert "cdn.jsdelivr.net" in r.text
        assert "script-src" not in _policy(r)
        assert "default-src" not in _policy(r)
        assert _policy(r)["frame-ancestors"] == ["'none'"]

"""SPA-serving behaviour for single-image mode. Builds a throwaway app with a
staged static dir, so it never depends on a real frontend build."""

from pathlib import Path

import httpx
import pytest
from fastapi import FastAPI

from app.spa import mount_spa


@pytest.fixture
def spa_app(tmp_path: Path) -> FastAPI:
    static = tmp_path / "static"
    (static / "assets").mkdir(parents=True)
    (static / "index.html").write_text("<!doctype html><title>Loreweave</title>")
    (static / "assets" / "app.abc123.js").write_text("console.log(1)")
    (static / "favicon.ico").write_text("x")

    app = FastAPI()

    # Real API route registered BEFORE the SPA mount, mirroring main.py order.
    @app.get("/api/ping")
    async def ping():
        return {"ok": True}

    mount_spa(app, static)
    return app


@pytest.fixture
async def spa_client(spa_app: FastAPI):
    transport = httpx.ASGITransport(app=spa_app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
        yield c


async def test_root_serves_index(spa_client):
    r = await spa_client.get("/")
    assert r.status_code == 200
    assert "<!doctype html>" in r.text.lower()


async def test_client_route_serves_index_no_cache(spa_client):
    r = await spa_client.get("/worlds/some-id")
    assert r.status_code == 200
    assert "<!doctype html>" in r.text.lower()
    assert r.headers["cache-control"] == "no-cache"


async def test_real_api_route_still_wins(spa_client):
    r = await spa_client.get("/api/ping")
    assert r.status_code == 200
    assert r.json() == {"ok": True}


async def test_unknown_api_is_json_404_not_html(spa_client):
    r = await spa_client.get("/api/nope")
    assert r.status_code == 404
    assert r.json() == {"detail": "Not Found"}
    assert "text/html" not in r.headers.get("content-type", "")


async def test_hashed_asset_is_immutable(spa_client):
    r = await spa_client.get("/assets/app.abc123.js")
    assert r.status_code == 200
    assert r.headers["cache-control"] == "public, max-age=31536000, immutable"


async def test_real_root_file_served(spa_client):
    r = await spa_client.get("/favicon.ico")
    assert r.status_code == 200

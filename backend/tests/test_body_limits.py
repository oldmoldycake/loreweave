"""Oversized and unauthorized bodies are refused without being read. Each test
streams its body and counts how much of it the app actually consumed."""

import io
import uuid

import pytest
from PIL import Image

from app.core.bodylimit import FORM_OVERHEAD_BYTES, MAX_BODY_BYTES
from app.core.config import get_settings
from app.main import app as real_app

CHUNK = 64 * 1024
FORM_HEADERS = {"Content-Type": "multipart/form-data; boundary=b"}
FILE_START = (
    b'--b\r\nContent-Disposition: form-data; name="name"\r\n\r\nMap\r\n'
    b'--b\r\nContent-Disposition: form-data; name="file"; filename="x.png"\r\n'
    b"Content-Type: image/png\r\n\r\n"
)

UPLOADS = [
    "/api/worlds/{world_id}/entities/{entity_id}/media",
    "/api/worlds/{world_id}/maps",
    "/api/worlds/{world_id}/maps/{map_id}/image",
    "/api/worlds/{world_id}/cover",
]
# Belongs to no world, so being signed in is all it takes.
IMPORT = "/api/worlds/import"


class Body:
    """A body of `size` bytes that records how many were taken from it."""

    def __init__(self, size: int, start: bytes = b"") -> None:
        self.size, self.start, self.read = size, start, 0

    async def __aiter__(self):
        while self.read < self.size:
            chunk = (self.start + b"x" * CHUNK)[:CHUNK] if self.read == 0 else b"x" * CHUNK
            self.read += len(chunk)
            yield chunk


async def _upload(client, path: str, body: Body, world_id, **headers):
    url = path.format(world_id=world_id, entity_id=uuid.uuid4(), map_id=uuid.uuid4())
    return await client.post(url, content=body, headers={**FORM_HEADERS, **headers})


def test_uploads_lists_every_route_that_takes_a_form() -> None:
    """The tests below only protect the routes in UPLOADS. A new one also needs
    route_class=upload_route(...) on its router."""
    forms = [
        path
        for path, operations in real_app.openapi()["paths"].items()
        for operation in operations.values()
        if any("form" in kind for kind in operation.get("requestBody", {}).get("content", {}))
    ]
    assert sorted(forms) == sorted([*UPLOADS, IMPORT])


@pytest.mark.parametrize("path", UPLOADS)
async def test_upload_without_access_is_refused_unread(
    client, world, bob, grant_role, path
) -> None:
    bob_client, bob_user = bob
    size = 10 * 1024 * 1024

    client.cookies.clear()
    body = Body(size, FILE_START)
    assert (await _upload(client, path, body, world["id"])).status_code == 401
    assert body.read == 0

    body = Body(size, FILE_START)
    assert (await _upload(bob_client, path, body, world["id"])).status_code == 404
    assert body.read == 0

    await grant_role(world["id"], bob_user["id"], "viewer")
    body = Body(size, FILE_START)
    assert (await _upload(bob_client, path, body, world["id"])).status_code == 403
    assert body.read == 0


@pytest.mark.parametrize("path", UPLOADS)
async def test_oversized_upload_stops_at_the_limit(client, world, monkeypatch, path) -> None:
    cap = 1024 * 1024
    monkeypatch.setattr(get_settings(), "media_max_bytes", cap)
    monkeypatch.setattr(get_settings(), "map_max_bytes", cap)

    # Undeclared length: read up to the limit and no further.
    body = Body(10 * cap, FILE_START)
    resp = await _upload(client, path, body, world["id"])
    assert (resp.status_code, resp.json()["detail"]) == (413, f"File exceeds the {cap}-byte limit")
    assert body.read <= cap + FORM_OVERHEAD_BYTES + CHUNK

    # Declared length: not read at all.
    body = Body(10 * cap, FILE_START)
    resp = await _upload(client, path, body, world["id"], **{"Content-Length": str(body.size)})
    assert resp.status_code == 413
    assert body.read == 0


async def test_upload_of_exactly_the_limit_is_accepted(client, world, monkeypatch) -> None:
    buf = io.BytesIO()
    Image.effect_noise((300, 300), 80).save(buf, format="PNG")
    monkeypatch.setattr(get_settings(), "map_max_bytes", buf.tell())
    resp = await client.post(
        f"/api/worlds/{world['id']}/maps",
        files={"file": ("m.png", buf.getvalue(), "image/png")},
        data={"name": "x" * 200},
    )
    assert resp.status_code == 201


async def test_world_import_is_limited_too(client, world, monkeypatch) -> None:
    cap = 1024 * 1024
    monkeypatch.setattr(get_settings(), "world_import_max_bytes", cap)
    body = Body(10 * cap, FILE_START)
    resp = await _upload(client, IMPORT, body, world["id"])
    assert (resp.status_code, resp.json()["detail"]) == (413, f"File exceeds the {cap}-byte limit")
    assert body.read <= cap + FORM_OVERHEAD_BYTES + CHUNK

    client.cookies.clear()
    body = Body(10 * cap, FILE_START)
    assert (await _upload(client, IMPORT, body, world["id"])).status_code == 401
    assert body.read == 0


async def test_malformed_world_id_is_still_422(client, world) -> None:
    resp = await client.post("/api/worlds/nope/cover", files={"file": ("m.png", b"x", "image/png")})
    assert resp.status_code == 422


@pytest.mark.parametrize("content_type", ["application/json", FORM_HEADERS["Content-Type"]])
async def test_oversized_body_to_an_ordinary_route(client, content_type) -> None:
    """Login is anonymous and used to hold the whole body in memory. Calling it
    a form must not get it the bigger allowance."""
    for declare in (False, True):
        body = Body(4 * MAX_BODY_BYTES)
        headers = {"Content-Type": content_type}
        if declare:
            headers["Content-Length"] = str(body.size)
        resp = await client.post("/api/auth/login", content=body, headers=headers)
        assert resp.status_code == 413
        assert body.read <= (0 if declare else MAX_BODY_BYTES + CHUNK)

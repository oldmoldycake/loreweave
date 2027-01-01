"""The long-deferred viewer-enforcement sweep (spec: 'enforce per-world
roles across all endpoints'). One representative WRITE per router; a viewer
must get 403 from every one. 403 fires inside require_world_access — before
bodies are processed, jobs enqueued, or objects stored."""

import io

import pytest
from PIL import Image

SURFACES = [
    "entity_types",
    "fields",
    "templates",
    "entities",
    "tags",
    "relationship_types",
    "relationships",
    "batch",
    "media",
    "members",
    "invitations",
    "entity_tags",
]


def _png() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (16, 16), (5, 5, 5)).save(buf, format="PNG")
    return buf.getvalue()


@pytest.mark.parametrize("surface", SURFACES)
async def test_viewer_403_on_every_editor_surface(surface, client, world, bob, grant_role) -> None:
    bob_client, bob_user = bob
    await grant_role(world["id"], bob_user["id"], "viewer")
    w = world["id"]
    # Owner-side scaffolding for surfaces that need real references.
    types = (await client.get(f"/api/worlds/{w}/entities/types")).json()
    person = next(t["id"] for t in types if t["key"] == "person")
    entity = (
        await client.post(
            f"/api/worlds/{w}/entities",
            json={"entity_type_id": person, "name": "Frodo"},
        )
    ).json()
    rtype = (await client.get(f"/api/worlds/{w}/relationships/types")).json()[0]

    requests = {
        "entity_types": ("POST", f"/api/worlds/{w}/entities/types", {"json": {"name": "Deity"}}),
        "fields": (
            "POST",
            f"/api/worlds/{w}/entities/types/{person}/fields",
            {"json": {"label": "Age", "field_type": "number", "config": {}}},
        ),
        "templates": ("POST", f"/api/worlds/{w}/entities/{entity['id']}/duplicate", {}),
        "entities": (
            "POST",
            f"/api/worlds/{w}/entities",
            {"json": {"entity_type_id": person, "name": "Sam"}},
        ),
        "tags": ("POST", f"/api/worlds/{w}/tags", {"json": {"name": "#dead"}}),
        "entity_tags": (
            "PATCH",
            f"/api/worlds/{w}/entities/{entity['id']}/tags",
            {"json": {"add": ["x"]}},
        ),
        "relationship_types": (
            "POST",
            f"/api/worlds/{w}/relationships/types",
            {"json": {"forward_label": "rival of", "is_directional": False}},
        ),
        "relationships": (
            "POST",
            f"/api/worlds/{w}/relationships",
            {
                "json": {
                    "relationship_type_id": rtype["id"],
                    "source_entity_id": entity["id"],
                    "target_entity_id": entity["id"],
                }
            },
        ),
        "batch": (
            "POST",
            f"/api/worlds/{w}/entities/batch",
            {"json": {"operation": "add_tags", "entity_ids": [entity["id"]], "tags": ["#x"]}},
        ),
        "media": (
            "POST",
            f"/api/worlds/{w}/entities/{entity['id']}/media",
            {"files": {"file": ("x.png", _png(), "image/png")}},
        ),
        "members": (
            "PATCH",
            f"/api/worlds/{w}/members/{bob_user['id']}",
            {"json": {"role": "editor"}},
        ),  # no self-promotion
        "invitations": (
            "POST",
            f"/api/worlds/{w}/invitations",
            {"json": {"email": "x@example.com", "role": "viewer"}},
        ),
    }
    method, url, kwargs = requests[surface]
    resp = await bob_client.request(method, url, **kwargs)
    assert resp.status_code == 403, f"{surface}: {resp.status_code} {resp.text}"


async def test_viewer_can_still_read(client, world, bob, grant_role) -> None:
    bob_client, bob_user = bob
    await grant_role(world["id"], bob_user["id"], "viewer")
    for path in (
        "entities",
        "tags",
        "relationships",
        "members",
        "entities/types",
        "relationships/types",
    ):
        resp = await bob_client.get(f"/api/worlds/{world['id']}/{path}")
        assert resp.status_code == 200, f"{path}: {resp.status_code}"

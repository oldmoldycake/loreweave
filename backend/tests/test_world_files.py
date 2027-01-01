"""Exporting a world to a file, and importing one."""

import io
import json
import tracemalloc
import uuid
import zipfile
from collections.abc import Iterator
from typing import Any, get_args, get_origin

import pytest
from botocore.exceptions import ClientError, ReadTimeoutError
from PIL import Image
from pydantic import BaseModel, ValidationError
from sqlalchemy import inspect, text
from sqlalchemy.ext.asyncio import AsyncSession

from app import models
from app.api.world_files import _parse
from app.core.config import get_settings
from app.main import create_app
from app.schemas.world_file import WorldFile
from app.services import storage, world_import
from app.services.jobs import get_enqueuer
from app.services.world_import import WorldFileError
from tests import animations
from tests.conftest import ANA_USER, CSRF_HEADER, app_client
from tests.test_maps import _gif, _png

NOISE = Image.effect_noise((300, 200), 60).convert("RGB")

STORAGE_DOWN = pytest.mark.parametrize(
    "error",
    [
        ClientError({"Error": {"Code": "ServiceUnavailable"}}, "AnyCall"),
        ReadTimeoutError(endpoint_url="http://storage:9000"),
    ],
    ids=["refuses", "hangs"],
)


def _image(fmt: str, **options) -> bytes:
    buf = io.BytesIO()
    NOISE.save(buf, fmt, **options)
    return buf.getvalue()


async def _post(client, url: str, **json_body):
    resp = await client.post(url, json=json_body)
    assert resp.status_code in (200, 201), resp.text
    return resp.json()


async def _upload(client, url: str, data: bytes, kind: str, **fields):
    files = {"file": (f"picture, “{kind}”.x", data, f"image/{kind}")}
    resp = await client.post(url, files=files, data=fields)
    assert resp.status_code in (200, 201), resp.text
    return resp.json()


@pytest.fixture
async def full_world(jobs_recording_client):
    """(client, world id) of a world with at least one of everything, made
    through the API."""
    client, _ = jobs_recording_client
    await _post(client, "/api/auth/register", **ANA_USER)
    created = await _post(client, "/api/worlds", name="Übersee", description="Far *away*.")
    world = f"/api/worlds/{created['id']}"
    await client.patch(world, json={"published": True})

    calendar = await _post(
        client,
        f"{world}/calendars",
        name="Tidal Count",
        description="By the moon.",
        anchor_day_offset=-40,
        epoch_weekday=1,
        eras=[
            {"name": "Before", "abbreviation": "B", "counts_backward": True},
            {"name": "First", "abbreviation": "F", "year_count": 300},
            {"name": "Second", "abbreviation": "S"},
        ],
        months=[
            {"name": "Ebb", "day_count": 30},
            {"name": "Midyear", "day_count": 1, "is_intercalary": True},
            {"name": "Flow", "day_count": 28},
        ],
        weekdays=["One", "Two"],
        leap_rules=[
            {"every_n_years": 4, "month_index": 2, "day_delta": 1},
            {"every_n_years": 100, "month_index": 2, "day_delta": -1},
        ],
    )
    await _post(client, f"{world}/calendars/{calendar['id']}/activate")
    before, first, second = (era["id"] for era in calendar["eras"])

    types = {t["key"]: t["id"] for t in (await client.get(f"{world}/entities/types")).json()}
    ship = await _post(client, f"{world}/entities/types", name="Ship", icon="ship", color="#112233")
    fields = {}
    for label, field_type, config in (
        ("Motto", "text", {"default": "Onward"}),
        ("Log", "markdown", {}),
        ("Tons", "number", {}),
        ("Afloat", "boolean", {}),
        ("Launched", "date", {}),
        ("Rig", "single_select", {"options": ["Sloop", "Brig"], "default": "Brig"}),
        ("Ports", "multi_select", {"options": ["Ys", "Lyonesse"]}),
        ("Captain", "reference", {"target_entity_type_id": types["person"]}),
        ("Any", "reference", {}),
    ):
        field = await _post(
            client,
            f"{world}/entities/types/{ship['id']}/fields",
            label=label,
            field_type=field_type,
            config=config,
            required=label == "Motto",
        )
        fields[label] = field["id"]

    async def entity(entity_type_id: str, name: str, **more):
        return await _post(
            client, f"{world}/entities", entity_type_id=entity_type_id, name=name, **more
        )

    mara = await entity(
        types["person"],
        "Mara",
        summary="A captain.",
        body="Sails the [[Gull]]. Knows [[mara]] and [[Nobody Yet|someone]].",
        dev_notes="Dies in book two.",
        start_era_id=before,
        start_year=12,
        end_era_id=first,
        end_year=8,
        end_month=3,
        end_day=29,  # only there in a leap year
    )
    await client.patch(f"{world}/entities/{mara['id']}", json={"hidden_from_public": True})
    twin = await entity(types["person"], "Mara", body="The other [[GULL]] and [[Gull]].")
    gull = await entity(
        ship["id"],
        "Gull",
        custom_fields={
            fields["Motto"]: "Homeward",
            fields["Log"]: "**Day one**",
            fields["Tons"]: 12.5,
            fields["Afloat"]: False,
            fields["Launched"]: "2020-02-29",
            fields["Rig"]: "Sloop",
            fields["Ports"]: ["Ys", "Lyonesse"],
            fields["Captain"]: mara["id"],
            fields["Any"]: twin["id"],
        },
    )
    for one, tags in ((mara, ["sailor", "Old Guard"]), (gull, ["sailor"])):
        resp = await client.put(f"{world}/entities/{one['id']}/tags", json={"names": tags})
        assert resp.status_code == 200, resp.text

    rtypes = {t["key"]: t["id"] for t in (await client.get(f"{world}/relationships/types")).json()}
    owes = await _post(
        client,
        f"{world}/relationships/types",
        forward_label="owes",
        inverse_label="is owed by",
        is_directional=True,
    )
    await _post(
        client,
        f"{world}/relationships",
        relationship_type_id=owes["id"],
        source_entity_id=mara["id"],
        target_entity_id=twin["id"],
        start_era_id=second,
        start_year=2,
        start_month=1,
        note="A *great* deal.",
        weight=3,
        tags=["debt", "sailor"],
    )
    for ends in ((mara, twin), (gull, mara)):
        await _post(
            client,
            f"{world}/relationships",
            relationship_type_id=rtypes["ally-of"],
            source_entity_id=ends[0]["id"],
            target_entity_id=ends[1]["id"],
        )

    media = f"{world}/entities/{mara['id']}/media"
    await _upload(client, media, _image("JPEG", quality=60), "jpeg", media_role="portrait")
    await _upload(client, media, _image("WEBP", quality=60), "webp")
    await _upload(client, media, _gif(), "gif", media_role="map")
    await _upload(client, f"{world}/cover", _image("JPEG"), "jpeg")

    coast = await _upload(client, f"{world}/maps", _png((200, 100)), "png", name="Coast")
    harbour = await _upload(client, f"{world}/maps", _image("WEBP"), "webp", name="Ys: Harbour/1")
    group = await _post(
        client,
        f"{world}/map-groups",
        name="Tides",
        color="#11223344",
        fill="flat",
        hidden_from_public=True,
    )
    for feature in (
        {"kind": "pin", "geometry": {"x": 0.25, "y": 0.5}, "entity_id": gull["id"]},
        {"kind": "pin", "geometry": {"x": 0, "y": 1}, "target_map_id": harbour["id"]},
        {
            "kind": "region",
            "geometry": {"rings": [[[0, 0], [1, 0], [0.123456789, 1]]]},
            "style": {"fill": "band", "opacity": 0.4, "labelOffset": [0.1, -0.1]},
            "group_id": group["id"],
            "label": "The Shallows",
            "hidden_from_public": True,
            "end_era_id": first,
            "end_year": 40,
        },
        {"kind": "path", "geometry": {"pts": [[0, 0], [1, 1]]}, "label": "Route", "sort_order": 4},
        {"kind": "label", "geometry": {"x": 0.5, "y": 0.5}, "label": "Here be dragons"},
    ):
        await _post(client, f"{world}/maps/{coast['id']}/features", **feature)
    return client, created["id"]


@pytest.fixture
async def importer(database_engine):
    """(client, recorded jobs) signed in as someone else, on the same server."""
    app = create_app()
    recorded: list[tuple] = []

    async def record(*job: object) -> bool:
        recorded.append(job)
        return True

    app.dependency_overrides[get_enqueuer] = lambda: record
    async with app_client(headers=CSRF_HEADER, app=app) as client:
        bob = {"email": "bob@example.com", "password": "correct horse battery"}
        await _post(client, "/api/auth/register", **bob, display_name="Bob")
        yield client, recorded


async def _export(client, world_id: str) -> bytes:
    resp = await client.get(f"/api/worlds/{world_id}/export")
    assert resp.status_code == 200, resp.text
    return resp.content


async def _import(client, data: bytes):
    return await client.post("/api/worlds/import", files={"file": ("world.zip", data)})


def _unzip(data: bytes) -> tuple[dict, dict[str, bytes]]:
    """(world.json, the images)"""
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        assert archive.testzip() is None
        files = {name: archive.read(name) for name in archive.namelist()}
    return json.loads(files.pop("world.json")), files


def _zip(data: dict | bytes, images: dict[str, bytes]) -> bytes:
    buf = io.BytesIO()
    # Compressed, as it would be after someone unpacked and repacked it.
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("world.json", data if isinstance(data, bytes) else json.dumps(data))
        for name, image in images.items():
            archive.writestr(name, image)
    return buf.getvalue()


def _comparable(data: dict) -> dict:
    """With every id replaced by its place in the file, as imports change them."""
    symmetric = {t["id"] for t in data["relationship_types"] if not t["is_directional"]}
    for row in data["relationships"]:
        if row["relationship_type_id"] in symmetric:
            ends = [row.pop("source_entity_id"), row.pop("target_entity_id")]
            names = {e["id"]: e["slug"] for e in data["entities"]}
            row["between"] = sorted(names[end] for end in ends)
    places: dict[str, str] = {}

    def number(value) -> None:
        if isinstance(value, dict):
            if "id" in value:
                places[value["id"]] = f"id {len(places)}"
            value = list(value.values())
        if isinstance(value, list):
            for item in value:
                number(item)

    def replace(value):
        if isinstance(value, dict):
            return {places.get(k, k): replace(v) for k, v in value.items()}
        if isinstance(value, list):
            return [replace(item) for item in value]
        return places.get(value, value) if isinstance(value, str) else value

    number(data)
    return replace({k: v for k, v in data.items() if k != "exported_at"})


@pytest.fixture
def written(monkeypatch):
    """Call it for the files written to storage in this test that are still
    there. Not simply all files: other test runs share the bucket."""
    keys: list[str] = []
    put_object = storage.put_object

    async def record(key: str, data: bytes, content_type: str) -> None:
        keys.append(key)
        await put_object(key, data, content_type)

    monkeypatch.setattr(storage, "put_object", record)

    def left() -> set[str]:
        client, bucket = storage.client(), get_settings().s3_bucket
        found = [
            client.list_objects_v2(Bucket=bucket, Prefix=key).get("Contents", []) for key in keys
        ]
        return {item["Key"] for contents in found for item in contents}

    return left


async def test_a_world_survives_the_round_trip(full_world, importer) -> None:
    ana, world_id = full_world
    bob, jobs = importer
    exported = await _export(ana, world_id)
    data, images = _unzip(exported)
    assert len(images) == 6

    resp = await _import(bob, exported)
    assert resp.status_code == 201, resp.text
    copy = resp.json()
    # Same name, but its own address, owner, and not public.
    assert (copy["name"], copy["slug"]) == ("Übersee", "bersee-2")
    assert (copy["role"], copy["published"], copy["entity_count"]) == ("owner", False, 3)
    assert [m["role"] for m in (await bob.get(f"/api/worlds/{copy['id']}/members")).json()] == [
        "owner"
    ]
    assert (await ana.get(f"/api/worlds/{copy['id']}")).status_code == 404

    again, images_again = _unzip(await _export(bob, copy["id"]))
    # Byte for byte: an image doesn't get worse each time a world moves.
    assert images_again == images
    ids = {e["id"] for e in data["entities"]} & {e["id"] for e in again["entities"]}
    assert not ids
    assert _comparable(again) == _comparable(data)

    # A thumbnail job for each image, and the original world is as it was.
    assert sorted(name for name, _ in jobs) == [
        *["generate_thumbnail"] * 3,
        "process_cover_image",
        *["process_map_image"] * 2,
    ]
    unchanged, _ = _unzip(await _export(ana, world_id))
    assert unchanged["entities"] == data["entities"]


async def _links(client, world: str) -> dict[str, tuple[list[str], list[str]]]:
    """Slug → (slugs its text links to, names it links to that don't exist)"""
    found = {}
    for entity in (await client.get(f"{world}/entities")).json()["items"]:
        links = (await client.get(f"{world}/entities/{entity['id']}/links")).json()
        slugs = [link["entity"]["slug"] for link in links["resolved"]]
        found[entity["slug"]] = (slugs, links["unresolved"])
    return found


async def test_imported_world_works(full_world, importer) -> None:
    """What isn't in the file but made from it: links, search, dates, images."""
    ana, world_id = full_world
    bob, _ = importer
    world = f"/api/worlds/{(await _import(bob, await _export(ana, world_id))).json()['id']}"
    entities = (await bob.get(f"{world}/entities")).json()["items"]
    by_slug = {e["slug"]: e for e in entities}
    # Made all at once here, and one save at a time in the original.
    assert (
        await _links(bob, world)
        == await _links(ana, f"/api/worlds/{world_id}")
        == {
            "mara": (["gull"], ["Nobody Yet"]),
            "mara-2": (["gull"], []),  # spelled two ways
            "gull": ([], []),
        }
    )

    found = (await bob.get(f"{world}/search", params={"q": "captain"})).json()
    assert "mara" in json.dumps(found).lower()
    assert (await bob.get(f"{world}/timeline")).status_code == 200
    media = (await bob.get(f"{world}/entities/{by_slug['mara']['id']}/media")).json()
    assert [m["media_role"] for m in media] == ["portrait", "gallery", "map"]
    file = await bob.get(f"{world}/media/{media[0]['id']}/file")
    assert (file.status_code, file.headers["content-type"]) == (200, "image/jpeg")
    maps = (await bob.get(f"{world}/maps")).json()
    assert [(m["width"], m["height"], m["feature_count"]) for m in maps] == [
        (200, 100, 5),
        (300, 200, 0),
    ]
    # The next addition joins on, rather than clashing with, what's there.
    more = await bob.post(
        f"{world}/entities",
        json={"entity_type_id": by_slug["mara"]["entity_type_id"], "name": "Mara"},
    )
    assert more.json()["slug"] == "mara-3"
    assert (await bob.delete(world)).status_code == 204


async def test_two_way_relationships_cant_be_doubled(full_world, importer, database_engine) -> None:
    """They're stored lower id first, which is what stops a second one the
    other way around. The new ids sort differently than the old ones."""
    ana, world_id = full_world
    bob, _ = importer
    data, images = _unzip(await _export(ana, world_id))
    a, b, c = (e["id"] for e in data["entities"])
    symmetric = [t["id"] for t in data["relationship_types"] if not t["is_directional"]]
    template = data["relationships"][-1]
    data["relationships"] = [
        {
            **template,
            "relationship_type_id": rtype,
            "source_entity_id": one,
            "target_entity_id": other,
        }
        for rtype in symmetric
        for one, other in ((a, b), (b, c), (c, a))
    ]
    assert len(data["relationships"]) == 12
    assert (await _import(bob, _zip(data, images))).status_code == 201
    async with database_engine.connect() as conn:
        stored = await conn.execute(
            text(
                "SELECT source_entity_id < target_entity_id FROM relationships r"
                " JOIN worlds w ON w.id = r.world_id WHERE w.slug = 'bersee-2'"
            )
        )
        assert stored.scalars().all() == [True] * 12


async def test_an_edit_during_an_export_doesnt_tear_it(full_world, importer, monkeypatch) -> None:
    ana, world_id = full_world
    bob, _ = importer
    entities = (await ana.get(f"/api/worlds/{world_id}/entities")).json()["items"]
    mara = next(e["id"] for e in entities if e["slug"] == "mara")
    scalars, deleted = AsyncSession.scalars, []

    async def then_delete_mara(self, statement, *args, **kwargs):
        rows = await scalars(self, statement, *args, **kwargs)
        if not deleted and "FROM relationships" in str(statement):
            deleted.append(mara)
            await ana.delete(f"/api/worlds/{world_id}/entities/{mara}")
        return rows

    monkeypatch.setattr(AsyncSession, "scalars", then_delete_mara)
    exported = await _export(ana, world_id)
    assert deleted
    assert (await ana.get(f"/api/worlds/{world_id}/entities/{mara}")).status_code == 404
    # Her images are gone from storage by now, but she's still in the file.
    assert len(_unzip(exported)[0]["entities"]) == 3
    assert (await _import(bob, exported)).status_code == 201


async def test_every_column_is_exported(full_world) -> None:
    """A new column has to go into the file, or in here with a reason."""
    ana, world_id = full_world
    data, _ = _unzip(await _export(ana, world_id))
    entity = next(e for e in data["entities"] if e["images"])
    calendar = data["calendars"][0]
    parent = {"id", "world_id"}  # which row, and where: a new one either way
    stored = {"object_key", "thumb_key", "content_type", "size_bytes", "uploader_id"}
    leap_rule = next(c for c in data["calendars"] if c["leap_rules"])["leap_rules"][0]
    for model, exported, left_out in (
        (
            models.World,
            {**data["world"], "cover_object_key": 1},
            {"id", "slug", "owner_id", "published", "created_at", "updated_at"}
            | {"cover_thumb_key", "cover_status"},
        ),
        (models.Calendar, calendar, parent | {"created_at", "updated_at"}),
        (models.CalendarEra, calendar["eras"][0], {"calendar_id", "position"}),
        (models.CalendarMonth, calendar["months"][0], {"id", "calendar_id", "position"}),
        (models.CalendarLeapRule, leap_rule, {"id", "calendar_id", "month_id"}),
        (models.EntityType, data["entity_types"][0], parent),
        (
            models.FieldDefinition,
            next(t for t in data["entity_types"] if t["fields"])["fields"][0],
            parent | {"entity_type_id", "created_at", "updated_at"},
        ),
        (models.Entity, entity, {"world_id", "search_tsv"}),
        (
            models.Media,
            entity["images"][0],
            parent | stored | {"entity_id", "thumb_status"},
        ),
        (models.RelationshipType, data["relationship_types"][0], parent | {"is_symmetric"}),
        (models.Relationship, data["relationships"][0], parent),
        (models.MapFeatureGroup, data["map_groups"][0], parent),
        (
            models.WorldMap,
            data["maps"][0],
            parent | stored | {"render_key", "image_status", "updated_at"},
        ),
        (models.MapFeature, data["maps"][0]["features"][0], {"id", "map_id"}),
    ):
        columns = {column.key for column in inspect(model).column_attrs}
        assert columns - left_out - set(exported) == set(), model.__name__


async def test_only_the_owner_can_export(full_world, importer, grant_role) -> None:
    ana, world_id = full_world
    bob, _ = importer
    assert (await bob.get(f"/api/worlds/{world_id}/export")).status_code == 404
    bob_id = (await bob.get("/api/auth/me")).json()["id"]
    await grant_role(world_id, bob_id, "editor")
    assert (await bob.get(f"/api/worlds/{world_id}/export")).status_code == 403
    resp = await ana.get(f"/api/worlds/{world_id}/export")
    assert resp.headers["content-type"] == "application/zip"
    assert resp.headers["content-disposition"].startswith('attachment; filename="bersee-20')
    ana.cookies.clear()
    assert (await ana.get(f"/api/worlds/{world_id}/export")).status_code == 401


async def test_an_image_lost_from_storage_doesnt_stop_an_export(
    full_world, importer, database_engine
) -> None:
    ana, world_id = full_world
    bob, jobs = importer
    async with database_engine.connect() as conn:
        for query in (
            "SELECT cover_object_key FROM worlds",
            "SELECT object_key FROM maps WHERE name = 'Coast'",
            "SELECT object_key FROM media WHERE media_role = 'portrait'",
        ):
            await storage.delete_object((await conn.execute(text(query))).scalar_one())
    exported = await _export(ana, world_id)
    data, images = _unzip(exported)
    assert len(images) == 3
    assert data["world"]["cover"] is None

    copy = (await _import(bob, exported)).json()
    assert copy["cover_status"] is None
    maps = (await bob.get(f"/api/worlds/{copy['id']}/maps")).json()
    assert [(m["name"], m["image_status"], m["width"], m["feature_count"]) for m in maps] == [
        ("Coast", "failed", 200, 5),
        ("Ys: Harbour/1", "pending", 300, 0),
    ]
    assert copy["cover_version"] is None
    assert [m["image_version"] is None for m in maps] == [True, False]
    assert len(jobs) == 3


@STORAGE_DOWN
async def test_export_fails_cleanly_when_storage_is_down(full_world, monkeypatch, error) -> None:
    """Before the first byte, so that nobody is left with half a file that
    looks like a backup."""
    ana, world_id = full_world

    async def down(key: str):
        raise error

    monkeypatch.setattr(storage, "open_object_stream", down)
    resp = await ana.get(f"/api/worlds/{world_id}/export")
    assert (resp.status_code, resp.json()["detail"]) == (502, "The image storage isn't answering")


async def test_values_the_app_lets_drift_still_import(full_world, importer) -> None:
    ana, world_id = full_world
    bob, _ = importer
    world = f"/api/worlds/{world_id}"
    types = {t["name"]: t["id"] for t in (await ana.get(f"{world}/entities/types")).json()}
    fields_url = f"{world}/entities/types/{types['Ship']}/fields"
    fields = {f["label"]: f["id"] for f in (await ana.get(fields_url)).json()}
    entities = {e["slug"]: e["id"] for e in (await ana.get(f"{world}/entities")).json()["items"]}
    # An option in use goes away, a field with values goes away, and so does an
    # entity that a field points to.
    resp = await ana.patch(f"{fields_url}/{fields['Rig']}", json={"config": {"options": ["Brig"]}})
    assert resp.status_code == 200
    assert (await ana.delete(f"{fields_url}/{fields['Tons']}")).status_code == 204
    assert (await ana.delete(f"{world}/entities/{entities['mara-2']}")).status_code == 204

    resp = await _import(bob, await _export(ana, world_id))
    assert resp.status_code == 201, resp.text
    data, _ = _unzip(await _export(bob, resp.json()["id"]))
    labels = {f["id"]: f["label"] for t in data["entity_types"] for f in t["fields"]}
    gull = next(e for e in data["entities"] if e["slug"] == "gull")
    values = {labels[key]: value for key, value in gull["custom_fields"].items()}
    assert values["Rig"] == "Sloop"
    assert not {"Tons", "Any"} & set(values)


async def test_slugs_of_hidden_entities_follow_their_names(full_world, importer) -> None:
    """The file doesn't say whether visitors saw the others, so links to them may
    be out there."""
    ana, world_id = full_world
    bob, _ = importer
    data, images = _unzip(await _export(ana, world_id))
    wanted = [
        # name, slug, hidden, slug after the import
        ("Lord Vane", "zzz-king", True, "lord-vane-3"),
        ("Lord Vane", "zzz-heir", True, "lord-vane-4"),
        ("Lord Vane", "lord-vane-2", True, "lord-vane-2"),
        ("Somebody", "lord-vane", False, "lord-vane"),
        ("Renamed", "an-old-name", False, "an-old-name"),
    ]
    template = {**data["entities"][0], "images": [], "custom_fields": {}, "tags": []}
    for name, slug, hidden, _ in wanted:
        more = {"id": str(uuid.uuid4()), "name": name, "slug": slug, "hidden_from_public": hidden}
        data["entities"].append({**template, **more})
    resp = await _import(bob, _zip(data, images))
    assert resp.status_code == 201, resp.text
    copy, _ = _unzip(await _export(bob, resp.json()["id"]))
    found = {(e["name"], e["slug"], e["hidden_from_public"]) for e in copy["entities"]}
    assert {(name, after, hidden) for name, _, hidden, after in wanted} <= found


async def test_photos_added_by_hand_lose_their_metadata(full_world, importer) -> None:
    ana, world_id = full_world
    bob, _ = importer
    data, images = _unzip(await _export(ana, world_id))
    exif = Image.Exif()
    exif[271] = "SpyCam Industries"
    comment = _image("JPEG", comment=b"taken at home")
    portrait, *_ = data["entities"][0]["images"]
    images |= {data["world"]["cover"]: comment, portrait["file"]: _image("JPEG", exif=exif)}
    copy = (await _import(bob, _zip(data, images))).json()
    _, stored = _unzip(await _export(bob, copy["id"]))
    for name in (data["world"]["cover"], portrait["file"]):
        assert b"SpyCam" not in stored[name] and b"taken at home" not in stored[name]
        assert Image.open(io.BytesIO(stored[name])).size == (300, 200)
    assert stored[data["maps"][0]["file"]] == images[data["maps"][0]["file"]]


async def test_animated_images_added_by_hand_lose_their_metadata(full_world, importer) -> None:
    ana, world_id = full_world
    bob, _ = importer
    data, images = _unzip(await _export(ana, world_id))
    names = {
        "PNG": data["world"]["cover"],
        "WebP": data["maps"][0]["file"],
        "GIF": data["entities"][0]["images"][0]["file"],
    }
    images |= {name: animations.CASES[fmt].tagged for fmt, name in names.items()}

    resp = await _import(bob, _zip(data, images))
    assert resp.status_code == 201, resp.text
    exported, stored = _unzip(await _export(bob, resp.json()["id"]))

    assert stored[exported["world"]["cover"]] == animations.CASES["PNG"].clean
    assert stored[exported["maps"][0]["file"]] == animations.CASES["WebP"].clean
    image = exported["entities"][0]["images"][0]["file"]
    assert stored[image] == animations.CASES["GIF"].clean


@pytest.mark.parametrize("name", animations.BROKEN_GIFS)
async def test_a_broken_gif_travels_with_its_whole_frames(full_world, importer, name) -> None:
    ana, world_id = full_world
    bob, _ = importer
    broken, whole = animations.BROKEN_GIFS[name]
    data, images = _unzip(await _export(ana, world_id))
    images[data["entities"][0]["images"][0]["file"]] = broken

    resp = await _import(bob, _zip(data, images))
    if not whole:
        assert resp.status_code == 422
        assert "File is not a valid image" in resp.json()["detail"]
        return
    stored = []
    for _ in range(2):
        assert resp.status_code == 201, resp.text
        exported = await _export(bob, resp.json()["id"])
        data, images = _unzip(exported)
        stored.append(images[data["entities"][0]["images"][0]["file"]])
        resp = await _import(bob, exported)

    frames = animations.shown(animations.CASES["GIF"].clean)[3]
    assert animations.shown(stored[0])[3] == frames[:whole]
    assert stored[1] == stored[0]


async def test_import_without_a_queue_stops_asking(full_world, importer) -> None:
    ana, world_id = full_world
    bob, _ = importer
    asked = []

    async def unreachable(*job: object) -> bool:
        asked.append(job)
        return False

    bob._transport.app.dependency_overrides[get_enqueuer] = lambda: unreachable
    resp = await _import(bob, await _export(ana, world_id))
    assert resp.status_code == 201
    assert len(asked) == 1  # each try takes seconds
    # Left for the worker's own check for images nobody is working on.
    assert resp.json()["cover_status"] == "pending"


async def test_a_mood_travels_and_older_files_get_ember(full_world, importer) -> None:
    ana, world_id = full_world
    bob, _ = importer
    await ana.patch(f"/api/worlds/{world_id}", json={"mood": "star"})
    data, images = _unzip(await _export(ana, world_id))
    assert (data["version"], data["world"]["mood"]) == (2, "star")
    assert (await _import(bob, _zip(data, images))).json()["mood"] == "star"
    data["version"] = 1
    del data["world"]["mood"]
    assert (await _import(bob, _zip(data, images))).json()["mood"] == "ember"


async def test_months_have_no_ids_in_a_file(full_world, importer) -> None:
    """Should one have some anyway, they say nothing."""
    ana, world_id = full_world
    bob, _ = importer
    data, images = _unzip(await _export(ana, world_id))
    months = [month for calendar in data["calendars"] for month in calendar["months"]]
    assert {tuple(month) for month in months} == {("name", "day_count", "is_intercalary")}

    stored = (await ana.get(f"/api/worlds/{world_id}/calendars")).json()
    ids = {month["id"] for calendar in stored for month in calendar["months"]}
    for month, month_id in zip(months, ids, strict=True):
        month["id"] = month_id
    resp = await _import(bob, _zip(data, images))
    assert resp.status_code == 201, resp.text
    imported = (await bob.get(f"/api/worlds/{resp.json()['id']}/calendars")).json()
    assert ids.isdisjoint(m["id"] for c in imported for m in c["months"])


def _set(path: str, value):
    """An edit to world.json: 'entities.0.slug' and what to put there."""

    def edit(data: dict, images: dict[str, bytes]) -> None:
        *way, last = [int(p) if p.isdecimal() else p for p in path.split(".")]
        for step in way:
            data = data[step]
        data[last] = value

    return edit


def _first(field_type: str, value):
    def edit(data: dict, images: dict[str, bytes]) -> None:
        fields = [f for t in data["entity_types"] for f in t["fields"]]
        field = next(f for f in fields if f["field_type"] == field_type)
        gull = next(e for e in data["entities"] if e["slug"] == "gull")
        gull["custom_fields"][field["id"]] = value

    return edit


def _image_edit(change):
    def edit(data: dict, images: dict[str, bytes]) -> None:
        change(images, data["world"]["cover"])

    return edit


STRANGER = str(uuid.UUID(int=7))
BAD_FILES = {
    "other json": (lambda d, i: d.clear(), "This isn't a world exported from Loreweave"),
    "newer version": (_set("version", 3), "newer version of Loreweave"),
    "version nonsense": (_set("version", "one"), "This isn't a world exported from Loreweave"),
    "missing part": (lambda d, i: d.pop("maps"), "mistake at maps: Field required"),
    "not a list": (_set("maps", {}), "mistake at maps: Input should be a valid array"),
    "not an object": (_set("world", []), "mistake at world: Input should be an object"),
    "empty name": (_set("world.name", ""), "mistake at world.name"),
    "unknown mood": (_set("world.mood", "volcano"), "mistake at world.mood"),
    "slug with a path": (_set("entities.0.slug", "../x"), "mistake at entities.0.slug"),
    "duplicate slug": (
        lambda d, i: d["entities"][0].update(slug=d["entities"][1]["slug"]),
        "can't store",
    ),
    "same id twice": (
        lambda d, i: d["entities"][0].update(id=d["entities"][1]["id"]),
        "can't store",
    ),
    "text postgres refuses": (_set("entities.0.body", "a\0b"), "can't store"),
    "number too big": (_set("entities.0.start_year", 2**31), "mistake at entities.0.start_year"),
    "number too big for the column": (_set("maps.0.sort_order", 2**40), "can't store"),
    "huge number in a field": (_first("number", 10**400), "'Tons' must be a finite number"),
    "infinite number in a field": (_first("number", float("inf")), "must be a finite number"),
    "object in a field": (_first("text", {"a": 1}), "'Motto' must be a string"),
    "bad reference": (_first("reference", "mara"), "'Captain' must be an entity id"),
    "unknown field": (_set("entities.0.custom_fields", {STRANGER: 1}), "isn't in the file"),
    "many unknown config keys": (
        lambda d, i: next(t for t in d["entity_types"] if t["fields"])["fields"][0].update(
            config={f"x{n}": 1 for n in range(9)}
        ),
        "Unknown config keys: x0, x1, x2, x3, x4 and 4 more",
    ),
    "unknown field config": (
        lambda d, i: next(t for t in d["entity_types"] if t["fields"])["fields"][0].update(
            config={"x": 1}
        ),
        "Unknown config keys: x",
    ),
    "unknown type": (_set("entities.0.entity_type_id", STRANGER), "an entity type that isn't"),
    "unknown entity": (_set("relationships.0.source_entity_id", STRANGER), "an entity that isn't"),
    "related to itself": (
        lambda d, i: d["relationships"][0].update(
            source_entity_id=d["relationships"][0]["target_entity_id"]
        ),
        "can't store",
    ),
    "unknown group": (_set("maps.0.features.0.group_id", STRANGER), "a map group that isn't"),
    "unknown map": (_set("maps.0.features.0.target_map_id", STRANGER), "a map that isn't"),
    "unknown era": (_set("entities.0.start_era_id", STRANGER), "an era that isn't"),
    "impossible date": (_set("entities.0.end_day", 31), "Mara: end date: Flow has 29 days"),
    "off the map": (
        _set("maps.0.features.0.geometry", {"x": 2, "y": 0}),
        "x must be a number in [0, 1]",
    ),
    "no calendar": (_set("calendars", []), "no active calendar"),
    "two calendars": (
        lambda d, i: [c.update(is_active=True) for c in d["calendars"]],
        "more than one active calendar",
    ),
    "impossible calendar": (
        lambda d, i: d["calendars"][0].update(epoch_weekday=99),
        "epoch weekday is out of range",
    ),
    "two portraits": (_set("entities.0.images.1.media_role", "portrait"), "can't store"),
    "empty tag": (_set("tags.0", "#"), "Tag name must be"),
    "image not there": (_image_edit(lambda i, c: i.pop(c)), "cover.jpg is missing from the file"),
    "image that isn't one": (
        _image_edit(lambda i, c: i.update({c: b"<svg/>"})),
        "cover.jpg: File is not a valid image",
    ),
    "moving cover": (_image_edit(lambda i, c: i.update({c: _gif()})), "kind of image"),
    "image used twice": (
        lambda d, i: d["maps"][0].update(file=d["world"]["cover"]),
        "names the same image twice",
    ),
}


async def test_bad_files_leave_nothing_behind(full_world, importer, written) -> None:
    ana, world_id = full_world
    bob, jobs = importer
    exported = await _export(ana, world_id)
    for case, (edit, message) in BAD_FILES.items():
        data, images = _unzip(exported)
        edit(data, images)
        resp = await _import(bob, _zip(data, images))
        assert resp.status_code == 422, (case, resp.text)
        assert message in resp.json()["detail"], case
        assert (await bob.get("/api/worlds")).json() == [], case
        assert written() == set(), case
    assert jobs == []


async def test_a_million_bad_items_are_one_mistake(importer) -> None:
    bob, _ = importer
    empty = dict.fromkeys(
        ("calendars", "entity_types", "tags", "relationship_types", "relationships"), []
    )
    data = json.dumps(
        {
            "format": "loreweave-world",
            "version": 2,
            "world": {"name": "Big", "description": "", "cover": None},
            **empty,
            "entities": [0] * 1_000_000,
            "map_groups": [],
            "maps": [],
        }
    ).encode()

    with pytest.raises(ValidationError) as caught:
        WorldFile.model_validate_json(data)
    assert caught.value.error_count() == 1

    resp = await _import(bob, _zip(data, {}))
    assert resp.status_code == 422
    detail = "The file has a mistake at entities.0: Input should be an object"
    assert resp.json()["detail"] == detail


def test_missing_parts_dont_each_copy_the_file() -> None:
    # Nine parts are missing, and they share one copy of the content.
    data = b'{"format":"loreweave-world","version":2,"junk":[' + b"0," * 999_999 + b"0]}"
    tracemalloc.start()
    try:
        with pytest.raises(WorldFileError, match="mistake at world: Field required"):
            _parse(data)
        peak = tracemalloc.get_traced_memory()[1]
    finally:
        tracemalloc.stop()
    assert peak < 30_000_000  # the list is 8 MB


def _types_in(annotation) -> Iterator[Any]:
    yield annotation
    for part in get_args(annotation):
        yield from _types_in(part)


def _lists_in(model: type[BaseModel]) -> Iterator[tuple[type[BaseModel], str]]:
    """(model, field) for every list in `model` and in the models it holds."""
    for name, field in model.model_fields.items():
        types = list(_types_in(field.annotation))
        if any(get_origin(part) is list for part in types):
            yield model, name
        for part in types:
            if isinstance(part, type) and issubclass(part, BaseModel):
                yield from _lists_in(part)


def test_every_list_stops_at_its_first_mistake() -> None:
    lists = list(_lists_in(WorldFile))
    assert {"entities", "eras", "features"} <= {name for _, name in lists}
    for model, name in lists:
        with pytest.raises(ValidationError) as caught:
            model.model_validate({name: [object(), object()]})
        mistakes = [error for error in caught.value.errors() if error["loc"][0] == name]
        assert len(mistakes) == 1, f"{model.__name__}.{name}"


async def test_files_that_arent_world_files(importer) -> None:
    bob, _ = importer
    other = io.BytesIO()
    with zipfile.ZipFile(other, "w") as archive:
        archive.writestr("readme.txt", "hello")
    nested = b'{"format":' + b"[" * 100_000
    for data in (b"not a zip", b"PK\5\6" + b"\0" * 18, other.getvalue(), _zip(nested, {})):
        resp = await _import(bob, data)
        assert resp.status_code == 422
        assert resp.json()["detail"] == "This isn't a world exported from Loreweave"


async def test_damaged_download(full_world, importer) -> None:
    ana, world_id = full_world
    bob, _ = importer
    data = bytearray(await _export(ana, world_id))
    assert (await _import(bob, bytes(data[:-2000]))).status_code == 422
    data[300] ^= 0xFF  # inside the first image
    resp = await _import(bob, bytes(data))
    assert (resp.status_code, resp.json()["detail"]) == (422, "cover.jpg is damaged")
    assert (await bob.get("/api/worlds")).json() == []


async def test_what_a_small_file_can_unpack_to_is_limited(
    full_world, importer, monkeypatch
) -> None:
    ana, world_id = full_world
    bob, _ = importer
    exported = await _export(ana, world_id)
    data, images = _unzip(exported)

    async def refused(content: bytes) -> str:
        resp = await _import(bob, content)
        assert resp.status_code == 422
        return resp.json()["detail"]

    with monkeypatch.context() as patch:
        patch.setattr(world_import, "MAX_DATA_BYTES", 1000)
        assert await refused(exported) == "world.json is too large"
    with monkeypatch.context() as patch:
        # The list of contents, which zipfile would read whatever its size.
        patch.setattr(world_import, "_MAX_READ_BYTES", 200)
        assert await refused(exported) == "This isn't a world exported from Loreweave"
    padded = {**images, data["world"]["cover"]: images[data["world"]["cover"]] + b"\0" * 5_000_000}
    with monkeypatch.context() as patch:
        patch.setattr(get_settings(), "world_import_max_bytes", 4_000_000)
        assert "add up to more than" in await refused(_zip(data, padded))
    with monkeypatch.context() as patch:
        patch.setattr(get_settings(), "map_max_bytes", 1_000_000)
        patch.setattr(get_settings(), "media_max_bytes", 1_000_000)
        assert await refused(_zip(data, padded)) == "cover.jpg is too large"


@STORAGE_DOWN
async def test_failing_storage_leaves_nothing_behind(
    full_world, importer, written, monkeypatch, error
) -> None:
    ana, world_id = full_world
    bob, jobs = importer
    exported = await _export(ana, world_id)
    put_object, puts = storage.put_object, []

    async def fails_third(key: str, data: bytes, content_type: str) -> None:
        puts.append(key)
        if len(puts) == 3:
            raise error
        await put_object(key, data, content_type)

    monkeypatch.setattr(storage, "put_object", fails_third)
    resp = await _import(bob, exported)
    assert (resp.status_code, resp.json()["detail"]) == (502, "The image storage isn't answering")
    assert len(puts) >= 3
    assert written() == set()
    assert (await bob.get("/api/worlds")).json() == []
    assert jobs == []

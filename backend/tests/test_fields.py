import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

MISSING = "00000000-0000-0000-0000-000000000000"


async def _type_id(client: httpx.AsyncClient, world: dict, key: str = "person") -> str:
    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    return next(t["id"] for t in types if t["key"] == key)


async def _create_field(
    client: httpx.AsyncClient, world: dict, type_id: str, **body
) -> httpx.Response:
    return await client.post(
        f"/api/worlds/{world['id']}/entities/types/{type_id}/fields", json=body
    )


async def _entity(
    client: httpx.AsyncClient, world: dict, type_id: str, name: str, **extra
) -> httpx.Response:
    return await client.post(
        f"/api/worlds/{world['id']}/entities",
        json={"entity_type_id": type_id, "name": name, **extra},
    )


async def test_create_and_list_field_definitions(client, world) -> None:
    person = await _type_id(client, world)
    resp = await _create_field(
        client,
        world,
        person,
        label="Age",
        field_type="number",
        config={"default": 30},
    )
    assert resp.status_code == 201, resp.text
    created = resp.json()
    assert created["key"] == "age"
    assert created["required"] is False
    assert created["sort_order"] == 0
    assert created["config"] == {"default": 30}

    second = await _create_field(client, world, person, label="Age!", field_type="text")
    assert second.json()["key"] == "age-2"  # suffixed within the type
    assert second.json()["sort_order"] == 1  # appended

    listing = await client.get(f"/api/worlds/{world['id']}/entities/types/{person}/fields")
    assert [f["key"] for f in listing.json()] == ["age", "age-2"]


async def test_same_key_allowed_on_different_types(client, world) -> None:
    person = await _type_id(client, world)
    place = await _type_id(client, world, "place")
    assert (
        await _create_field(client, world, person, label="Age", field_type="number")
    ).status_code == 201
    resp = await _create_field(client, world, place, label="Age", field_type="number")
    assert resp.status_code == 201
    assert resp.json()["key"] == "age"  # uniqueness is per entity type


async def test_unknown_field_type_rejected(client, world) -> None:
    person = await _type_id(client, world)
    resp = await _create_field(client, world, person, label="Geo", field_type="geolocation")
    assert resp.status_code == 422


async def test_select_config_validation(client, world) -> None:
    person = await _type_id(client, world)
    ok = await _create_field(
        client,
        world,
        person,
        label="Alignment",
        field_type="single_select",
        config={"options": ["good", "neutral", "evil"], "default": "neutral"},
    )
    assert ok.status_code == 201, ok.text
    for bad_config in (
        {},  # options missing
        {"options": []},  # empty
        {"options": ["good", "good"]},  # duplicates
        {"options": ["good", 3]},  # non-strings
        {"options": ["good"], "extra": 1},  # unknown keys
        {"options": ["good"], "default": "chaotic"},  # default not an option
    ):
        resp = await _create_field(
            client,
            world,
            person,
            label="Broken",
            field_type="single_select",
            config=bad_config,
        )
        assert resp.status_code == 422, bad_config


async def test_reference_config_validation(client, world) -> None:
    person = await _type_id(client, world)
    place = await _type_id(client, world, "place")
    ok = await _create_field(
        client,
        world,
        person,
        label="Hometown",
        field_type="reference",
        config={"target_entity_type_id": place},
    )
    assert ok.status_code == 201, ok.text
    resp = await _create_field(
        client,
        world,
        person,
        label="Broken ref",
        field_type="reference",
        config={"target_entity_type_id": MISSING},
    )
    assert resp.status_code == 422
    resp = await _create_field(
        client,
        world,
        person,
        label="Broken ref",
        field_type="reference",
        config={"target_entity_type_id": "not-a-uuid"},
    )
    assert resp.status_code == 422


async def test_all_eight_kinds_validate_entity_values(client, world) -> None:
    """End-to-end through the Task 1 write hook: one field of every kind."""
    person = await _type_id(client, world)
    place = await _type_id(client, world, "place")
    home = (await _entity(client, world, place, "The Shire")).json()

    fields = {}
    for label, ftype, config in (
        ("Title", "text", {}),
        ("Liturgy", "markdown", {}),
        ("Age", "number", {}),
        ("Alive", "boolean", {}),
        ("Born on", "date", {}),
        ("Alignment", "single_select", {"options": ["good", "evil"]}),
        ("Epithets", "multi_select", {"options": ["brave", "kind", "grey"]}),
        ("Hometown", "reference", {"target_entity_type_id": place}),
    ):
        resp = await _create_field(
            client, world, person, label=label, field_type=ftype, config=config
        )
        assert resp.status_code == 201, resp.text
        fields[ftype] = resp.json()["id"]

    good = {
        fields["text"]: "Mr.",
        fields["markdown"]: "# Hymn\n\nof the *Sea*",
        fields["number"]: 33,
        fields["boolean"]: True,
        fields["date"]: "2968-09-22",
        fields["single_select"]: "good",
        fields["multi_select"]: ["brave", "kind"],
        fields["reference"]: home["id"],
    }
    resp = await _entity(client, world, person, "Frodo", custom_fields=good)
    assert resp.status_code == 201, resp.text
    assert resp.json()["custom_fields"] == good

    for field_id, bad in (
        (fields["text"], 7),
        (fields["number"], "old"),
        (fields["number"], True),  # bools are not numbers
        (fields["boolean"], "yes"),
        (fields["date"], "22-09-2968"),
        (fields["date"], "2968-02-30"),  # not a real day
        (fields["single_select"], "chaotic"),
        (fields["multi_select"], ["brave", "brave"]),
        (fields["multi_select"], "brave"),
        (fields["reference"], MISSING),
        (fields["reference"], home["id"] + "x"),
    ):
        resp = await _entity(client, world, person, "Broken", custom_fields={field_id: bad})
        assert resp.status_code == 422, (field_id, bad)


async def test_typed_reference_rejects_wrong_type_and_wrong_world(client, world) -> None:
    person = await _type_id(client, world)
    place = await _type_id(client, world, "place")
    ref = (
        await _create_field(
            client,
            world,
            person,
            label="Hometown",
            field_type="reference",
            config={"target_entity_type_id": place},
        )
    ).json()["id"]
    sam = (await _entity(client, world, person, "Sam")).json()
    resp = await _entity(client, world, person, "Frodo", custom_fields={ref: sam["id"]})
    assert resp.status_code == 422  # Sam is a person, not a place

    other = (await client.post("/api/worlds", json={"name": "Bellum"})).json()
    other_place = await _type_id(client, other, "place")
    alien = (await _entity(client, other, other_place, "Zog City")).json()
    resp = await _entity(client, world, person, "Frodo", custom_fields={ref: alien["id"]})
    assert resp.status_code == 422  # references never cross worlds


async def test_required_field_enforced_on_create(client, world) -> None:
    person = await _type_id(client, world)
    domain = (
        await _create_field(
            client,
            world,
            person,
            label="Domain",
            field_type="text",
            required=True,
            config={"default": "unknown"},
        )
    ).json()["id"]
    # The server never auto-writes defaults — required still bites.
    resp = await _entity(client, world, person, "Elbereth")
    assert resp.status_code == 422
    resp = await _entity(client, world, person, "Elbereth", custom_fields={domain: "stars"})
    assert resp.status_code == 201


async def test_patch_field_definition(client, world) -> None:
    person = await _type_id(client, world)
    created = (
        await _create_field(
            client,
            world,
            person,
            label="Alignment",
            field_type="single_select",
            config={"options": ["good", "evil"]},
        )
    ).json()
    url = f"/api/worlds/{world['id']}/entities/types/{person}/fields/{created['id']}"
    resp = await client.patch(
        url, json={"label": "Moral alignment", "required": True, "sort_order": 5}
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["label"] == "Moral alignment"
    assert resp.json()["key"] == "alignment"  # renames never touch keys
    assert resp.json()["required"] is True
    assert resp.json()["sort_order"] == 5

    resp = await client.patch(url, json={"config": {"options": ["good", "neutral", "evil"]}})
    assert resp.json()["config"]["options"] == ["good", "neutral", "evil"]
    assert (await client.patch(url, json={"config": {"options": []}})).status_code == 422
    assert (await client.patch(url, json={"label": None})).status_code == 422
    # field_type is immutable: unknown fields are ignored by the schema.
    resp = await client.patch(url, json={"field_type": "text"})
    assert resp.status_code == 200
    assert resp.json()["field_type"] == "single_select"


async def test_delete_definition_orphans_values(client, world) -> None:
    person = await _type_id(client, world)
    age = (await _create_field(client, world, person, label="Age", field_type="number")).json()[
        "id"
    ]
    frodo = (await _entity(client, world, person, "Frodo", custom_fields={age: 50})).json()
    resp = await client.delete(f"/api/worlds/{world['id']}/entities/types/{person}/fields/{age}")
    assert resp.status_code == 204  # allowed even though values exist
    resp = await client.get(f"/api/worlds/{world['id']}/entities/{frodo['id']}")
    assert resp.json()["custom_fields"] == {}  # orphaned key stripped on read


async def test_type_change_drops_orphaned_custom_field_values(
    client, world, database_engine: AsyncEngine
) -> None:
    """Changing entity_type_id must genuinely DROP the old type's
    custom-field values from storage, not merely hide them via
    strip_orphans on read — otherwise flipping the type back RESURRECTS a
    value that had been invisible in the meantime (a stale value the user
    thought was gone reappears)."""
    person = await _type_id(client, world)
    place = await _type_id(client, world, "place")
    age = (await _create_field(client, world, person, label="Age", field_type="number")).json()[
        "id"
    ]
    frodo = (await _entity(client, world, person, "Frodo", custom_fields={age: 50})).json()
    assert frodo["custom_fields"] == {age: 50}

    url = f"/api/worlds/{world['id']}/entities/{frodo['id']}"
    resp = await client.patch(url, json={"entity_type_id": place})
    assert resp.status_code == 200, resp.text
    assert resp.json()["custom_fields"] == {}  # place has no such field

    # Direct DB check: the old A-field value must be gone from storage, not
    # merely hidden by strip_orphans on read (which never rewrites storage).
    async with database_engine.connect() as conn:
        stored = (
            await conn.execute(
                text("SELECT custom_fields FROM entities WHERE id = :id"),
                {"id": frodo["id"]},
            )
        ).scalar_one()
    assert stored == {}

    resp = await client.patch(url, json={"entity_type_id": person})
    assert resp.status_code == 200, resp.text
    assert resp.json()["custom_fields"] == {}  # must NOT resurrect {age: 50}

    resp = await client.get(url)
    assert resp.json()["custom_fields"] == {}


async def test_type_change_keeps_new_field_value_provided_in_same_patch(client, world) -> None:
    """A custom_fields value for the NEW type submitted in the SAME PATCH
    that changes entity_type_id must survive the orphan strip — it's valid
    for the new type, so the strip must run after the merge."""
    person = await _type_id(client, world)
    place = await _type_id(client, world, "place")
    place_field = (
        await _create_field(client, world, place, label="Founded", field_type="number")
    ).json()["id"]
    frodo = (await _entity(client, world, person, "Frodo")).json()

    resp = await client.patch(
        f"/api/worlds/{world['id']}/entities/{frodo['id']}",
        json={"entity_type_id": place, "custom_fields": {place_field: 1420}},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["custom_fields"] == {place_field: 1420}


async def test_fields_isolated_between_worlds_and_types(client, world) -> None:
    person = await _type_id(client, world)
    age = (await _create_field(client, world, person, label="Age", field_type="number")).json()[
        "id"
    ]
    place = await _type_id(client, world, "place")
    # Right world, wrong type in the path → 404.
    resp = await client.patch(
        f"/api/worlds/{world['id']}/entities/types/{place}/fields/{age}",
        json={"label": "Nope"},
    )
    assert resp.status_code == 404
    other = (await client.post("/api/worlds", json={"name": "Bellum"})).json()
    resp = await client.get(f"/api/worlds/{other['id']}/entities/types/{person}/fields")
    assert resp.status_code == 404  # type not in that world


async def test_non_member_gets_404(client, world) -> None:
    person = await _type_id(client, world)
    await client.post("/api/auth/logout")
    await client.post(
        "/api/auth/register",
        json={
            "email": "ben@example.com",
            "password": "another fine passphrase",
            "display_name": "Ben",
        },
    )
    resp = await client.get(f"/api/worlds/{world['id']}/entities/types/{person}/fields")
    assert resp.status_code == 404


@pytest.mark.parametrize("literal", ["1e400", "-1e400", "NaN", "9" * 400])
async def test_non_finite_number_field_is_rejected(client, world, literal) -> None:
    """A number field must reject inf/nan. They reach Postgres as the JSONB
    token `Infinity`/`NaN`, which it refuses — previously an unhandled 500."""
    person = await _type_id(client, world)
    field_id = (
        await _create_field(client, world, person, label="Age", field_type="number")
    ).json()["id"]

    # Raw content, not json=, so the literal survives as a float rather than
    # being normalized by the client's JSON encoder.
    response = await client.post(
        f"/api/worlds/{world['id']}/entities",
        content=(
            f'{{"entity_type_id": "{person}", "name": "Ys", '
            f'"custom_fields": {{"{field_id}": {literal}}}}}'
        ),
        headers={"Content-Type": "application/json"},
    )

    assert response.status_code == 422, response.text
    assert "finite" in response.json()["detail"].lower()

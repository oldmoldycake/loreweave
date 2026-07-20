import httpx
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from app.services.wikilinks import parse_wikilinks


def test_parse_targets_aliases_and_dedupe() -> None:
    body = "Born in [[The Shire]], friend of [[Samwise Gamgee|Sam]], back to [[The Shire]] again."
    assert parse_wikilinks(body) == ["The Shire", "Samwise Gamgee"]


def test_parse_ignores_empty_and_malformed() -> None:
    # [[]] has no target; [[ ]] trims to empty; [[a|b|c]] targets 'a'
    # (pipes are legal in the display part); unclosed links don't match.
    assert parse_wikilinks("[[]] [[ ]] [[a|b|c]] [[unclosed") == ["a"]


def test_parse_collapses_internal_whitespace():
    """A double space typed in the editor, or a newline inserted by a
    formatter wrapping a long line, must not fork a link target — both
    spellings have to reach the same entity name."""
    assert parse_wikilinks("[[The  Shire]]") == ["The Shire"]
    assert parse_wikilinks("[[The\nShire]]") == ["The Shire"]
    # ...and the two spellings collapse to ONE target, not two.
    assert parse_wikilinks("[[  The  Shire  ]] and [[The Shire]]") == ["The Shire"]


def test_parse_collapses_whitespace_parity_with_frontend():
    """Python's \\s and JS's \\s disagree at the edges: Python additionally
    matches the C0 info separators U+001C-U+001F and NEL (U+0085); JS
    additionally matches the BOM/ZWNBSP (U+FEFF). The frontend runs its own
    collapse client-side against the same entity names (wikilinkText.ts),
    so the whitespace class here must be the UNION of both deltas — not
    just Python's native \\s — or a target normalizes on one side and not
    the other."""
    assert parse_wikilinks("[[The\x85Shire]]") == ["The Shire"]  # NEL
    bom = chr(0xFEFF)
    assert parse_wikilinks(f"[[The{bom}Shire]]") == ["The Shire"]  # BOM, JS-only \s char


async def _entity(client: httpx.AsyncClient, world: dict, key: str, name: str, **extra) -> dict:
    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    type_id = next(t["id"] for t in types if t["key"] == key)
    resp = await client.post(
        f"/api/worlds/{world['id']}/entities",
        json={"entity_type_id": type_id, "name": name, **extra},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _mentions(engine: AsyncEngine, source_id: str) -> set[tuple[str | None, str | None]]:
    async with engine.connect() as conn:
        rows = (
            await conn.execute(
                text(
                    "SELECT target_entity_id::text, unresolved_name"
                    " FROM entity_mentions WHERE source_entity_id = :s"
                ),
                {"s": source_id},
            )
        ).all()
    return {(r[0], r[1]) for r in rows}


async def test_create_indexes_resolved_and_unresolved(client, world, database_engine) -> None:
    shire = await _entity(client, world, "place", "The Shire")
    frodo = await _entity(
        client,
        world,
        "person",
        "Frodo",
        body="Born in [[The Shire]], cousin of [[Merry]].",
    )
    assert await _mentions(database_engine, frodo["id"]) == {
        (shire["id"], None),
        (None, "Merry"),
    }


async def test_body_update_rebuilds_mentions(client, world, database_engine) -> None:
    shire = await _entity(client, world, "place", "The Shire")
    frodo = await _entity(client, world, "person", "Frodo", body="Born in [[The Shire]].")
    resp = await client.patch(
        f"/api/worlds/{world['id']}/entities/{frodo['id']}",
        json={"body": "Now living in [[Rivendell]]."},
    )
    assert resp.status_code == 200
    assert await _mentions(database_engine, frodo["id"]) == {(None, "Rivendell")}
    assert shire  # old mention gone, not merely superseded


async def test_create_adopts_matching_unresolved(client, world, database_engine) -> None:
    frodo = await _entity(client, world, "person", "Frodo", body="Cousin of [[merry]].")
    merry = await _entity(client, world, "person", "Merry")  # case differs
    assert await _mentions(database_engine, frodo["id"]) == {(merry["id"], None)}


async def test_rename_adopts_matching_unresolved(client, world, database_engine) -> None:
    frodo = await _entity(client, world, "person", "Frodo", body="Cousin of [[Merry]].")
    meriadoc = await _entity(client, world, "person", "Meriadoc")
    assert await _mentions(database_engine, frodo["id"]) == {(None, "Merry")}
    resp = await client.patch(
        f"/api/worlds/{world['id']}/entities/{meriadoc['id']}",
        json={"name": "Merry"},
    )
    assert resp.status_code == 200
    assert await _mentions(database_engine, frodo["id"]) == {(meriadoc["id"], None)}


async def test_resolution_prefers_exact_case_then_lowest_slug(
    client, world, database_engine
) -> None:
    upper = await _entity(client, world, "person", "Rose")  # slug rose
    lower = await _entity(client, world, "person", "rose")  # slug rose-2
    exact = await _entity(client, world, "person", "Sam", body="Loves [[rose]].")
    assert await _mentions(database_engine, exact["id"]) == {(lower["id"], None)}
    tie = await _entity(client, world, "person", "Bilbo", body="Loves [[ROSE]].")
    # No exact-case match: lowest slug wins.
    assert await _mentions(database_engine, tie["id"]) == {(upper["id"], None)}


async def test_self_mentions_are_skipped(client, world, database_engine) -> None:
    frodo = await _entity(client, world, "person", "Frodo", body="I am [[Frodo]].")
    assert await _mentions(database_engine, frodo["id"]) == set()


async def test_same_target_from_two_spellings_is_one_row(client, world, database_engine) -> None:
    merry = await _entity(client, world, "person", "Merry")
    frodo = await _entity(client, world, "person", "Frodo", body="[[Merry]] and [[merry]].")
    assert await _mentions(database_engine, frodo["id"]) == {(merry["id"], None)}


async def test_overlong_target_is_skipped_not_500(client, world, database_engine) -> None:
    # Entity names cap at 200 chars (String(200)), so a longer target could
    # never resolve; and unresolved_name sits under a btree unique
    # constraint that 500s once a single index tuple gets too large. Skip
    # it during parsing rather than trying to store it.
    giant_name = "x" * 250
    frodo = await _entity(client, world, "person", "Frodo", body=f"Cousin of [[{giant_name}]].")
    assert await _mentions(database_engine, frodo["id"]) == set()


async def test_adoption_collapses_into_existing_resolved_row(
    client, world, database_engine
) -> None:
    # Collision guard: adoption targets an entity the source ALREADY has a
    # resolved row for. Frodo links [[Merry]] (resolved) and
    # [[Meriadoc Brandybuck]] (unresolved); renaming Merry to the unresolved
    # name must not produce two resolved rows for the same target — a
    # (source_entity_id, target_entity_id) unique violation.
    #
    # Since Task A2, Frodo (a backlink source of Merry) has its mentions
    # redriven from its body BEFORE adoption runs: "[[Meriadoc Brandybuck]]"
    # now resolves directly — no duplicate, no unique violation — while
    # "[[Merry]]" is genuinely stale text (no entity is named that anymore)
    # and correctly surfaces as unresolved rather than silently vanishing.
    merry = await _entity(client, world, "person", "Merry")
    frodo = await _entity(
        client,
        world,
        "person",
        "Frodo",
        body="[[Merry]] and [[Meriadoc Brandybuck]].",
    )
    assert await _mentions(database_engine, frodo["id"]) == {
        (merry["id"], None),
        (None, "Meriadoc Brandybuck"),
    }
    resp = await client.patch(
        f"/api/worlds/{world['id']}/entities/{merry['id']}",
        json={"name": "Meriadoc Brandybuck"},
    )
    assert resp.status_code == 200, resp.text
    # Exactly one resolved row targeting the renamed entity (no duplicate),
    # plus the now-stale "Merry" text correctly unresolved.
    assert await _mentions(database_engine, frodo["id"]) == {
        (merry["id"], None),
        (None, "Merry"),
    }


async def test_rename_unresolves_links_that_named_the_old_name(client, world) -> None:
    """A resolved mention stores only (source, target) — not the link text.
    After a rename the old text must stop resolving, or the prose says
    [[Merry]] while the link navigates to Pippin."""
    merry = await _entity(client, world, "person", "Merry")
    frodo = await _entity(client, world, "person", "Frodo", body="Cousin of [[Merry]].")

    links = (await client.get(f"/api/worlds/{world['id']}/entities/{frodo['id']}/links")).json()
    assert [e["name"] for e in links["resolved"]] == ["Merry"]

    resp = await client.patch(
        f"/api/worlds/{world['id']}/entities/{merry['id']}",
        json={"name": "Pippin"},
    )
    assert resp.status_code == 200, resp.text

    links = (await client.get(f"/api/worlds/{world['id']}/entities/{frodo['id']}/links")).json()
    assert links["resolved"] == []
    assert links["unresolved"] == ["Merry"]

    # ...and a NEW entity actually named Merry now adopts the link.
    real_merry = await _entity(client, world, "person", "Merry")
    links = (await client.get(f"/api/worlds/{world['id']}/entities/{frodo['id']}/links")).json()
    assert [e["entity"]["id"] for e in links["resolved"]] == [real_merry["id"]]


async def test_delete_leaves_inbound_links_unresolved_and_re_adoptable(client, world) -> None:
    """CASCADE drops the mention row entirely, so the link is not merely
    broken — it is unrecoverable, because adoption only scans rows that carry
    an unresolved_name."""
    merry = await _entity(client, world, "person", "Merry")
    frodo = await _entity(client, world, "person", "Frodo", body="Cousin of [[Merry]].")

    resp = await client.delete(f"/api/worlds/{world['id']}/entities/{merry['id']}")
    assert resp.status_code == 204

    links = (await client.get(f"/api/worlds/{world['id']}/entities/{frodo['id']}/links")).json()
    assert links["resolved"] == []
    assert links["unresolved"] == ["Merry"]

    replacement = await _entity(client, world, "person", "Merry")
    links = (await client.get(f"/api/worlds/{world['id']}/entities/{frodo['id']}/links")).json()
    assert [e["entity"]["id"] for e in links["resolved"]] == [replacement["id"]]

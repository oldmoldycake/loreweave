import random
import uuid
from collections import Counter

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from app.services.wikilinks import (
    WIKILINK_RE,
    parse_wikilinks,
    resolve_names,
    text_for_visitors,
)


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


@pytest.mark.parametrize(
    ("link", "shown"),
    [
        ("[[Aldous|a masked patron]]", "a masked patron"),
        ("[[Aldous| a|b ]]", "a|b"),
        ("[[Aldous|a\nmasked patron]]", "a\nmasked patron"),
        (r"[[Aldous|\1 \g<0>]]", r"\1 \g<0>"),
        ("[[ALDOUS|a stranger]]", "a stranger"),
        ("[[Aldous|\x85]]", "\x85"),  # no whitespace to the frontend, so no missing text
        (f"[[{'x' * 250}|a long story]]", "a long story"),
    ],
)
def test_visitors_get_the_display_text_of_other_links(link, shown) -> None:
    for drop_bare in (False, True):
        result = text_for_visitors(f"Ask {link}.", {"Mira"}, drop_bare=drop_bare)
        assert result == f"Ask {shown}."


@pytest.mark.parametrize("display", ["", "|", "| \n", f"|{chr(0xFEFF)}"])
def test_a_link_without_display_text_is_its_name_or_dropped(display) -> None:
    link = f"Ask [[ Aldous\nthe  Usurper{display}]]."
    assert text_for_visitors(link, set()) == "Ask Aldous the Usurper."
    assert text_for_visitors(link, set(), drop_bare=True) == "Ask ."


def test_visible_links_and_what_is_no_link_stay_as_typed() -> None:
    body = "[[Mira]] [[ Mira\n|her]] [[Old  Mira|]] [[]] [[ ]] [[ |x]] [[Aldous [I]]] [[unclosed"
    for drop_bare in (False, True):
        assert text_for_visitors(body, ["Mira", "Old Mira"], drop_bare=drop_bare) == body


@pytest.mark.parametrize(
    ("body", "page", "snippet"),
    [
        ("[[Aldous|a friend of [[the Queen]]]]", "a friend of the Queen", "a friend of"),
        (
            "[[Aldous|a friend of [[X|the Queen]]]]",
            "a friend of the Queen",
            "a friend of the Queen",
        ),
        ("[[Aldous|a friend of [[Mira]]]]", "a friend of [[Mira]]", "a friend of [[Mira]]"),
        ("[[Aldous|one of [[X|[[Y|[[Mira|her]] men]]]]]]", "one of [[Mira|her]] men", None),
        ("[[Mira|a friend of [[X|the Queen]]]]", "[[Mira|a friend of the Queen]]", None),
        ("[[Mira|a friend of [[Mira]]]]", "[[Mira|a friend of [[Mira]]]]", None),
        ("[[[[Aldous]]|a masked patron]]", "a masked patron", "[[|a masked patron]]"),
        ("[[[[Mira]]|a masked patron]]", "[[[[Mira]]|a masked patron]]", None),
        ("[[[X]][Aldous|a masked patron]]", "[X[Aldous|a masked patron]]", "a masked patron"),
        ("[[[X]][Mira]]", "[X[Mira]]", "[[Mira]]"),
        ("[[Aldous|[[X]] ]]", "X", ""),
        ("[[Aldous|[[X|1042]]]]. [[Y|[[X|-]] no]]", r"1042\. \- no", "1042. - no"),
    ],
)
def test_a_link_in_a_display_text_leaves_no_other_link(body, page, snippet) -> None:
    assert text_for_visitors(f"Ask {body}.", {"Mira"}) == f"Ask {page}."
    in_search = text_for_visitors(f"Ask {body}.", {"Mira"}, drop_bare=True)
    assert in_search == f"Ask {page if snippet is None else snippet}."


@pytest.mark.parametrize(
    ("body", "drop_bare"),
    [
        (
            "Ask [1] [[Mira]] of [[Aldous|a [[Mira|friend]] of [[Aldous|[[the Queen]]]]]] now.",
            False,
        ),
        ("Ask [1] [[Mira]] of [[Aldous|a [[Mira|friend]] of [[Aldous|[[the Queen]]]]]] now.", True),
        ("Ask [[[X]][Aldous|a [[Mira|friend]] of [[X]]]] now.", True),
    ],
)
def test_a_link_that_a_cut_leaves_open_is_left_out(body, drop_bare) -> None:
    whole = text_for_visitors(body, {"Mira"}, drop_bare=drop_bare)
    for end in range(len(body) + 1):
        result = text_for_visitors(body[:end], {"Mira"}, drop_bare=drop_bare, cut=True)
        assert "Aldous" not in result, body[:end]
        assert whole.startswith(result.rstrip("[]")), body[:end]
    assert result == whole
    # One that nobody closed stays as typed.
    assert text_for_visitors("Ask [[Mira", set(), drop_bare=drop_bare) == "Ask [[Mira"


@pytest.mark.parametrize(
    "start",
    [
        "He typed [[ and went on. " + "The ford was quiet. " * 20,
        "He typed [[ before [[Mira]] came. ",
        "He typed [[ before [[Mira|she]] came, and | too. ",
    ],
)
def test_brackets_that_cannot_open_a_link_at_the_cut_take_nothing_along(start) -> None:
    for end in ("", "[[Aldous", "[[Aldous|a friend of [[the Qu"):
        assert text_for_visitors(start + end, {"Mira"}, cut=True) == start


def test_all_of_an_open_link_goes_with_what_is_in_it() -> None:
    for link in ("[[Aldous|a friend of [[B", "[[Aldous|one of [[Mira]] and [[B", "[[Aldous]"):
        assert text_for_visitors(f"Ask {link}", {"Mira"}, cut=True) == "Ask "


def test_wherever_a_text_is_cut_it_names_nobody_that_it_does_not_name_whole() -> None:
    def piece(depth: int) -> str:
        if depth and rng.random() < 0.5:
            inside = "".join(piece(depth - 1) for _ in range(rng.randint(1, 3)))
            return f"[[{rng.choice(['QQQ', 'Mira'])}|{inside}]]"
        return rng.choice(plain)

    plain = ["[[", "]]", "[", "]", "|", " ", "ab ", "\n", "[[Mira]]", "[[QQQ|x]]", "z" * 201]
    rng = random.Random(8)
    cuts = 0
    while cuts < 20_000:
        body = "".join(piece(2) for _ in range(rng.randint(1, 6)))
        if "QQQ" not in body or "Q" in text_for_visitors(body, {"Mira"}):
            continue
        for end in range(len(body)):
            result = text_for_visitors(body[:end], {"Mira"}, cut=True)
            assert "Q" not in result, (body[:end], body)
        cuts += len(body)


def _links(body: str) -> Counter[str]:
    """The links as typed, without those that have no target."""
    return Counter(m[0] for m in WIKILINK_RE.finditer(body) if parse_wikilinks(m[0]))


def _assert_only_visible_links(body: str) -> None:
    visible = {"Mira", "***"}
    typed = _links(body.replace("\0", ""))  # which no stored text has
    kept = Counter(
        {link: n for link, n in typed.items() if visible.issuperset(parse_wikilinks(link))}
    )
    for drop_bare in (False, True):
        result = text_for_visitors(body, visible, drop_bare=drop_bare, cut=True)
        assert visible.issuperset(parse_wikilinks(result)), (body, result)
        result = text_for_visitors(body, visible, drop_bare=drop_bare)
        assert visible.issuperset(parse_wikilinks(result)), (body, result)
        assert kept <= _links(result), (body, result)


def test_whatever_the_text_only_visible_links_are_left() -> None:
    pieces = [
        "[",
        "]",
        "[[",
        "]]",
        "]]",
        "|",
        "Aldous",
        "Mira",
        "***",
        "1",
        ".",
        " ",
        "\n",
        "\\",
        "\0",
        "\0(",
    ]
    pieces += ["[[Mira]]", "[[Aldous|", "[[Mira|", "[[***|", "|Mira]]"]
    rng = random.Random(34)
    for _ in range(5000):
        _assert_only_visible_links("".join(rng.choices(pieces, k=rng.randint(2, 25))))


def test_links_nested_deeper_than_anyone_writes_them() -> None:
    for depth in (9, 10, 11, 12, 20_000):
        _assert_only_visible_links("[[Aldous|" * depth + "[[Mira]] and him" + "]]" * depth)


@pytest.mark.parametrize(
    ("name", "markdown"),
    [
        ("1. Legion", r"1\. Legion"),
        ("12) Bridge Street", r"12\) Bridge Street"),
        ("# 9", r"\# 9"),
        ("- Silence -", r"\- Silence -"),
        ("> All <", r"\> All <"),
        ("<redacted>", r"\<redacted>"),
        ("<!--a:b>", r"\<!--a:b>"),
        ("<?a:b>", r"\<?a:b>"),
        ("</a:b>", r"\</a:b>"),
        ("<https://example.com>", "<https://example.com>"),
        ("<mira@example.com>", "<mira@example.com>"),
        ("*Star* of 1. Legion", "*Star* of 1. Legion"),
        ("9.5 Fathoms", "9.5 Fathoms"),
        ("-40", "-40"),
        ("***", r"\*\*\*"),
        ("* * *", r"\* \* \*"),
        ("__", r"\_\_"),
        ("~~~", r"\~\~\~"),
        ("```", r"\`\`\`"),
        ("---", r"\-\-\-"),
        ("=", r"\="),
        ("**???**", "**???**"),
        (r"\*\*\*", r"\*\*\*"),
        ("???", "???"),
    ],
)
def test_a_shown_text_becomes_no_markup_that_it_was_not_in_the_link(name, markdown) -> None:
    for link in (f"[[{name}]]", f"[[X|{name}]]", f"[[X|[[Y|{name}]]]]"):
        assert text_for_visitors(f"{link} fell.", set()) == f"{markdown} fell."
    # Snippets are shown as typed, not rendered.
    assert text_for_visitors(f"[[X|{name}]] fell.", set(), drop_bare=True) == f"{name} fell."


@pytest.mark.parametrize("link", ["[[1042]]", "[[X|1042]]", "[[X|[[1042]]]]"])
def test_a_number_before_a_full_stop_starts_no_list(link) -> None:
    for mark in (".", ")"):
        assert text_for_visitors(f"{link}{mark} The fall", set()) == rf"1042\{mark} The fall"
        assert text_for_visitors(f"[[X|{link}{mark} The]] fall", set()) == rf"1042\{mark} The fall"
    for after in (" fell.", "", ", a year", "]"):
        assert text_for_visitors(f"{link}{after}", set()) == f"1042{after}"
    assert text_for_visitors("[[X|1042]]. The fall", set(), drop_bare=True) == "1042. The fall"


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


async def test_resolve_names_picks_what_saving_a_text_picks(
    client, bob, world, database_engine
) -> None:
    await _entity(client, world, "person", "Rose")
    await _entity(client, world, "person", "rose")
    await _entity(client, world, "person", "Mira")
    await _entity(client, world, "person", "Mira")
    await _entity(client, world, "person", "Two  Spaces")
    other_client, _ = bob
    other_world = (await other_client.post("/api/worlds", json={"name": "Elsewhere"})).json()
    await _entity(other_client, other_world, "person", "Bilbo")

    names = ["rose", "ROSE", "Rose", "Mira", "mira", "Two Spaces", "Bilbo", "100%", "_ira"]
    saved = {}
    for name in names:
        source = await _entity(client, world, "person", f"About {name}", body=f"[[{name}]]")
        ((target_id, _),) = await _mentions(database_engine, source["id"])
        if target_id is not None:
            saved[name] = uuid.UUID(target_id)
    assert list(saved) == ["rose", "ROSE", "Rose", "Mira", "mira"]

    async with AsyncSession(database_engine) as db:
        assert await resolve_names(db, uuid.UUID(world["id"]), names) == saved


async def test_resolve_names_compares_capitals_of_any_language(
    client, world, database_engine
) -> None:
    names = ["ΟΔΥΣΣΕΥΣ", "İstanbul", "ÉOWYN", "ЖЕНЯ"]
    ids = [(await _entity(client, world, "person", name))["id"] for name in names]
    async with AsyncSession(database_engine) as db:
        found = await resolve_names(db, uuid.UUID(world["id"]), [*names, "éowyn", "Женя"])
    assert [str(found[name]) for name in names] == ids
    assert (found["éowyn"], found["Женя"]) == (found["ÉOWYN"], found["ЖЕНЯ"])


async def test_resolve_names_can_leave_out_hidden_entities(client, world, database_engine) -> None:
    await _entity(client, world, "person", "Mira", hidden_from_public=True)
    await _entity(client, world, "person", "Mira")
    sam = await _entity(client, world, "person", "Sam")
    async with AsyncSession(database_engine) as db:
        found = await resolve_names(
            db, uuid.UUID(world["id"]), ["Mira", "Sam", "Nobody"], public_only=True
        )
    # [[Mira]] leads to the hidden one, and not to the other instead.
    assert found == {"Sam": uuid.UUID(sam["id"])}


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

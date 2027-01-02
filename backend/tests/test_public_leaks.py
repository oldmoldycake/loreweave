"""One world, one hidden entity, distinctive private markers — swept across
every public endpoint. If any marker ever appears in a public response body,
a schema or filter regressed.

Adapted from the task-6 brief against the real code:
- MEMBER_EMAIL matches ANA_USER["email"] in conftest.py verbatim.
- The bare `/graph` route requires a `root` query param with no default
  (see app/api/public.py::public_graph), so PUBLIC_PATHS carries a
  `{visible_id}` placeholder resolved after `_setup` creates the entities,
  rather than a literal `/graph`.
- Dated entities require `start_era_id` alongside `start_year`
  (app/services/dates.py::completeness_error), so `_setup` pulls the
  active calendar's CE era via the `active_eras` fixture, mirroring
  test_public_api.py's dated-entity idiom.
- `_setup` also relates the visible entity to the hidden one (not just a
  wikilink) so the graph-metadata test below can exercise degree/has_more
  filtering on a real edge — verified this doesn't change any marker-sweep
  assertion (relationships to a hidden `other` are already dropped from the
  public entity detail's `relationships` list; the edge is dropped from
  graph/overview and the graph root route for the same reason).
"""

import io
from collections.abc import Awaitable, Callable

import pytest
from httpx import Response
from PIL import Image
from sqlalchemy import text
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.worker import generate_thumbnail, process_cover_image, process_map_image
from tests.test_covers import _upload_cover
from tests.test_maps import _upload_map

DEV_NOTE = "SECRET-DEV-NOTE-93af"
HIDDEN_NAME = "Hidden-Widget-77b1"
MEMBER_EMAIL = "ana@example.com"  # ANA_USER["email"] in conftest.py


async def _relate(client, world, src_id, dst_id) -> None:
    rtypes = (await client.get(f"/api/worlds/{world['id']}/relationships/types")).json()
    rtype_id = next(t["id"] for t in rtypes if t["key"] == "ally-of")
    resp = await client.post(
        f"/api/worlds/{world['id']}/relationships",
        json={
            "relationship_type_id": rtype_id,
            "source_entity_id": src_id,
            "target_entity_id": dst_id,
        },
    )
    assert resp.status_code == 201, resp.text


async def _person_type(client, world) -> str:
    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    return next(t["id"] for t in types if t["key"] == "person")


async def _field(client, world, type_id: str, label: str, field_type: str) -> str:
    resp = await client.post(
        f"/api/worlds/{world['id']}/entities/types/{type_id}/fields",
        json={"label": label, "field_type": field_type, "config": {}},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()["id"]


async def _setup(client, world, active_eras) -> dict:
    ce = (await active_eras(world["id"]))["CE"]
    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    person = next(t["id"] for t in types if t["key"] == "person")
    vis = await client.post(
        f"/api/worlds/{world['id']}/entities",
        json={
            "entity_type_id": person,
            "name": "Visible Soul",
            "body": f"Knows [[{HIDDEN_NAME}]].",
            "dev_notes": DEV_NOTE,
            "start_era_id": ce,
            "start_year": 10,
        },
    )
    hid = await client.post(
        f"/api/worlds/{world['id']}/entities",
        json={
            "entity_type_id": person,
            "name": HIDDEN_NAME,
            "start_era_id": ce,
            "start_year": 20,
        },
    )
    assert vis.status_code == 201 and hid.status_code == 201
    vis, hid = vis.json(), hid.json()
    await _relate(client, world, vis["id"], hid["id"])
    await client.patch(
        f"/api/worlds/{world['id']}/entities/{hid['id']}",
        json={"hidden_from_public": True},
    )
    await client.patch(f"/api/worlds/{world['id']}", json={"published": True})
    return {"visible": vis, "hidden": hid}


PUBLIC_PATHS = [
    "",
    "/entities",
    "/entities/visible-soul",
    "/search?q=visible",
    "/search?q=hidden",
    "/graph/overview",
    "/graph?root={visible_id}",
    "/timeline",
]


@pytest.mark.parametrize("path", PUBLIC_PATHS)
async def test_no_private_markers_leak(client, world, anon, active_eras, path) -> None:
    setup = await _setup(client, world, active_eras)
    resolved = path.format(visible_id=setup["visible"]["id"])
    resp = await anon.get(f"/api/public/{world['slug']}{resolved}")
    assert resp.status_code == 200, (path, resp.text)
    text = resp.text
    assert DEV_NOTE not in text, path
    assert MEMBER_EMAIL not in text, path
    if path != "/entities/visible-soul":
        assert HIDDEN_NAME not in text, path
    else:
        # A link without display text leaves its name in the text, as plain text.
        detail = resp.json()
        assert detail["body"] == f"Knows {HIDDEN_NAME}."
        assert detail["links"] == []
        assert HIDDEN_NAME not in [b["name"] for b in detail["backlinks"]]
        assert HIDDEN_NAME not in [r["other"]["name"] for r in detail["relationships"]]


@pytest.mark.parametrize("path", PUBLIC_PATHS)
async def test_everything_404s_when_unpublished(client, world, anon, active_eras, path) -> None:
    setup = await _setup(client, world, active_eras)
    resolved = path.format(visible_id=setup["visible"]["id"])
    await client.patch(f"/api/worlds/{world['id']}", json={"published": False})
    resp = await anon.get(f"/api/public/{world['slug']}{resolved}")
    assert resp.status_code == 404, path


PATRON = "Aldous the Usurper"
PROSE = "The ford was quiet. "  # 20 characters
# A word to search for, and a link beside it. All of them lead to PATRON.
LINKS_TO_PATRON = {
    "lighthouse": f"[[{PATRON}|a masked patron]]",
    "windmill": "[[Aldous\nthe Usurper|a masked patron]]",
    "harbour": "[[ aldous  the USURPER |a masked patron]]",
    "quarry": f"[[Aldous{chr(0xFEFF)}the Usurper| a masked patron ]]",
}


@pytest.mark.parametrize("fate", ["hidden", "renamed", "deleted"])
async def test_a_link_with_display_text_never_names_a_hidden_entity(
    client, world, anon, fate
) -> None:
    person = await _person_type(client, world)
    url = f"/api/worlds/{world['id']}/entities"
    oath = await _field(client, world, person, "Oath", "markdown")
    patron = (
        await client.post(
            url, json={"entity_type_id": person, "name": PATRON, "hidden_from_public": True}
        )
    ).json()
    corin = await client.post(
        url,
        json={
            "entity_type_id": person,
            "name": "Ser Corin",
            "body": "\n\n".join(
                f"At the {word} he met {link}." for word, link in LINKS_TO_PATRON.items()
            ),
            "custom_fields": {oath: f"**Sworn** to {' and '.join(LINKS_TO_PATRON.values())}"},
        },
    )
    assert corin.status_code == 201, corin.text
    if fate == "renamed":
        await client.patch(f"{url}/{patron['id']}", json={"name": "The Innkeeper"})
    elif fate == "deleted":
        await client.delete(f"{url}/{patron['id']}")
    await client.patch(f"/api/worlds/{world['id']}", json={"published": True})

    page = await anon.get(f"/api/public/{world['slug']}/entities/ser-corin")
    detail = page.json()
    assert detail["body"] == "\n\n".join(
        f"At the {word} he met a masked patron." for word in LINKS_TO_PATRON
    )
    assert detail["custom_fields"] == [
        {
            "label": "Oath",
            "field_type": "markdown",
            "value": "**Sworn** to " + " and ".join(["a masked patron"] * len(LINKS_TO_PATRON)),
        }
    ]
    assert detail["links"] == []
    for q in (*LINKS_TO_PATRON, "corin", "usurper"):
        found = await anon.get(f"/api/public/{world['slug']}/search?q={q}")
        assert found.status_code == 200
        assert "usurper" not in found.text.lower(), q
        if q in LINKS_TO_PATRON:
            assert f"«{q}» he met a masked patron." in found.json()[0]["snippet"]


@pytest.mark.parametrize("queen", ["visible", "hidden", "missing"])
async def test_a_link_in_the_display_text_changes_nothing_about_that(
    client, world, anon, queen
) -> None:
    person = await _person_type(client, world)
    url = f"/api/worlds/{world['id']}/entities"
    oath = await _field(client, world, person, "Oath", "markdown")
    others = {PATRON: True, "Sam": False}
    if queen != "missing":
        others["the Queen"] = queen == "hidden"
    for name, hidden in others.items():
        await client.post(
            url, json={"entity_type_id": person, "name": name, "hidden_from_public": hidden}
        )
    text = f"[[Sam]] keeps the lighthouse for [[{PATRON}|a friend of [[the Queen]]]]."
    made = await client.post(
        url,
        json={
            "entity_type_id": person,
            "name": "Ser Corin",
            "body": text,
            "custom_fields": {oath: text},
        },
    )
    assert made.status_code == 201, made.text
    await client.patch(f"/api/worlds/{world['id']}", json={"published": True})

    page = await anon.get(f"/api/public/{world['slug']}/entities/ser-corin")
    found = await anon.get(f"/api/public/{world['slug']}/search?q=lighthouse")
    assert "usurper" not in (page.text + found.text).lower()
    detail = page.json()
    shown = "[[the Queen]]" if queen == "visible" else "the Queen"
    assert detail["body"] == f"[[Sam]] keeps the lighthouse for a friend of {shown}."
    assert detail["custom_fields"][0]["value"] == detail["body"]
    assert [link["name"] for link in detail["links"]] == (
        ["Sam", "the Queen"] if queen == "visible" else ["Sam"]
    )
    snippet = found.json()[0]["snippet"]
    in_snippet = "a friend of [[the Queen]]." if queen == "visible" else "a friend of."
    assert snippet.endswith(f" keeps the «lighthouse» for {in_snippet}")


async def _publish_patron_and_sam(client, world) -> Callable[..., Awaitable[None]]:
    """He is hidden, Sam isn't. Returns a function that makes an entity from its
    name, its body and up to two markdown fields."""
    person = await _person_type(client, world)
    url = f"/api/worlds/{world['id']}/entities"
    oath = await _field(client, world, person, "Oath", "markdown")
    fate = await _field(client, world, person, "Fate", "markdown")

    async def make(name: str, body: str = "", *fields: str, **extra) -> None:
        custom_fields = dict(zip((oath, fate), fields, strict=False))
        made = await client.post(
            url,
            json={
                "entity_type_id": person,
                "name": name,
                "body": body,
                "custom_fields": custom_fields,
                **extra,
            },
        )
        assert made.status_code == 201, made.text

    await make(PATRON, hidden_from_public=True)
    await make("Sam")
    await client.patch(f"/api/worlds/{world['id']}", json={"published": True})
    return make


async def _texts(anon, world, slug: str) -> tuple[list[str], Response]:
    """Body and markdown fields of a public page, and the whole answer."""
    answer = await anon.get(f"/api/public/{world['slug']}/entities/{slug}")
    detail = answer.json()
    return [detail["body"], *(field["value"] for field in detail["custom_fields"])], answer


async def test_a_public_page_shows_5_000_links_whole(client, world, anon) -> None:
    make = await _publish_patron_and_sam(client, world)
    texts = ["[[Sam]] " * 3_000, "[[Sam]] " * 1_999, f"[[{PATRON}|He]] fell. [no link]"]
    await make("Ser Corin", *texts)
    assert (await _texts(anon, world, "ser-corin"))[0] == [*texts[:2], "He fell. [no link]"]


LINKS = [
    "[[Sam]]",
    f"[[{PATRON}]]",
    f"[[{PATRON}|a masked patron]]",
    f"[[Aldous|[[{PATRON}|a masked patron]]]]",
]


@pytest.mark.parametrize("link", LINKS)
async def test_a_public_page_shows_its_texts_up_to_the_5_000th_link(
    client, world, anon, link
) -> None:
    make = await _publish_patron_and_sam(client, world)
    await make("Bree")
    rest = f"and {link} met [[Bree]]."
    links = "[[Sam]] " * 5_000
    await make("In Body", links + rest, f"He swore. {link}", f"No link. {link}")
    await make("In Field", links[:24_000], links[24_000:] + rest, f"No link. {link}")
    for slug, texts in (
        ("in-body", [f"{links}and \n\n…", "He swore. \n\n…", "No link. \n\n…"]),
        ("in-field", [links[:24_000], f"{links[24_000:]}and \n\n…", "No link. \n\n…"]),
    ):
        shown, answer = await _texts(anon, world, slug)
        assert shown == texts
        assert [link["name"] for link in answer.json()["links"]] == ["Sam"]
        for hidden in ("usurper", "aldous", "patron", "bree"):
            assert hidden not in answer.text.lower()


async def test_a_public_page_shows_1_000_000_characters_whole(client, world, anon) -> None:
    make = await _publish_patron_and_sam(client, world)
    texts = [PROSE * 30_000, PROSE * 19_995, f"[[{PATRON}|He]] met [[Sam]].".ljust(100, "!")]
    assert sum(map(len, texts)) == 1_000_000
    await make("Ser Corin", *texts)
    last = texts[2].replace(f"[[{PATRON}|He]]", "He")
    assert (await _texts(anon, world, "ser-corin"))[0] == [*texts[:2], last]

    await make("Ser Bors", f"{texts[0]}!", *texts[1:])
    shown = (await _texts(anon, world, "ser-bors"))[0]
    assert shown == [f"{texts[0]}!", texts[1], f"{last[:-1]}\n\n…"]


@pytest.mark.parametrize("link", LINKS)
async def test_a_public_page_shows_its_texts_up_to_the_1_000_000th_character(
    client, world, anon, link
) -> None:
    make = await _publish_patron_and_sam(client, world)
    await make("Bree")
    rest = f"{link} met [[Bree]]."
    await make("In Body", PROSE * 50_000 + rest, f"He swore. {link}", link)
    await make("In Field", PROSE * 30_000, PROSE * 20_000 + rest, link)
    # The link begins before the 1,000,000th character and ends after it.
    await make("In Link", PROSE * 30_000, (PROSE * 20_000)[: 3 - len(link)] + rest, link)
    for slug, texts in (
        ("in-body", [PROSE * 50_000 + "\n\n…", "\n\n…", "\n\n…"]),
        ("in-field", [PROSE * 30_000, PROSE * 20_000 + "\n\n…", "\n\n…"]),
        ("in-link", [PROSE * 30_000, (PROSE * 20_000)[: 3 - len(link)] + "\n\n…", "\n\n…"]),
    ):
        shown, answer = await _texts(anon, world, slug)
        assert shown == texts
        assert answer.json()["links"] == []
        for hidden in ("usurper", "aldous", "patron", "bree", "[["):
            assert hidden not in answer.text.lower()


async def test_a_link_open_at_the_5_000th_is_not_shown(client, world, anon) -> None:
    make = await _publish_patron_and_sam(client, world)
    await make("Ser Corin", "[[Sam]] " * 4_999 + f"He met [[{PATRON}|a friend of [[the Queen]]]].")
    (body, *_), answer = await _texts(anon, world, "ser-corin")
    assert body == "[[Sam]] " * 4_999 + "He met \n\n…"
    assert "usurper" not in answer.text.lower()


async def test_the_links_of_a_public_page_are_those_in_its_texts(client, world, anon) -> None:
    make = await _publish_patron_and_sam(client, world)
    await make("Bree")
    oath = f"He met [[{PATRON}|one of [[Bree]]"
    await make("Whole", "[[Sam]] " * 4_997, f"{oath} and [[sam]]]].")
    await make("At The Cut", "[[Sam]] " * 4_998, f"{oath} and [[the Queen]]]].")
    for slug, shown, names in (
        ("whole", "He met one of [[Bree]] and [[sam]].", ["Sam", "Bree", "sam"]),
        ("at-the-cut", "He met \n\n…", ["Sam"]),
    ):
        (_, text), answer = await _texts(anon, world, slug)
        assert text == shown
        assert [link["name"] for link in answer.json()["links"]] == names


async def test_a_public_search_reads_its_results_up_to_the_5_000th_link(
    client, world, anon
) -> None:
    make = await _publish_patron_and_sam(client, world)
    keeper = f"Kept by [[{PATRON}|a stranger]] and [[Sam]] in turn"
    for n in range(4):
        await make(f"Lighthouse {n}", keeper + " [[Sam]]" * (2_496 if n < 2 else 0))
    found = await anon.get(f"/api/public/{world['slug']}/search?q=lighthouse")
    assert "usurper" not in found.text.lower()
    snippets = [row["snippet"] for row in found.json()]
    for n in (0, 1):
        assert snippets[n].startswith(f"«Lighthouse» {n}  Kept by a stranger and [[Sam]]")
    # 2 * 2,498 links are in those, so there are four left.
    assert snippets[2:] == [
        "«Lighthouse» 2  Kept by a stranger and [[Sam]] in turn",
        "«Lighthouse» 3  Kept by a stranger and [[Sam]] in turn",
    ]
    await make("Lighthouse 4", keeper)
    found = await anon.get(f"/api/public/{world['slug']}/search?q=lighthouse")
    assert found.json()[4]["snippet"].rstrip() == "«Lighthouse» 4  Kept by"


async def test_a_public_search_reads_1_000_000_characters_of_one_result(
    client, world, anon
) -> None:
    make = await _publish_patron_and_sam(client, world)
    await make("Ser Corin", f"{PROSE * 49_900}He kept the [[{PATRON}|old]] lighthouse.")
    await make("Ser Bors", f"{PROSE * 50_000}He kept the abbey.")
    # This link begins before the 1,000,000th character and ends after it.
    await make("Ser Gale", f"{PROSE * 49_998}The mill [[{PATRON}|burnt]] down.")
    snippets = {}
    for word in ("lighthouse", "abbey", "mill"):
        found = await anon.get(f"/api/public/{world['slug']}/search?q={word}")
        assert "usurper" not in found.text.lower()
        (row,) = found.json()
        snippets[word] = row["snippet"].rstrip(". ")
    assert snippets["lighthouse"].endswith(" The ford was quiet. He kept the old «lighthouse»")
    assert snippets["abbey"].startswith("Ser Bors  The ford was quiet.")
    assert snippets["mill"].endswith(" The ford was quiet. The «mill»")


async def test_the_results_of_a_public_search_share_1_000_000_characters(
    client, world, anon
) -> None:
    make = await _publish_patron_and_sam(client, world)
    for n in range(20):
        beacon = f"A beacon for [[{PATRON}|lost]] ships. "
        await make(f"Keeper {n}", f"{PROSE * 2_400}{beacon}{PROSE * 200}He left the abbey.")
    for word, excerpt in (
        ("beacon", "«beacon» for lost ships. The ford was quiet."),  # in the first 50,000
        ("abbey", "  The ford was quiet. The ford was quiet"),
    ):
        found = await anon.get(f"/api/public/{world['slug']}/search?q={word}")
        assert "usurper" not in found.text.lower()
        snippets = [row["snippet"] for row in found.json()]
        assert len(snippets) == 20
        for snippet in snippets:
            assert excerpt in snippet
            assert snippet.startswith("Keeper ") == (word == "abbey")


@pytest.mark.parametrize("hidden_first", [True, False])
async def test_a_shared_name_is_a_link_when_it_leads_to_the_visible_entity(
    client, world, anon, hidden_first
) -> None:
    person = await _person_type(client, world)
    url = f"/api/worlds/{world['id']}/entities"
    for hidden in (hidden_first, not hidden_first):  # the first gets the lowest slug
        made = await client.post(
            url, json={"entity_type_id": person, "name": "Mira", "hidden_from_public": hidden}
        )
        assert made.status_code == 201, made.text
    await client.post(
        url,
        json={
            "entity_type_id": person,
            "name": "Ser Corin",
            "body": "Knows [[Mira]], and [[mira|her]] brother.",
        },
    )
    await client.patch(f"/api/worlds/{world['id']}", json={"published": True})

    detail = (await anon.get(f"/api/public/{world['slug']}/entities/ser-corin")).json()
    (hit,) = (await anon.get(f"/api/public/{world['slug']}/search?q=brother")).json()
    if hidden_first:
        assert detail["body"] == "Knows Mira, and her brother."
        assert detail["links"] == []
        assert "Mira" not in hit["snippet"]
    else:
        assert detail["body"] == "Knows [[Mira]], and [[mira|her]] brother."
        assert detail["links"] == [
            {"name": "Mira", "slug": "mira"},
            {"name": "mira", "slug": "mira"},
        ]
        assert "Knows [[Mira]], and [[mira|her]] «brother»" in hit["snippet"]


async def test_overview_degree_and_has_more_ignore_hidden_ties(
    client, world, anon, active_eras
) -> None:
    """Pins Task 3's fix at the public HTTP layer: a visible node's
    `/graph/overview` degree must count only ties to OTHER VISIBLE entities
    — not the tie to the hidden entity that never appears as a node — and
    `has_more` must stay false when the only unexpanded tie leads to a
    hidden entity. A dangling "there's more" affordance pointing at nothing
    would itself leak that hidden content exists."""
    setup = await _setup(client, world, active_eras)
    visible = setup["visible"]

    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    person = next(t["id"] for t in types if t["key"] == "person")
    friend = await client.post(
        f"/api/worlds/{world['id']}/entities",
        json={"entity_type_id": person, "name": "Visible Friend"},
    )
    assert friend.status_code == 201, friend.text
    friend = friend.json()
    await _relate(client, world, visible["id"], friend["id"])

    g = (await anon.get(f"/api/public/{world['slug']}/graph/overview")).json()
    names = {n["name"] for n in g["nodes"]}
    assert names == {"Visible Soul", "Visible Friend"}
    node = next(n for n in g["nodes"] if n["id"] == visible["id"])
    assert node["degree"] == 1  # the visible-hidden tie from _setup must not count
    assert node["has_more"] is False  # nor announce that a hidden tie exists
    assert len(g["edges"]) == 1


async def test_overview_ranking_ignores_hidden_ties(client, world, anon) -> None:
    """Pins Finding 1: `/graph/overview`'s top-N SELECTION/ORDER must be
    driven by the same both-endpoints-visible degree as the DISPLAYED
    degree (already fixed for `_node_payloads` above) — not a raw
    relationship count that includes ties to hidden entities. A(visible)
    has only hidden ties (real public degree 0) while B/C(visible) each
    have one real visible tie to each other (public degree 1); A must not
    outrank B or C for a slot in a small-limit overview."""
    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    person = next(t["id"] for t in types if t["key"] == "person")

    async def _entity(name: str) -> str:
        resp = await client.post(
            f"/api/worlds/{world['id']}/entities",
            json={"entity_type_id": person, "name": name},
        )
        assert resp.status_code == 201, resp.text
        return resp.json()["id"]

    a = await _entity("A Hoarder")
    b = await _entity("B Friend")
    c = await _entity("C Friend")
    await _entity("D Loner")
    h1 = await _entity("Hidden One")
    h2 = await _entity("Hidden Two")

    await _relate(client, world, a, h1)
    await _relate(client, world, a, h2)
    await _relate(client, world, b, c)
    for hidden_id in (h1, h2):
        await client.patch(
            f"/api/worlds/{world['id']}/entities/{hidden_id}",
            json={"hidden_from_public": True},
        )
    await client.patch(f"/api/worlds/{world['id']}", json={"published": True})

    g = (await anon.get(f"/api/public/{world['slug']}/graph/overview?limit=2")).json()
    ids = {n["id"] for n in g["nodes"]}
    assert ids == {b, c}, ids
    assert a not in ids  # A's only ties are hidden; must not outrank B/C for a slot


async def test_an_entity_can_start_hidden(client, world) -> None:
    await client.patch(f"/api/worlds/{world['id']}", json={"published": True})
    types = (await client.get(f"/api/worlds/{world['id']}/entities/types")).json()
    made = await client.post(
        f"/api/worlds/{world['id']}/entities",
        json={"entity_type_id": types[0]["id"], "name": "Secret", "hidden_from_public": True},
    )
    assert made.json()["hidden_from_public"] is True
    public = await client.get(f"/api/public/{world['slug']}/entities")
    assert public.status_code == 200
    assert "Secret" not in public.text


async def test_public_overview_has_no_text_links(client, world, anon, active_eras) -> None:
    """Visitors don't get `mentions` yet; _setup's visible entity links to
    the hidden one in its text."""
    await _setup(client, world, active_eras)
    resp = await anon.get(f"/api/public/{world['slug']}/graph/overview")
    assert resp.status_code == 200
    assert "mentions" not in resp.json()


HIDDEN_TYPE_NAME = "Hidden-Type-4c9e"


async def test_hidden_only_type_absent_from_public_world(client, world, anon, active_eras) -> None:
    """A type carried solely by a hidden entity must not appear in the
    public world payload's `types` list — same leak class as tags."""
    await _setup(client, world, active_eras)
    # EntityTypeCreate has no `key` field (server derives it from `name` via
    # svc.unique_entity_type_key) — payload adapted from the brief's guess
    # to match app/schemas/entity_type.py.
    created = await client.post(
        f"/api/worlds/{world['id']}/entities/types",
        json={"name": HIDDEN_TYPE_NAME, "icon": "eye-off", "color": "#334455"},
    )
    assert created.status_code == 201, created.text
    lurker = await client.post(
        f"/api/worlds/{world['id']}/entities",
        json={"entity_type_id": created.json()["id"], "name": "Lurker"},
    )
    assert lurker.status_code == 201, lurker.text
    await client.patch(
        f"/api/worlds/{world['id']}/entities/{lurker.json()['id']}",
        json={"hidden_from_public": True},
    )
    body = (await anon.get(f"/api/public/{world['slug']}")).json()
    names = {t["name"] for t in body["types"]}
    assert HIDDEN_TYPE_NAME not in names
    assert "Person" in names or any(t["key"] == "person" for t in body["types"])


PIN_X = 0.417  # distinctive JSON literal; must not survive into the public payload


async def test_hidden_entity_pin_leaks_nothing_via_maps(client, world, anon, active_eras) -> None:
    """Same marker-leak sweep as test_no_private_markers_leak, extended to
    the maps sub-surface Task 5 adds: a hidden entity's pin must vanish its
    name, its slug, AND its coordinate — a bare x/y surviving with no name
    attached would still let a scraper diff snapshots and infer where the
    secret sits."""
    setup = await _setup(client, world, active_eras)
    hidden = setup["hidden"]
    map_resp = await _upload_map(client, world)
    assert map_resp.status_code == 201, map_resp.text
    map_ = map_resp.json()
    pin = await client.post(
        f"/api/worlds/{world['id']}/maps/{map_['id']}/features",
        json={"kind": "pin", "geometry": {"x": PIN_X, "y": 0.5}, "entity_id": hidden["id"]},
    )
    assert pin.status_code == 201, pin.text
    resp = await anon.get(f"/api/public/{world['slug']}/maps/{map_['id']}/features")
    assert resp.status_code == 200
    text = resp.text
    assert HIDDEN_NAME not in text
    assert hidden["slug"] not in text
    assert str(PIN_X) not in text


async def test_cover_additive_field_leaks_no_keys(
    client, world, anon, active_eras, database_engine
):
    """PublicWorldOut's additive cover fields are a STATUS and a version only —
    the storage keys (and the {rev} they carry) must never reach the public
    payload. Runs the full _setup marker sweep with a cover present, then
    confirms the key layout and private markers stay out of the world root."""
    await _setup(client, world, active_eras)  # publishes + private markers
    await _upload_cover(client, world)
    async with database_engine.connect() as conn:
        object_key = (
            await conn.execute(
                text("SELECT cover_object_key FROM worlds WHERE id = :i"), {"i": world["id"]}
            )
        ).scalar_one()
    resp = await anon.get(f"/api/public/{world['slug']}")
    assert resp.status_code == 200
    body = resp.json()
    assert body["cover_status"] == "pending"
    assert "cover_object_key" not in body and "cover_thumb_key" not in body
    assert object_key not in resp.text
    assert object_key.split("/")[-2] not in resp.text  # the {rev}, in the version either
    assert DEV_NOTE not in resp.text and MEMBER_EMAIL not in resp.text


async def test_unpublishing_closes_map_routes(client, world, anon) -> None:
    """publish -> features reachable -> unpublish -> same URL 404s. Mirrors
    test_everything_404s_when_unpublished for the maps sub-surface, which
    PUBLIC_PATHS predates and doesn't cover."""
    map_ = (await _upload_map(client, world)).json()
    assert (
        await client.patch(f"/api/worlds/{world['id']}", json={"published": True})
    ).status_code == 200
    url = f"/api/public/{world['slug']}/maps/{map_['id']}/features"
    assert (await anon.get(url)).status_code == 200
    assert (
        await client.patch(f"/api/worlds/{world['id']}", json={"published": False})
    ).status_code == 200
    assert (await anon.get(url)).status_code == 404


REGION_X = 0.4173  # distinctive JSON literal; must not survive into the public payload


async def test_hidden_entity_region_leaks_neither_name_nor_geometry(
    client, world, anon, active_eras
):
    """A hidden nation's territory must take its GEOMETRY with it. A bare ring
    surviving with no name attached still tells a scraper where the secret sits
    — and unlike a pin, a border outlines it."""
    setup = await _setup(client, world, active_eras)
    map_ = (await _upload_map(client, world)).json()
    resp = await client.post(
        f"/api/worlds/{world['id']}/maps/{map_['id']}/features",
        json={
            "kind": "region",
            "geometry": {"rings": [[[REGION_X, 0.1], [0.9, 0.1], [0.9, 0.9]]]},
            "entity_id": setup["hidden"]["id"],
        },
    )
    assert resp.status_code == 201, resp.text
    public = await anon.get(f"/api/public/{world['slug']}/maps/{map_['id']}/features")
    assert public.status_code == 200
    assert public.json() == []
    assert HIDDEN_NAME not in public.text
    assert setup["hidden"]["slug"] not in public.text
    assert str(REGION_X) not in public.text


async def test_hidden_group_and_hidden_flag_both_remove_features(client, world, anon, active_eras):
    await _setup(client, world, active_eras)
    map_ = (await _upload_map(client, world)).json()
    secret_group = (
        await client.post(
            f"/api/worlds/{world['id']}/map-groups",
            json={"name": "GM only", "hidden_from_public": True},
        )
    ).json()
    url = f"/api/worlds/{world['id']}/maps/{map_['id']}/features"
    assert (
        await client.post(
            url,
            json={
                "kind": "label",
                "geometry": {"x": 0.5, "y": 0.5},
                "label": "Grouped secret",
                "group_id": secret_group["id"],
            },
        )
    ).status_code == 201
    assert (
        await client.post(
            url,
            json={
                "kind": "label",
                "geometry": {"x": 0.6, "y": 0.6},
                "label": "Flagged secret",
                "hidden_from_public": True,
            },
        )
    ).status_code == 201
    assert (
        await client.post(
            url,
            json={"kind": "label", "geometry": {"x": 0.7, "y": 0.7}, "label": "Public landmark"},
        )
    ).status_code == 201

    resp = await anon.get(f"/api/public/{world['slug']}/maps/{map_['id']}/features")
    assert [f["label"] for f in resp.json()] == ["Public landmark"]
    assert "Grouped secret" not in resp.text and "Flagged secret" not in resp.text
    # the group itself never appears in the legend either
    assert "GM only" not in (await anon.get(f"/api/public/{world['slug']}/map-groups")).text


async def test_public_feature_payload_carries_no_private_markers(client, world, anon, active_eras):
    """dev_notes, the member's email and the uploader id must not ride along on
    the feature or group payloads — the schemas are allowlists, and this is the
    assertion that keeps them honest."""
    setup = await _setup(client, world, active_eras)
    map_ = (await _upload_map(client, world)).json()
    group = (
        await client.post(f"/api/worlds/{world['id']}/map-groups", json={"name": "Political"})
    ).json()
    assert (
        await client.post(
            f"/api/worlds/{world['id']}/maps/{map_['id']}/features",
            json={
                "kind": "pin",
                "geometry": {"x": 0.3, "y": 0.3},
                "entity_id": setup["visible"]["id"],
                "group_id": group["id"],
            },
        )
    ).status_code == 201
    for path in (f"/maps/{map_['id']}/features", "/map-groups"):
        resp = await anon.get(f"/api/public/{world['slug']}{path}")
        assert resp.status_code == 200, path
        assert DEV_NOTE not in resp.text, path
        assert MEMBER_EMAIL not in resp.text, path
        assert "uploader" not in resp.text, path
        assert "hidden_from_public" not in resp.text, path


async def test_deleting_a_hidden_group_does_not_publish_its_features(
    client, world, anon, active_eras
):
    """ON DELETE SET NULL turns 'grouped, therefore hidden' into 'ungrouped,
    therefore visible'. Deleting the group must carry the hiding down onto the
    features instead of dropping it on the floor."""
    await _setup(client, world, active_eras)
    map_ = (await _upload_map(client, world)).json()
    group = (
        await client.post(
            f"/api/worlds/{world['id']}/map-groups",
            json={"name": "GM only", "hidden_from_public": True},
        )
    ).json()
    url = f"/api/worlds/{world['id']}/maps/{map_['id']}/features"
    assert (
        await client.post(
            url,
            json={
                "kind": "region",
                "geometry": {"rings": [[[0.11, 0.11], [0.9, 0.1], [0.9, 0.9]]]},
                "label": "Cult stronghold",
                "group_id": group["id"],
            },
        )
    ).status_code == 201

    public_url = f"/api/public/{world['slug']}/maps/{map_['id']}/features"
    assert (await anon.get(public_url)).json() == []

    assert (
        await client.delete(f"/api/worlds/{world['id']}/map-groups/{group['id']}")
    ).status_code == 204

    after = await anon.get(public_url)
    assert after.json() == []
    assert "Cult stronghold" not in after.text
    assert "0.11" not in after.text  # geometry leaks even without the label
    # and the map's advertised feature count must not jump either
    listed = (await anon.get(f"/api/public/{world['slug']}/maps")).json()
    assert [m["feature_count"] for m in listed] == [0]

    # The feature survives, ungrouped but now individually hidden.
    private = (await client.get(f"/api/worlds/{world['id']}/maps/{map_['id']}/features")).json()
    assert len(private) == 1
    assert private[0]["group_id"] is None
    assert private[0]["hidden_from_public"] is True


async def test_unpublishing_closes_the_group_route(client, world, anon):
    await client.post(f"/api/worlds/{world['id']}/map-groups", json={"name": "Political"})
    assert (
        await client.patch(f"/api/worlds/{world['id']}", json={"published": True})
    ).status_code == 200
    url = f"/api/public/{world['slug']}/map-groups"
    assert (await anon.get(url)).status_code == 200
    assert (
        await client.patch(f"/api/worlds/{world['id']}", json={"published": False})
    ).status_code == 200
    assert (await anon.get(url)).status_code == 404


async def test_public_legend_omits_groups_with_no_visible_features(
    client, world, anon, active_eras
):
    """A group name is a secret in its own right. 'Cult of the Drowned God' must
    not appear in the legend just because the group row itself is unflagged."""
    await _setup(client, world, active_eras)
    map_ = (await _upload_map(client, world)).json()
    groups_url = f"/api/worlds/{world['id']}/map-groups"
    empty = (await client.post(groups_url, json={"name": "Cult of the Drowned God"})).json()
    all_hidden = (await client.post(groups_url, json={"name": "Assassin routes"})).json()
    used = (await client.post(groups_url, json={"name": "Political"})).json()

    url = f"/api/worlds/{world['id']}/maps/{map_['id']}/features"
    assert (
        await client.post(
            url,
            json={
                "kind": "label",
                "geometry": {"x": 0.4, "y": 0.4},
                "label": "Safehouse",
                "group_id": all_hidden["id"],
                "hidden_from_public": True,
            },
        )
    ).status_code == 201
    assert (
        await client.post(
            url,
            json={
                "kind": "label",
                "geometry": {"x": 0.5, "y": 0.5},
                "label": "Kingdom",
                "group_id": used["id"],
            },
        )
    ).status_code == 201

    resp = await anon.get(f"/api/public/{world['slug']}/map-groups")
    assert resp.status_code == 200
    assert [g["name"] for g in resp.json()] == ["Political"]
    assert "Cult of the Drowned God" not in resp.text
    assert "Assassin routes" not in resp.text
    assert empty["id"] not in resp.text


FILE_NAME = "SECRET-FILE-NAME-5c20 (spoiler)"


def _png(mode: str, size: tuple[int, int] = (64, 48)) -> bytes:
    buf = io.BytesIO()
    Image.new(mode, size).save(buf, format="PNG")
    return buf.getvalue()


async def _upload_picture(client, world, entity: dict, data: bytes) -> str:
    resp = await client.post(
        f"/api/worlds/{world['id']}/entities/{entity['id']}/media",
        files={"file": (f"{FILE_NAME}.png", data, "image/png")},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()["id"]


async def test_public_images_are_named_after_what_they_show(
    client, world, anon, active_eras, database_engine
) -> None:
    visible = (await _setup(client, world, active_eras))["visible"]
    ctx = {"sessionmaker": async_sessionmaker(database_engine, expire_on_commit=False)}
    opaque = await _upload_picture(client, world, visible, _png("RGB"))
    see_through = await _upload_picture(client, world, visible, _png("RGBA"))
    for picture in (opaque, see_through):
        await generate_thumbnail(ctx, picture)
    maps = []
    for size in ((64, 48), (4200, 8)):  # the second is too wide to send as it is
        resp = await _upload_map(client, world, data=_png("RGB", size), filename=f"{FILE_NAME}.png")
        maps.append(resp.json()["id"])
        await process_map_image(ctx, maps[-1])
    small, large = maps
    await _upload_cover(client, world, filename=f"{FILE_NAME}.png")
    await process_cover_image(ctx, world["id"])

    expected = {
        f"/media/{opaque}/file": ("visible-soul.png", "image/png"),
        f"/media/{opaque}/thumb": ("visible-soul.jpg", "image/jpeg"),
        f"/media/{see_through}/file": ("visible-soul.png", "image/png"),
        f"/media/{see_through}/thumb": ("visible-soul.webp", "image/webp"),
        f"/maps/{small}/render": ("map.png", "image/png"),
        f"/maps/{large}/render": ("map.webp", "image/webp"),
        f"/maps/{small}/thumb": ("map.jpg", "image/jpeg"),
        "/cover": ("cover.png", "image/png"),
        "/cover/thumb": ("cover-thumb.jpg", "image/jpeg"),
    }
    for path, (name, content_type) in expected.items():
        url = f"/api/public/{world['slug']}{path}"
        resp = await anon.get(url)
        assert resp.status_code == 200, path
        assert resp.headers["content-type"] == content_type, path
        again = await anon.get(url, headers={"If-None-Match": resp.headers["etag"]})
        assert again.status_code == 304, path
        for headers in (resp.headers, again.headers):
            assert headers["content-disposition"] == (
                f"inline; filename=\"{name}\"; filename*=UTF-8''{name}"
            ), path
            assert "SECRET" not in str(headers), path


async def test_members_get_the_name_of_the_uploaded_file(client, world) -> None:
    person = await _person_type(client, world)
    entity = await client.post(
        f"/api/worlds/{world['id']}/entities", json={"entity_type_id": person, "name": "Sam"}
    )
    picture = await _upload_picture(client, world, entity.json(), _png("RGB"))
    map_ = (await _upload_map(client, world, filename=f"{FILE_NAME}.png")).json()
    for path in (f"media/{picture}/file", f"maps/{map_['id']}/file"):
        resp = await client.get(f"/api/worlds/{world['id']}/{path}")
        assert f'filename="{FILE_NAME}.png"' in resp.headers["content-disposition"], path


async def test_a_public_image_of_a_long_named_entity_keeps_its_extension(
    client, world, anon
) -> None:
    person = await _person_type(client, world)
    entity = await client.post(
        f"/api/worlds/{world['id']}/entities",
        json={"entity_type_id": person, "name": "long " * 40},
    )
    assert entity.status_code == 201, entity.text
    entity = entity.json()
    assert len(entity["slug"]) == 199  # sanity: longer than a name in a header gets
    await client.patch(f"/api/worlds/{world['id']}", json={"published": True})
    picture = await _upload_picture(client, world, entity, _png("RGB"))

    resp = await anon.get(f"/api/public/{world['slug']}/media/{picture}/file")

    name = resp.headers["content-disposition"].split('"')[1]
    assert name == f"{entity['slug'][:146]}.png"

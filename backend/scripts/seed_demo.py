"""Seed a richly connected demo world through the public API.

Usage (defaults target the docker-compose stack):

    uv run python -m scripts.seed_demo
    uv run python -m scripts.seed_demo --email you@example.com --password '...'

Logs in (or registers) the given account, then builds "The Sundered Reaches":
entities of every built-in type, tags, dev notes, custom relationship types,
and a web of dated/weighted relationships — enough to exercise the entity
browser, search, and the graph view. Going through the API (not SQL) means
slugs, canonical symmetric ordering, tag normalization, and search vectors
are produced by the real code paths.
"""

import argparse
import sys

import httpx

DEFAULT_EMAIL = "demo@example.com"
DEFAULT_PASSWORD = "a very good passphrase"
WORLD_NAME = "The Sundered Reaches"
WORLD_DESCRIPTION = (
    "A fractured coastal realm rebuilding itself five centuries after the "
    "Sundering tore the Vale in two."
)

# (handle, type key, name, summary, body, dev_notes, [tags])
ENTITIES = [
    (
        "maravel",
        "person",
        "Queen Maravel Vael",
        "Reigning queen of the Reaches, last of the emberweavers of the old line.",
        "Crowned at nineteen after the Siege of Port Amber, **Maravel** has spent two "
        "decades stitching the Reaches back together.\n\n- Keeps the Cinder Crown locked "
        "in the Hollow Library\n- Studied under Archmage Odwin\n- Widowed since 538 AE",
        "",
        ["royalty", "magic-user"],
    ),
    (
        "theron",
        "person",
        "King Theron Vael",
        "Maravel's late consort, lost at sea in 538 AE.",
        "Theron came from the Tidefolk and never fully trusted stone walls. His death "
        "aboard the *Gullwing* remains officially an accident.",
        "Decide in act 2 whether the Salt Compact sank the Gullwing.",
        ["royalty", "dead"],
    ),
    (
        "aldric",
        "person",
        "Prince Aldric Vael",
        "Heir to the Reaches, more scholar than soldier.",
        "Aldric spends his days in the Hollow Library annotating pre-Sundering charts. "
        "The court whispers that he has never once held a sword correctly.",
        "",
        ["royalty", "incomplete"],
    ),
    (
        "senna",
        "person",
        "Lady Senna Marrow",
        "Odwin's brightest student and the youngest member of the Ember Veil.",
        "Senna can hold an ember-thread longer than any weaver of her generation. She "
        "asks too many questions about the Sundering.",
        "Still figuring out: is Senna the secret Salt Compact contact, or a red herring?",
        ["magic-user", "incomplete"],
    ),
    (
        "odwin",
        "person",
        "Archmage Odwin",
        "Master of the Ember Veil and keeper of the Hollow Library.",
        "Odwin survived the Siege of Port Amber by collapsing the harbor gate — a "
        "weaving that cost him his left hand and, some say, more.",
        "",
        ["magic-user", "ancient"],
    ),
    (
        "isolde",
        "person",
        "Captain Isolde Rook",
        "Commander of the Wardens of the Vale.",
        "Rook patrols the Ashen Vale's edge with two hundred spears and no patience for "
        "court politics.",
        "",
        [],
    ),
    (
        "thessaly",
        "person",
        "Thessaly the Quiet",
        "A Duskmere fishmonger who is not a fishmonger.",
        "Thessaly has sold trout in Duskmere Village for nine years. The Salt Compact "
        "pays her in pearls to count the Wardens' spears.",
        "Reveal her to the reader in ch. 7, to the court never.",
        ["villain"],
    ),
    (
        "bram",
        "person",
        "Bram Duskmere",
        "Village smith; brother to Nan.",
        "Bram forges plowshares and, quietly, spearheads for the Wardens.",
        "",
        [],
    ),
    (
        "nan",
        "person",
        "Old Weaver Nan",
        "Duskmere's weaver and rememberer; sister to Bram.",
        "Nan's tapestries record every family in the village back eleven generations. "
        "The Loomblade hangs above her door and she will not say why.",
        "",
        ["ancient"],
    ),
    (
        "citadel",
        "place",
        "Vael Citadel",
        "Seat of the crown, carved into the cliff above Port Amber.",
        "Half fortress, half reliquary. The deep vaults predate the Sundering.",
        "",
        ["royalty"],
    ),
    (
        "port_amber",
        "place",
        "Port Amber",
        "The Reaches' great harbor and the Tidefolk's landward home.",
        "Rebuilt twice: after the Sundering, and after the Siege of 521 AE.",
        "",
        [],
    ),
    (
        "duskmere",
        "place",
        "Duskmere Village",
        "A fishing village at the mouth of the Ashen Vale.",
        "Everyone in Duskmere is related to everyone else, which makes the weddings "
        "cheap and the feuds expensive.",
        "",
        [],
    ),
    (
        "ashen_vale",
        "place",
        "The Ashen Vale",
        "The scar the Sundering left — a grey valley where nothing quite grows.",
        "Compasses spin in the Vale. The Wardens keep travelers to the marked road.",
        "",
        ["ancient"],
    ),
    (
        "library",
        "place",
        "The Hollow Library",
        "The archive beneath Vael Citadel.",
        "Its deepest shelves hold pre-Sundering texts no living weaver can read.",
        "",
        ["ancient"],
    ),
    (
        "ember_veil",
        "organization",
        "Order of the Ember Veil",
        "The last college of emberweavers.",
        "Twelve full weavers remain. Admission requires holding a thread through the "
        "Vale for a night.",
        "",
        ["magic-user"],
    ),
    (
        "salt_compact",
        "organization",
        "The Salt Compact",
        "A smugglers' cartel turned shadow power along the coast.",
        "The Compact sells anything, forgives nothing, and keeps meticulous books.",
        "Villain org — escalate slowly; they should feel reasonable in ch. 1.",
        ["villain"],
    ),
    (
        "wardens",
        "organization",
        "The Wardens of the Vale",
        "The order that watches the Ashen Vale and the roads around it.",
        "Founded the year after the Sundering by survivors who swore the Vale would "
        "never surprise anyone again.",
        "",
        [],
    ),
    (
        "sundering",
        "event",
        "The Sundering",
        "The cataclysm of year 0 that split the Vale and ended the old kingdom.",
        "No two accounts agree on what was attempted, only on what was lost.",
        "Keep the cause ambiguous until v2 of the outline.",
        ["ancient", "incomplete"],
    ),
    (
        "siege",
        "event",
        "Siege of Port Amber",
        "The Salt Compact's failed seizure of the harbor in 521 AE.",
        "Nineteen days of fire ships and ember-work. Odwin's gate-collapse ended it; "
        "Maravel's coronation followed within the year.",
        "",
        [],
    ),
    (
        "founding",
        "event",
        "Founding of the Wardens",
        "The survivors' oath, one year after the Sundering.",
        "Thirty-one names on the first watch-roll. Eleven were children.",
        "",
        ["ancient"],
    ),
    (
        "accords",
        "event",
        "The Salt Accords",
        "The crown's uneasy truce with the Salt Compact, 533 AE.",
        "Signed at sea, as the Compact insisted. Neither side keeps all of it.",
        "The Accords are why Thessaly operates so freely — make this cost Maravel later.",
        ["villain"],
    ),
    (
        "coronation",
        "event",
        "Coronation of Maravel",
        "Maravel takes the Cinder Crown within a year of the Siege.",
        "The shortest coronation on record. The treasury was a smoking harbor.",
        "",
        ["royalty"],
    ),
    (
        "gullwing",
        "event",
        "Loss of the Gullwing",
        "King Theron's ship goes down in fair weather, 538 AE.",
        "No storm was logged that night. The Tidefolk will not sail the spot.",
        "Officially an accident. See Theron's dev notes.",
        ["dead", "incomplete"],
    ),
    (
        "emberweaving",
        "magic_system",
        "Emberweaving",
        "Drawing heat from one place and time into another, along threads only weavers see.",
        "## Rules\n\n1. Heat is moved, never made\n2. A thread held too long burns its "
        "weaver\n3. The Vale eats threads\n\nThe Sundering is widely believed to have "
        "been a weaving that broke rule 1.",
        "",
        ["ancient", "magic-user"],
    ),
    (
        "crown",
        "item",
        "The Cinder Crown",
        "The royal regalia of the Reaches; warm to the touch.",
        "Forged before the Sundering. Emberweavers report it *hums* when worn in the Vale.",
        "",
        ["ancient", "royalty"],
    ),
    (
        "loomblade",
        "item",
        "Loomblade",
        "A shuttle-shaped knife that hangs above Nan's door.",
        "Cuts thread — including, it is said, ember-thread.",
        "Chekhov's gun: must matter by the finale.",
        ["ancient", "incomplete"],
    ),
    (
        "wyrm",
        "creature",
        "The Vale Wyrm",
        "The thing that moves under the grey grass of the Ashen Vale.",
        "The Wardens do not hunt it. The standing order is: *count it, map it, leave it*.",
        "",
        ["ancient"],
    ),
    (
        "tidefolk",
        "culture",
        "The Tidefolk",
        "Boat-dwelling families who anchor at Port Amber but belong to the water.",
        "Tidefolk reckon descent through mothers and debts through generations.",
        "",
        [],
    ),
]

# In-world dates (v1.0 timeline). Handles not listed stay undated.
ENTITY_DATES: dict[str, dict[str, int]] = {
    "sundering": {"start_year": 0},
    "founding": {"start_year": 1, "start_month": 3},
    "siege": {"start_year": 521, "start_month": 4, "end_year": 521, "end_month": 5},
    "coronation": {"start_year": 521, "start_month": 11, "start_day": 9},
    "accords": {"start_year": 533},
    "gullwing": {"start_year": 538, "start_month": 9, "start_day": 12},
    "maravel": {"start_year": 498},
    "theron": {"start_year": 496, "end_year": 538, "end_month": 9, "end_day": 12},
    "aldric": {"start_year": 519, "start_month": 3},
    "nan": {"start_year": 481},
}

# Custom relationship types created via the API (exercises the custom-type path).
# (key handle, forward label, is_directional, inverse label or None)
CUSTOM_RELATIONSHIP_TYPES = [
    ("mentor-of", "mentor of", True, "student of"),
    ("wields", "wields", True, "wielded by"),
]

# (type key, source handle, target handle, extra fields)
RELATIONSHIPS = [
    (
        "married-to",
        "maravel",
        "theron",
        {
            "start_year": 517,
            "end_year": 538,
            "note": "Wed the winter after the Siege.",
            "tags": ["royalty"],
        },
    ),
    ("parent-of", "maravel", "aldric", {"start_year": 519}),
    ("parent-of", "theron", "aldric", {"start_year": 519, "end_year": 538}),
    ("sibling-of", "bram", "nan", {}),
    ("born-in", "aldric", "citadel", {"start_year": 519, "start_month": 3}),
    ("born-in", "maravel", "port_amber", {"start_year": 498}),
    ("born-in", "isolde", "port_amber", {"start_year": 502}),
    ("born-in", "bram", "duskmere", {"start_year": 495}),
    ("born-in", "nan", "duskmere", {"start_year": 481}),
    (
        "born-in",
        "thessaly",
        "duskmere",
        {"start_year": 509, "note": "Or so her papers say.", "tags": ["backstory"]},
    ),
    ("rules", "maravel", "citadel", {"start_year": 521, "weight": 5}),
    ("member-of", "odwin", "ember_veil", {"start_year": 489, "weight": 5}),
    ("member-of", "senna", "ember_veil", {"start_year": 536}),
    (
        "member-of",
        "maravel",
        "ember_veil",
        {"start_year": 512, "end_year": 521, "note": "Left the order at her coronation."},
    ),
    ("member-of", "isolde", "wardens", {"start_year": 524, "weight": 4}),
    ("member-of", "bram", "wardens", {"note": "Quartermaster in all but name."}),
    (
        "member-of",
        "thessaly",
        "salt_compact",
        {"start_year": 532, "note": "Known to exactly three people.", "tags": ["secret"]},
    ),
    ("located-in", "duskmere", "ashen_vale", {}),
    ("located-in", "library", "citadel", {}),
    ("located-in", "citadel", "port_amber", {}),
    ("located-in", "siege", "port_amber", {"start_year": 521, "tags": ["war"]}),
    (
        "located-in",
        "sundering",
        "ashen_vale",
        {"note": "The Vale *is* the wound.", "tags": ["ancient"]},
    ),
    ("located-in", "wyrm", "ashen_vale", {}),
    ("ally-of", "ember_veil", "wardens", {"start_year": 521, "weight": 3}),
    ("enemy-of", "salt_compact", "wardens", {"start_year": 521, "weight": 4, "tags": ["war"]}),
    ("owns", "maravel", "crown", {"start_year": 521}),
    ("owns", "nan", "loomblade", {}),
    ("located-in", "coronation", "citadel", {"start_year": 521, "start_month": 11}),
    (
        "located-in",
        "gullwing",
        "port_amber",
        {"start_year": 538, "note": "Last sighted leaving the harbor mouth."},
    ),
    ("mentor-of", "odwin", "maravel", {"start_year": 512, "end_year": 521}),
    ("mentor-of", "odwin", "senna", {"start_year": 536, "note": "His last student, he says."}),
    ("wields", "maravel", "emberweaving", {}),
    ("wields", "odwin", "emberweaving", {"weight": 5}),
    ("wields", "senna", "emberweaving", {}),
]


def era_qualified(payload: dict, eras: dict[str, str]) -> dict:
    """v1.5: dates need era ids. Positive years -> CE; year <= 0 -> BE with
    the year mirrored (0 -> BE 1), matching the migration's backfill rule."""
    out = dict(payload)
    for side in ("start", "end"):
        year = out.get(f"{side}_year")
        if year is None:
            continue
        if year > 0:
            out[f"{side}_era_id"] = eras["CE"]
        else:
            out[f"{side}_era_id"] = eras["BE"]
            out[f"{side}_year"] = 1 - year
    return out


TALLY_CALENDAR = {
    "name": "Tally of the Weave",
    "description": "The weavers' reckoning: a backward Dawn, two Weaves, "
    "two intercalary feasts, and a five-year leap.",
    "anchor_day_offset": 0,
    "epoch_weekday": 2,
    "eras": [
        {"name": "Dawn Years", "abbreviation": "DY", "year_count": None, "counts_backward": True},
        {"name": "First Weave", "abbreviation": "FW", "year_count": 300, "counts_backward": False},
        {
            "name": "Second Weave",
            "abbreviation": "SW",
            "year_count": None,
            "counts_backward": False,
        },
    ],
    "months": [
        {"name": "Deepwinter", "day_count": 30, "is_intercalary": False},
        {"name": "Midwinter Rest", "day_count": 1, "is_intercalary": True},
        {"name": "Thaw", "day_count": 31, "is_intercalary": False},
        {"name": "Seedfall", "day_count": 30, "is_intercalary": False},
        {"name": "Highsun", "day_count": 32, "is_intercalary": False},
        {"name": "Feast of the Loom", "day_count": 2, "is_intercalary": True},
        {"name": "Harvest", "day_count": 30, "is_intercalary": False},
        {"name": "Duskfall", "day_count": 30, "is_intercalary": False},
    ],
    "weekdays": ["Spindle", "Warp", "Weft", "Dye", "Loom", "Rest"],
    "leap_rules": [
        {"every_n_years": 5, "month_index": 5, "day_delta": 1},
        {"every_n_years": 25, "month_index": 5, "day_delta": -1},
    ],
}


def adopt_bespoke_calendar(client: httpx.Client, world_id: str) -> None:
    """Define the Tally and activate it — every seeded date converts
    through the shared day-axis (the v1.0 -> bespoke adoption path)."""
    resp = client.post(f"/api/worlds/{world_id}/calendars", json=TALLY_CALENDAR)
    if resp.status_code != 201:
        die(f"calendar create failed: {resp.status_code} {resp.text}")
    cal_id = resp.json()["id"]
    resp = client.post(f"/api/worlds/{world_id}/calendars/{cal_id}/activate")
    if resp.status_code != 200:
        die(f"calendar activate failed: {resp.status_code} {resp.text}")
    print(f"Activated 'Tally of the Weave' — {resp.json()['converted_dates']} dates converted.")


def die(msg: str) -> None:
    print(f"error: {msg}", file=sys.stderr)
    sys.exit(1)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-url", default="http://localhost:5173")
    parser.add_argument("--email", default=DEFAULT_EMAIL)
    parser.add_argument("--password", default=DEFAULT_PASSWORD)
    parser.add_argument("--world-name", default=WORLD_NAME)
    args = parser.parse_args()

    c = httpx.Client(
        base_url=args.base_url,
        headers={"X-Requested-With": "XMLHttpRequest"},
        timeout=30,
    )

    r = c.post("/api/auth/login", json={"email": args.email, "password": args.password})
    if r.status_code == 401:
        r = c.post(
            "/api/auth/register",
            json={
                "email": args.email,
                "password": args.password,
                "display_name": args.email.split("@")[0],
            },
        )
        if r.status_code != 201:
            die(f"could not log in or register {args.email}: {r.status_code} {r.text}")
        print(f"registered {args.email}")
    elif r.status_code != 200:
        die(f"login failed: {r.status_code} {r.text}")

    if any(w["name"] == args.world_name for w in c.get("/api/worlds").json()):
        die(
            f'world "{args.world_name}" already exists for this account; '
            "pass --world-name to seed another copy"
        )

    world = c.post(
        "/api/worlds",
        json={
            "name": args.world_name,
            "description": WORLD_DESCRIPTION,
        },
    ).json()
    wid = world["id"]

    cals = c.get(f"/api/worlds/{wid}/calendars").json()
    eras = {e["abbreviation"]: e["id"] for e in cals[0]["eras"]}

    entity_types = {t["key"]: t["id"] for t in c.get(f"/api/worlds/{wid}/entities/types").json()}
    rel_types = {t["key"]: t["id"] for t in c.get(f"/api/worlds/{wid}/relationships/types").json()}

    for _key, forward, directional, inverse in CUSTOM_RELATIONSHIP_TYPES:
        body: dict = {"forward_label": forward, "is_directional": directional}
        if directional:
            body["inverse_label"] = inverse
        r = c.post(f"/api/worlds/{wid}/relationships/types", json=body)
        if r.status_code != 201:
            die(f"custom type {forward!r}: {r.status_code} {r.text}")
        rel_types[r.json()["key"]] = r.json()["id"]

    ids: dict[str, str] = {}
    for handle, type_key, name, summary, body_md, dev_notes, tags in ENTITIES:
        r = c.post(
            f"/api/worlds/{wid}/entities",
            json={
                "entity_type_id": entity_types[type_key],
                "name": name,
                "summary": summary,
                "body": body_md,
                "dev_notes": dev_notes,
                **era_qualified(ENTITY_DATES.get(handle, {}), eras),
            },
        )
        if r.status_code != 201:
            die(f"entity {name!r}: {r.status_code} {r.text}")
        ids[handle] = r.json()["id"]
        if tags:
            r = c.put(f"/api/worlds/{wid}/entities/{ids[handle]}/tags", json={"names": tags})
            if r.status_code != 200:
                die(f"tags for {name!r}: {r.status_code} {r.text}")

    for type_key, source, target, extra in RELATIONSHIPS:
        r = c.post(
            f"/api/worlds/{wid}/relationships",
            json={
                "relationship_type_id": rel_types[type_key],
                "source_entity_id": ids[source],
                "target_entity_id": ids[target],
                **era_qualified(extra, eras),
            },
        )
        if r.status_code != 201:
            die(f"relationship {source} -{type_key}-> {target}: {r.status_code} {r.text}")

    adopt_bespoke_calendar(c, wid)

    print(f'seeded "{args.world_name}" ({wid})')
    print(
        f"  {len(ENTITIES)} entities, {len(RELATIONSHIPS)} relationships, "
        f"{len(CUSTOM_RELATIONSHIP_TYPES)} custom relationship types"
    )
    print(f"  log in as {args.email} and try:")
    print("  - entities: filter type Person + tag #magic-user; search 'sundering'")
    print("  - Duskmere Village -> Relationships: everyone born there")
    print("  - Queen Maravel -> View graph, depth 2, then expand outward")
    print("  - Timeline: five centuries of events with era grouping and the")
    print("    dated-relationships overlay")


if __name__ == "__main__":
    main()

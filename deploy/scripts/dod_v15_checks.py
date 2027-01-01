"""v1.5 DoD against the LIVE stack (compose, port 5173): define a bespoke
calendar (backward first era, uneven months, intercalary, leap rule),
activate it with conversion on a world that already has dated content,
place events on it, and verify timeline order across era boundaries and
leap years. Run from backend/ so httpx is available:

    uv run python ../deploy/scripts/dod_v15_checks.py
"""
import secrets
import sys

import httpx

API = "http://127.0.0.1:5173/api"
CSRF = {"X-Requested-With": "XMLHttpRequest"}

TALLY = {
    "name": "Tally of the Weave", "description": "", "anchor_day_offset": 0,
    "epoch_weekday": 2,
    "eras": [
        {"name": "Dawn Years", "abbreviation": "DY", "year_count": None,
         "counts_backward": True},
        {"name": "First Weave", "abbreviation": "FW", "year_count": 300,
         "counts_backward": False},
        {"name": "Second Weave", "abbreviation": "SW", "year_count": None,
         "counts_backward": False},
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

failures: list[str] = []


def check(label: str, ok: bool, detail: str = "") -> None:
    print(f"{'PASS' if ok else 'FAIL'}  {label}" + (f"  [{detail}]" if detail else ""))
    if not ok:
        failures.append(label)


def main() -> int:
    tag = secrets.token_hex(4)
    with httpx.Client(base_url=API, headers=CSRF, timeout=30) as c:
        r = c.post("/auth/register", json={
            "email": f"dod-{tag}@example.com", "password": "dod-pass-12345",
            "display_name": "DoD",
        })
        check("register", r.status_code == 201, r.text[:120])
        r = c.post("/worlds", json={"name": f"DoD {tag}"})
        check("create world", r.status_code == 201, r.text[:120])
        wid = r.json()["id"]

        cals = c.get(f"/worlds/{wid}/calendars").json()
        check("default calendar active",
              len(cals) == 1 and cals[0]["is_active"]
              and cals[0]["name"] == "Simple Reckoning")
        simple_eras = {e["abbreviation"]: e["id"] for e in cals[0]["eras"]}

        types = c.get(f"/worlds/{wid}/entities/types").json()
        event = next(t["id"] for t in types if t["key"] == "event")

        def ent(name: str, **extra) -> dict:
            r = c.post(f"/worlds/{wid}/entities",
                       json={"entity_type_id": event, "name": name, **extra})
            check(f"create {name}", r.status_code == 201, r.text[:120])
            return r.json()

        # v1.0-style content BEFORE the bespoke calendar exists
        ent("Old Founding", start_era_id=simple_eras["CE"], start_year=2,
            start_month=1, start_day=1)
        ent("Old Cataclysm", start_era_id=simple_eras["BE"], start_year=3)

        r = c.post(f"/worlds/{wid}/calendars", json=TALLY)
        check("create bespoke calendar", r.status_code == 201, r.text[:120])
        cal = r.json()
        eras = {e["abbreviation"]: e["id"] for e in cal["eras"]}

        r = c.post(f"/worlds/{wid}/calendars/{cal['id']}/activate")
        check("activate with conversion", r.status_code == 200
              and r.json().get("converted_dates", 0) >= 2, r.text[:160])

        # new events ON the bespoke calendar, across eras and a leap day
        ent("Deep Past", start_era_id=eras["DY"], start_year=40)
        ent("Leap Feast", start_era_id=eras["FW"], start_year=5,
            start_month=6, start_day=3)
        ent("Second Dawn", start_era_id=eras["SW"], start_year=1)
        r = c.post(f"/worlds/{wid}/entities", json={
            "entity_type_id": event, "name": "Impossible Feast",
            "start_era_id": eras["FW"], "start_year": 6,
            "start_month": 6, "start_day": 3,
        })
        check("non-leap feast day rejected", r.status_code == 422, r.text[:120])

        names = [e["name"] for e in
                 c.get(f"/worlds/{wid}/timeline").json()["entities"]]
        check("timeline order across eras + leap",
              names.index("Deep Past") < names.index("Old Cataclysm")
              < names.index("Old Founding") < names.index("Leap Feast")
              < names.index("Second Dawn"), " | ".join(names))

        # breaking edit blocked with a count
        payload = {
            "name": cal["name"], "description": cal["description"],
            "anchor_day_offset": cal["anchor_day_offset"],
            "epoch_weekday": cal["epoch_weekday"],
            "eras": [{"id": e["id"], "name": e["name"],
                      "abbreviation": e["abbreviation"],
                      "year_count": e["year_count"],
                      "counts_backward": e["counts_backward"]}
                     for e in cal["eras"] if e["abbreviation"] != "DY"],
            "months": [{"id": m["id"], "name": m["name"],
                        "day_count": m["day_count"],
                        "is_intercalary": m["is_intercalary"]}
                       for m in cal["months"]],
            "weekdays": cal["weekdays"], "leap_rules": cal["leap_rules"],
        }
        r = c.patch(f"/worlds/{wid}/calendars/{cal['id']}", json=payload)
        check("breaking era delete blocked 409+count",
              r.status_code == 409 and "stored date" in r.json()["detail"],
              r.text[:160])

    print(f"\n{'ALL CHECKS PASSED' if not failures else f'{len(failures)} FAILURES'}")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())

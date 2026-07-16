"""v1.0 DoD checks against the kind-deployed Helm release.

Exercises the stack through the Ingress over HTTPS. TLS is self-signed, so
app traffic uses verify=False — but the served certificate itself is compared
byte-for-byte against the loreweave-tls Secret below. Run via
deploy/scripts/dod-kind.sh, which provides the cluster and images; standalone:

    cd backend && uv run python ../deploy/scripts/dod_checks.py

Assumes: kubectl context = the kind cluster, release name `loreweave`,
ingress-nginx published on https://localhost:9443 (kind extraPortMappings).
"""
import base64
import ssl
import subprocess
import sys
import uuid

import httpx

BASE = "https://localhost:9443"

passed = 0
failed = 0


def check(name: str, ok: bool, extra: str = "") -> None:
    global passed, failed
    if ok:
        passed += 1
        print(f"PASS {name}")
    else:
        failed += 1
        print(f"FAIL {name}" + (f" — {extra}" if extra else ""))


def must(resp: httpx.Response, code: int, what: str) -> dict:
    """Setup requests must land exactly; bail loudly otherwise."""
    if resp.status_code != code:
        print(f"FAIL {what}: expected {code}, got {resp.status_code} {resp.text[:200]}")
        sys.exit(1)
    print(f"PASS {what}")
    return resp.json() if resp.content else {}


def kubectl(*args: str) -> str:
    return subprocess.run(
        ["kubectl", *args], check=False, capture_output=True, text=True
    ).stdout.strip()


def main() -> int:
    # --- deployment invariants -------------------------------------------
    # Migrate Job: helm's hook-delete-policy removes it on success, so either
    # it is already gone (deleted-on-success) or it must report succeeded=1...
    job_succeeded = kubectl(
        "get", "job", "loreweave-migrate", "--ignore-not-found",
        "-o", "jsonpath={.status.succeeded}",
    )
    check("migrate Job succeeded (or was hook-deleted after success)",
          job_succeeded in ("", "1"), job_succeeded)
    # ...and the schema must actually be at head, proven from inside a pod.
    current = kubectl("exec", "deploy/loreweave-backend", "--", "alembic", "current")
    check("alembic current reports head inside the backend pod",
          "(head)" in current, current)

    check("backend pods run with RUN_MIGRATIONS=0 (the Job owns migrations)",
          kubectl("exec", "deploy/loreweave-backend", "--",
                  "printenv", "RUN_MIGRATIONS") == "0")

    # TLS: the certificate served for SNI `localhost` on 9443 must be the
    # exact cert cert-manager issued into the loreweave-tls Secret (i.e. the
    # ingress is NOT falling back to its default fake certificate).
    served = ssl.get_server_certificate(("localhost", 9443)).strip()
    stored = base64.b64decode(
        kubectl("get", "secret", "loreweave-tls", "-o", r"jsonpath={.data.tls\.crt}")
    ).decode().strip()
    check("ingress serves the certificate from secret loreweave-tls",
          served != "" and served == stored)

    # --- the app, end to end through the Ingress ---------------------------
    c = httpx.Client(
        base_url=BASE, verify=False, timeout=30,
        headers={"X-Requested-With": "XMLHttpRequest"},  # CSRF middleware
    )
    r = c.get("/api/healthz")
    check("GET /api/healthz over HTTPS ingress", r.status_code == 200, r.text[:100])
    r = c.get("/api/readyz")
    check("GET /api/readyz (DB reachable)", r.status_code == 200, r.text[:100])

    email = f"dod-{uuid.uuid4().hex[:8]}@example.com"
    must(c.post("/api/auth/register", json={
        "email": email, "password": "a very good passphrase",
        "display_name": "DoD Runner",
    }), 201, "register over the ingress (Secure cookie survives HTTPS)")
    must(c.post("/api/auth/login", json={
        "email": email, "password": "a very good passphrase",
    }), 200, "login")

    world = must(c.post("/api/worlds", json={
        "name": "DoD World", "description": "v1.0 definition-of-done",
    }), 201, "create world")
    check("creator gets the owner role", world.get("role") == "owner")
    wid = world["id"]

    types = {t["key"]: t["id"]
             for t in c.get(f"/api/worlds/{wid}/entities/types").json()}

    def create_entity(type_key: str, name: str, **dates) -> dict:
        return must(
            c.post(f"/api/worlds/{wid}/entities",
                   json={"entity_type_id": types[type_key], "name": name, **dates}),
            201, f"create entity {name!r}",
        )

    # Created OUT of chronological order, spanning >=3 centuries.
    sundering = create_entity("event", "The Sundering", start_year=0)
    create_entity("event", "Loss of the Gullwing",
                  start_year=538, start_month=9, start_day=12)
    create_entity("event", "Coronation", start_year=521)
    create_entity("event", "Siege of Port Amber", start_year=521, start_month=4)
    create_entity("event", "Some Day, Maybe")  # undated — must stay off the timeline
    maravel = create_entity("person", "Queen Maravel", start_year=498)

    rel_types = {t["key"]: t["id"]
                 for t in c.get(f"/api/worlds/{wid}/relationships/types").json()}
    must(c.post(f"/api/worlds/{wid}/relationships", json={
        "relationship_type_id": rel_types["born-in"],
        "source_entity_id": maravel["id"],
        "target_entity_id": sundering["id"],
        "start_year": 498,
    }), 201, "create dated relationship")
    must(c.post(f"/api/worlds/{wid}/relationships", json={
        "relationship_type_id": rel_types["ally-of"],
        "source_entity_id": maravel["id"],
        "target_entity_id": sundering["id"],
    }), 201, "create undated relationship (must stay off the overlay)")

    tl = c.get(f"/api/worlds/{wid}/timeline", params={"relationships": "true"})
    check("GET timeline over HTTPS ingress", tl.status_code == 200, tl.text[:200])
    body = tl.json()
    names = [e["name"] for e in body["entities"]]
    check("timeline ordering flows through the shared date seam",
          names == ["The Sundering", "Queen Maravel", "Coronation",
                    "Siege of Port Amber", "Loss of the Gullwing"], str(names))
    keys = [(e["start_year"], e["start_month"] or 0, e["start_day"] or 0)
            for e in body["entities"]]
    check("timeline items carry the date fields grouping needs",
          keys == sorted(keys), str(keys))
    check("timeline spans >=3 centuries (era grouping has material)",
          len({y // 100 for y, _, _ in keys}) >= 3)
    check("undated entities are excluded", "Some Day, Maybe" not in names)
    check("timeline not truncated", body["truncated"] is False)

    rels = body["relationships"]
    check("exactly the dated relationship rides the overlay", len(rels) == 1,
          str(rels))
    if rels:
        item = rels[0]
        check("overlay item reads source→target with the forward label",
              item["label"] == "born in"
              and item["source"]["name"] == "Queen Maravel"
              and item["target"]["name"] == "The Sundering"
              and item["start_year"] == 498, str(item))

    filtered = c.get(f"/api/worlds/{wid}/timeline", params={"types": ["event"]}).json()
    check("type filter drops non-event entities",
          "Queen Maravel" not in [e["name"] for e in filtered["entities"]])

    print(f"DOD CHECKS: {passed} passed, {failed} failed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())

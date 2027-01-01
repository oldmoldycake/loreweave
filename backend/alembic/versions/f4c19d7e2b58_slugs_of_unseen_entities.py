"""slugs of entities that visitors can't see

The slug is an entity's public address. It follows the name for as long as
visitors can't see the entity, so this gives the ones there already a slug that
fits their name, if theirs doesn't.

Revision ID: f4c19d7e2b58
Revises: a3f7c2d91b64
Create Date: 2027-01-01 00:00:00.000000

"""

import re
from collections.abc import Sequence
from itertools import groupby

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "f4c19d7e2b58"
down_revision: str | Sequence[str] | None = "a3f7c2d91b64"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


# The next three as app/services/entities.py had them at this revision.


def _slug_base(name: str) -> str:
    return (re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") or "entity")[:200]


def _slug_fits(slug: str, name: str) -> bool:
    base = _slug_base(name)
    stem, _, number = slug.rpartition("-")
    return slug == base or (stem == base and number.isdecimal())


def _free_slugs(names: list[str], taken: set[str]) -> list[str]:
    """One for each name. `taken` grows with them."""
    slugs = []
    numbers: dict[str, int] = {}  # the next to try, as many can share a name
    for name in names:
        base = slug = _slug_base(name)
        number = numbers.get(base, 2)
        while slug in taken:
            slug = f"{base}-{number}"
            number += 1
        numbers[base] = number
        taken.add(slug)
        slugs.append(slug)
    return slugs


def upgrade() -> None:
    """Upgrade data. `updated_at` stays as it is, and so do old versions.

    A new slug is never one that another entity has now, even if that one gets
    another itself, so the order of the updates doesn't matter.
    """
    conn = op.get_bind()
    # Whoever is saving an entity finishes first, and the next one waits for us.
    # It has to be this mode, which also waits for rows that are only locked so
    # far: their save would need the table while we need the row.
    conn.execute(sa.text("LOCK TABLE entities IN EXCLUSIVE MODE"))
    unseen = conn.execute(
        sa.text(
            "SELECT e.world_id, e.id, e.name, e.slug"
            " FROM entities e JOIN worlds w ON w.id = e.world_id"
            " WHERE e.hidden_from_public OR NOT w.published"
            " ORDER BY e.world_id, e.created_at, e.id"
        )
    )
    outdated = [row for row in unseen if not _slug_fits(row.slug, row.name)]
    for world_id, rows in groupby(outdated, key=lambda row: row.world_id):
        entities = list(rows)
        taken = conn.scalars(
            sa.text("SELECT slug FROM entities WHERE world_id = :world_id"),
            {"world_id": world_id},
        )
        slugs = _free_slugs([entity.name for entity in entities], set(taken))
        conn.execute(
            sa.text(
                "UPDATE entities SET slug = new.slug"
                " FROM unnest(CAST(:ids AS uuid[]), CAST(:slugs AS text[])) AS new (id, slug)"
                " WHERE entities.id = new.id"
            ),
            {"ids": [entity.id for entity in entities], "slugs": slugs},
        )


def downgrade() -> None:
    """Nothing to do: the slugs fit the names for an older version too."""

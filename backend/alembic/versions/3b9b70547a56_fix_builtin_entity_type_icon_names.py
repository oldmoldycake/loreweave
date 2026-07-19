"""fix builtin entity type icon names

Revision ID: 3b9b70547a56
Revises: 023f982105e7
Create Date: 2026-07-18 23:15:44.502029

Four of the builtin entity types' seeded icon names (`landmark`, `gem`,
`paw-print`, `scroll`) are Lucide names left over from a Lucide -> Tabler
icon migration; they are not valid Tabler icon names and render nothing in
the icon picker / type badges. This rewrites them to the nearest valid
Tabler names that are also present in the frontend's curated icon catalog
(`frontend/src/features/types/iconCatalog.ts`):
`landmark` -> `building-monument`, `gem` -> `diamond`,
`paw-print` -> `paw`, `scroll` -> `book`.

The WHERE clause matches on icon value alone (not `is_builtin`), on purpose:
any row carrying one of these four names -- builtin-seeded or user-typed by
hand via the API -- was already rendering nothing, since the names are
invalid in Tabler. Rewriting every match to the nearest valid icon strictly
improves display with no plausible regression.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "3b9b70547a56"
down_revision: str | Sequence[str] | None = "023f982105e7"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_RENAMES = {
    "landmark": "building-monument",
    "gem": "diamond",
    "paw-print": "paw",
    "scroll": "book",
}


def upgrade() -> None:
    """Rewrite stale Lucide-only icon names to valid Tabler names."""
    conn = op.get_bind()
    for old, new in _RENAMES.items():
        conn.execute(
            sa.text("UPDATE entity_types SET icon = :new WHERE icon = :old"),
            {"old": old, "new": new},
        )


def downgrade() -> None:
    """Restore the original (invalid) icon names."""
    conn = op.get_bind()
    for old, new in _RENAMES.items():
        conn.execute(
            sa.text("UPDATE entity_types SET icon = :old WHERE icon = :new"),
            {"old": old, "new": new},
        )

"""world mood

Revision ID: a3f7c2d91b64
Revises: c81f5d2e9a47
Create Date: 2026-12-30 00:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "a3f7c2d91b64"
down_revision: str | Sequence[str] | None = "c81f5d2e9a47"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema.

    The server default gives the worlds already there the ember mood.
    """
    op.add_column(
        "worlds",
        sa.Column("mood", sa.String(length=20), server_default="ember", nullable=False),
    )
    op.create_check_constraint("mood", "worlds", "mood IN ('ember', 'sea', 'star', 'parchment')")


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_constraint(op.f("ck_worlds_mood"), "worlds", type_="check")
    op.drop_column("worlds", "mood")

"""server settings

Revision ID: b3e94c1d7a08
Revises: 7d1f0a6c52be
Create Date: 2026-12-29 18:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "b3e94c1d7a08"
down_revision: str | Sequence[str] | None = "7d1f0a6c52be"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        "server_settings",
        sa.Column("id", sa.Integer(), autoincrement=False, nullable=False),
        sa.Column("open_signup", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.CheckConstraint("id = 1", name=op.f("ck_server_settings_single_row")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_server_settings")),
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_table("server_settings")

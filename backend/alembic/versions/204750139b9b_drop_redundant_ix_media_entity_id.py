"""drop redundant ix_media_entity_id

Revision ID: 204750139b9b
Revises: 43b4b45f2005
Create Date: 2026-07-12 12:33:16.188781

"""
from collections.abc import Sequence

from alembic import op

# revision identifiers, used by Alembic.
revision: str = '204750139b9b'
down_revision: str | Sequence[str] | None = '43b4b45f2005'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema."""
    # ix_media_entity_role (entity_id, media_role) covers any entity_id
    # prefix scan; the single-column index was pure write cost.
    op.drop_index(op.f("ix_media_entity_id"), table_name="media")


def downgrade() -> None:
    """Downgrade schema."""
    op.create_index(
        op.f("ix_media_entity_id"), "media", ["entity_id"], unique=False
    )

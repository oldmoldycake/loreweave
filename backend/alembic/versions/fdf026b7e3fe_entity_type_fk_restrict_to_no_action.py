"""entity type fk restrict to no action

Revision ID: fdf026b7e3fe
Revises: 4b5a3d1bd519
Create Date: 2026-07-11 00:04:53.638767

"""

from collections.abc import Sequence

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "fdf026b7e3fe"
down_revision: str | Sequence[str] | None = "4b5a3d1bd519"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema."""
    op.drop_constraint("fk_entities_entity_type_id_entity_types", "entities", type_="foreignkey")
    op.create_foreign_key(
        op.f("fk_entities_entity_type_id_entity_types"),
        "entities",
        "entity_types",
        ["entity_type_id"],
        ["id"],
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_constraint("fk_entities_entity_type_id_entity_types", "entities", type_="foreignkey")
    op.create_foreign_key(
        op.f("fk_entities_entity_type_id_entity_types"),
        "entities",
        "entity_types",
        ["entity_type_id"],
        ["id"],
        ondelete="RESTRICT",
    )

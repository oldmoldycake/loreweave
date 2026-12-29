"""entity versions

Nothing is copied into it: an entity's first change after this keeps what it
said before, too.

Revision ID: e2a7c40b91d6
Revises: b3e94c1d7a08
Create Date: 2026-12-29 20:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "e2a7c40b91d6"
down_revision: str | Sequence[str] | None = "b3e94c1d7a08"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        "entity_versions",
        sa.Column("entity_id", sa.Uuid(), nullable=False),
        sa.Column("number", sa.Integer(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("author_id", sa.Uuid(), nullable=True),
        sa.Column("entity_type_id", sa.Uuid(), nullable=True),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("summary", sa.String(length=1000), nullable=False),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("dev_notes", sa.Text(), nullable=False),
        sa.Column("custom_fields", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("start_era_id", sa.Uuid(), nullable=True),
        sa.Column("start_year", sa.Integer(), nullable=True),
        sa.Column("start_month", sa.Integer(), nullable=True),
        sa.Column("start_day", sa.Integer(), nullable=True),
        sa.Column("end_era_id", sa.Uuid(), nullable=True),
        sa.Column("end_year", sa.Integer(), nullable=True),
        sa.Column("end_month", sa.Integer(), nullable=True),
        sa.Column("end_day", sa.Integer(), nullable=True),
        sa.ForeignKeyConstraint(
            ["entity_id"],
            ["entities.id"],
            name=op.f("fk_entity_versions_entity_id_entities"),
            ondelete="CASCADE",
        ),
        *(
            sa.ForeignKeyConstraint(
                [column],
                [f"{table}.id"],
                name=op.f(f"fk_entity_versions_{column}_{table}"),
                ondelete="SET NULL",
            )
            for column, table in (
                ("author_id", "users"),
                ("entity_type_id", "entity_types"),
                ("start_era_id", "calendar_eras"),
                ("end_era_id", "calendar_eras"),
            )
        ),
        sa.PrimaryKeyConstraint("entity_id", "number", name=op.f("pk_entity_versions")),
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_table("entity_versions")

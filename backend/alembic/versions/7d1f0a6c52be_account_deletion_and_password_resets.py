"""account deletion and password resets

Revision ID: 7d1f0a6c52be
Revises: 5c7fb1f9d2fc
Create Date: 2026-12-29 12:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "7d1f0a6c52be"
down_revision: str | Sequence[str] | None = "5c7fb1f9d2fc"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# (table, column, what deleting the user does to the row)
_USER_KEYS = (
    ("media", "uploader_id", "SET NULL"),
    ("maps", "uploader_id", "SET NULL"),
    ("invitations", "accepted_by", "SET NULL"),
    ("invitations", "created_by", "CASCADE"),
)


def _replace_user_keys(*, plain: bool) -> None:
    for table, column, on_delete in _USER_KEYS:
        name = op.f(f"fk_{table}_{column}_users")
        op.drop_constraint(name, table, type_="foreignkey")
        op.create_foreign_key(
            name, table, "users", [column], ["id"], ondelete=None if plain else on_delete
        )


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        "password_resets",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("token_hash", sa.String(length=64), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name=op.f("fk_password_resets_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_password_resets")),
        sa.UniqueConstraint("token_hash", name=op.f("uq_password_resets_token_hash")),
    )
    op.create_index(op.f("ix_password_resets_user_id"), "password_resets", ["user_id"])
    for table in ("media", "maps"):
        op.alter_column(table, "uploader_id", nullable=True)
    _replace_user_keys(plain=False)


def downgrade() -> None:
    """Downgrade schema."""
    _replace_user_keys(plain=True)
    for table in ("media", "maps"):
        # The world's owner stands in for uploaders who deleted their account.
        op.execute(
            f"UPDATE {table} SET uploader_id = worlds.owner_id FROM worlds"
            f" WHERE worlds.id = {table}.world_id AND {table}.uploader_id IS NULL"
        )
        op.alter_column(table, "uploader_id", nullable=False)
    op.drop_table("password_resets")

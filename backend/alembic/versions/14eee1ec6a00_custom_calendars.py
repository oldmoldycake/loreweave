"""custom calendars

Revision ID: 14eee1ec6a00
Revises: 9790c87ea5cd
Create Date: 2026-07-17 15:56:16.178976
"""

import uuid

import sqlalchemy as sa

from alembic import op

revision: str = "14eee1ec6a00"
down_revision: str | None = "9790c87ea5cd"
branch_labels = None
depends_on = None

WEEKDAYS = (
    "Firstday",
    "Secondday",
    "Thirdday",
    "Fourthday",
    "Fifthday",
    "Sixthday",
    "Seventhday",
)


def upgrade() -> None:
    """Upgrade schema, then backfill Simple Reckoning per world."""
    op.create_table(
        "calendars",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("world_id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.String(length=100), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("anchor_day_offset", sa.BigInteger(), nullable=False),
        sa.Column("epoch_weekday", sa.Integer(), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["world_id"],
            ["worlds.id"],
            name=op.f("fk_calendars_world_id_worlds"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_calendars")),
    )
    op.create_index(op.f("ix_calendars_world_id"), "calendars", ["world_id"], unique=False)
    op.create_index(
        "uq_calendars_one_active_per_world",
        "calendars",
        ["world_id"],
        unique=True,
        postgresql_where=sa.text("is_active"),
    )
    op.create_table(
        "calendar_eras",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("calendar_id", sa.Uuid(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=100), nullable=False),
        sa.Column("abbreviation", sa.String(length=20), nullable=False),
        sa.Column("year_count", sa.Integer(), nullable=True),
        sa.Column("counts_backward", sa.Boolean(), nullable=False),
        sa.ForeignKeyConstraint(
            ["calendar_id"],
            ["calendars.id"],
            name=op.f("fk_calendar_eras_calendar_id_calendars"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_calendar_eras")),
        sa.UniqueConstraint("calendar_id", "position", name=op.f("uq_calendar_eras_calendar_id")),
    )
    op.create_index(
        op.f("ix_calendar_eras_calendar_id"),
        "calendar_eras",
        ["calendar_id"],
        unique=False,
    )
    op.create_table(
        "calendar_months",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("calendar_id", sa.Uuid(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=100), nullable=False),
        sa.Column("day_count", sa.Integer(), nullable=False),
        sa.Column("is_intercalary", sa.Boolean(), nullable=False),
        sa.ForeignKeyConstraint(
            ["calendar_id"],
            ["calendars.id"],
            name=op.f("fk_calendar_months_calendar_id_calendars"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_calendar_months")),
        sa.UniqueConstraint(
            "calendar_id",
            "position",
            name=op.f("uq_calendar_months_calendar_id"),
        ),
    )
    op.create_index(
        op.f("ix_calendar_months_calendar_id"),
        "calendar_months",
        ["calendar_id"],
        unique=False,
    )
    op.create_table(
        "calendar_weekdays",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("calendar_id", sa.Uuid(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(length=50), nullable=False),
        sa.ForeignKeyConstraint(
            ["calendar_id"],
            ["calendars.id"],
            name=op.f("fk_calendar_weekdays_calendar_id_calendars"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_calendar_weekdays")),
        sa.UniqueConstraint(
            "calendar_id",
            "position",
            name=op.f("uq_calendar_weekdays_calendar_id"),
        ),
    )
    op.create_index(
        op.f("ix_calendar_weekdays_calendar_id"),
        "calendar_weekdays",
        ["calendar_id"],
        unique=False,
    )
    op.create_table(
        "calendar_leap_rules",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("calendar_id", sa.Uuid(), nullable=False),
        sa.Column("every_n_years", sa.Integer(), nullable=False),
        sa.Column("month_id", sa.Uuid(), nullable=False),
        sa.Column("day_delta", sa.Integer(), nullable=False),
        sa.ForeignKeyConstraint(
            ["calendar_id"],
            ["calendars.id"],
            name=op.f("fk_calendar_leap_rules_calendar_id_calendars"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["month_id"],
            ["calendar_months.id"],
            name=op.f("fk_calendar_leap_rules_month_id_calendar_months"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_calendar_leap_rules")),
    )
    op.create_index(
        op.f("ix_calendar_leap_rules_calendar_id"),
        "calendar_leap_rules",
        ["calendar_id"],
        unique=False,
    )
    for table in ("entities", "relationships"):
        op.add_column(table, sa.Column("start_era_id", sa.Uuid(), nullable=True))
        op.add_column(table, sa.Column("end_era_id", sa.Uuid(), nullable=True))
        op.create_foreign_key(
            op.f(f"fk_{table}_start_era_id_calendar_eras"),
            table,
            "calendar_eras",
            ["start_era_id"],
            ["id"],
            ondelete="RESTRICT",
        )
        op.create_foreign_key(
            op.f(f"fk_{table}_end_era_id_calendar_eras"),
            table,
            "calendar_eras",
            ["end_era_id"],
            ["id"],
            ondelete="RESTRICT",
        )
    _backfill(op.get_bind())


def _backfill(bind) -> None:
    """Per world: create + activate Simple Reckoning (12 x 31-day months —
    every v1.0 date stays valid and tuple order provably equals world-day
    order), then map year>0 -> CE year and year<=0 -> BE (1-year). v1.0
    tolerated orphan parts (day w/o month, month w/o year): NULL them first,
    logging counts."""
    for table in ("entities", "relationships"):
        for side in ("start", "end"):
            n = bind.execute(
                sa.text(
                    f"UPDATE {table} SET {side}_day = NULL"
                    f" WHERE {side}_day IS NOT NULL AND {side}_month IS NULL"
                )
            ).rowcount
            n += bind.execute(
                sa.text(
                    f"UPDATE {table} SET {side}_month = NULL, {side}_day = NULL"
                    f" WHERE {side}_month IS NOT NULL AND {side}_year IS NULL"
                )
            ).rowcount
            if n:
                print(f"custom-calendars: nulled {n} orphan {side} parts on {table}")

    worlds = bind.execute(sa.text("SELECT id FROM worlds")).scalars().all()
    for world_id in worlds:
        cal_id = uuid.uuid4()
        bind.execute(
            sa.text(
                "INSERT INTO calendars (id, world_id, name, description,"
                " anchor_day_offset, epoch_weekday, is_active)"
                " VALUES (:id, :w, 'Simple Reckoning',"
                " 'Twelve uniform months of 31 days. The default reckoning —"
                " replace it with your world''s own calendar in settings.',"
                " 0, 0, true)"
            ),
            {"id": cal_id, "w": world_id},
        )
        be_id, ce_id = uuid.uuid4(), uuid.uuid4()
        bind.execute(
            sa.text(
                "INSERT INTO calendar_eras (id, calendar_id, position, name,"
                " abbreviation, year_count, counts_backward) VALUES"
                " (:be, :c, 0, 'Before Epoch', 'BE', NULL, true),"
                " (:ce, :c, 1, 'Common Epoch', 'CE', NULL, false)"
            ),
            {"be": be_id, "ce": ce_id, "c": cal_id},
        )
        for i in range(12):
            bind.execute(
                sa.text(
                    "INSERT INTO calendar_months (id, calendar_id, position,"
                    " name, day_count, is_intercalary)"
                    " VALUES (:id, :c, :p, :n, 31, false)"
                ),
                {"id": uuid.uuid4(), "c": cal_id, "p": i, "n": f"Month {i + 1}"},
            )
        for i, name in enumerate(WEEKDAYS):
            bind.execute(
                sa.text(
                    "INSERT INTO calendar_weekdays (id, calendar_id, position,"
                    " name) VALUES (:id, :c, :p, :n)"
                ),
                {"id": uuid.uuid4(), "c": cal_id, "p": i, "n": name},
            )
        for table in ("entities", "relationships"):
            for side in ("start", "end"):
                bind.execute(
                    sa.text(
                        f"UPDATE {table} SET {side}_era_id = :ce"
                        f" WHERE world_id = :w AND {side}_year > 0"
                    ),
                    {"ce": ce_id, "w": world_id},
                )
                bind.execute(
                    sa.text(
                        f"UPDATE {table} SET {side}_era_id = :be,"
                        f" {side}_year = 1 - {side}_year"
                        f" WHERE world_id = :w AND {side}_year IS NOT NULL"
                        f" AND {side}_year <= 0"
                    ),
                    {"be": be_id, "w": world_id},
                )


def downgrade() -> None:
    """Drop era columns and calendar tables. Lossy for backward-era years
    (they were re-numbered 1-N counting back) — acceptable, standard."""
    for table in ("entities", "relationships"):
        op.drop_constraint(
            op.f(f"fk_{table}_start_era_id_calendar_eras"),
            table,
            type_="foreignkey",
        )
        op.drop_constraint(
            op.f(f"fk_{table}_end_era_id_calendar_eras"),
            table,
            type_="foreignkey",
        )
        op.drop_column(table, "end_era_id")
        op.drop_column(table, "start_era_id")
    for table in (
        "calendar_leap_rules",
        "calendar_weekdays",
        "calendar_months",
        "calendar_eras",
        "calendars",
    ):
        op.drop_table(table)

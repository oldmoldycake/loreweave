import uuid

from sqlalchemy import (
    BigInteger,
    ForeignKey,
    Index,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, TimestampMixin


class Calendar(TimestampMixin, Base):
    __tablename__ = "calendars"
    __table_args__ = (
        # Exactly one ACTIVE calendar per world; extras are anchored,
        # read-only conversions until activated (which converts all dates).
        Index(
            "uq_calendars_one_active_per_world",
            "world_id",
            unique=True,
            postgresql_where=text("is_active"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    world_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("worlds.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(100))
    description: Mapped[str] = mapped_column(Text, default="")
    # Position of this calendar's epoch (year 1, month 1, day 1 of its first
    # forward era) on the world's shared day-axis.
    anchor_day_offset: Mapped[int] = mapped_column(BigInteger, default=0)
    # Weekday index (position into calendar_weekdays) of the epoch day.
    epoch_weekday: Mapped[int] = mapped_column(default=0)
    is_active: Mapped[bool] = mapped_column(default=False)

    eras: Mapped[list["CalendarEra"]] = relationship(
        order_by="CalendarEra.position",
        cascade="all, delete-orphan",
        lazy="selectin",
        passive_deletes=True,
    )
    months: Mapped[list["CalendarMonth"]] = relationship(
        order_by="CalendarMonth.position",
        cascade="all, delete-orphan",
        lazy="selectin",
        passive_deletes=True,
    )
    weekdays: Mapped[list["CalendarWeekday"]] = relationship(
        order_by="CalendarWeekday.position",
        cascade="all, delete-orphan",
        lazy="selectin",
        passive_deletes=True,
    )
    leap_rules: Mapped[list["CalendarLeapRule"]] = relationship(
        order_by="CalendarLeapRule.id",
        cascade="all, delete-orphan",
        lazy="selectin",
        passive_deletes=True,
    )


class CalendarEra(Base):
    __tablename__ = "calendar_eras"
    __table_args__ = (UniqueConstraint("calendar_id", "position"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    calendar_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("calendars.id", ondelete="CASCADE"), index=True
    )
    position: Mapped[int]
    name: Mapped[str] = mapped_column(String(100))
    abbreviation: Mapped[str] = mapped_column(String(20))
    # NULL = open-ended: first era only when it counts backward (open past),
    # or the last era (open future). Enforced by engine.validate_definition.
    year_count: Mapped[int | None] = mapped_column(default=None)
    counts_backward: Mapped[bool] = mapped_column(default=False)


class CalendarMonth(Base):
    __tablename__ = "calendar_months"
    __table_args__ = (UniqueConstraint("calendar_id", "position"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    calendar_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("calendars.id", ondelete="CASCADE"), index=True
    )
    position: Mapped[int]
    name: Mapped[str] = mapped_column(String(100))
    day_count: Mapped[int]
    # Intercalary days are short months flagged intercalary: addressable like
    # any date, but the weekday cycle pauses over them.
    is_intercalary: Mapped[bool] = mapped_column(default=False)


class CalendarWeekday(Base):
    __tablename__ = "calendar_weekdays"
    __table_args__ = (UniqueConstraint("calendar_id", "position"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    calendar_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("calendars.id", ondelete="CASCADE"), index=True
    )
    position: Mapped[int]
    name: Mapped[str] = mapped_column(String(50))


class CalendarLeapRule(Base):
    __tablename__ = "calendar_leap_rules"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    calendar_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("calendars.id", ondelete="CASCADE"), index=True
    )
    every_n_years: Mapped[int]
    month_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("calendar_months.id", ondelete="CASCADE")
    )
    day_delta: Mapped[int]  # negative allowed; rules stack additively

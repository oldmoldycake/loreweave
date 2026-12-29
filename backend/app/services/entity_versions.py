"""Version history: a copy of what an entity says is kept each time that changes.

Not in it: tags, images, relationships and whether the entity is hidden from
the public. Going back to an old text shouldn't publish anything.

An entity from before there was a history has no versions. Its first change
then keeps two: what it said until now, and what it says after."""

import uuid
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Entity, EntityVersion, User
from app.services.dates import DATE_FIELDS

CONTENT = (
    "entity_type_id",
    "name",
    "summary",
    "body",
    "dev_notes",
    "custom_fields",
    *DATE_FIELDS,
)


@dataclass
class Snapshot:
    content: dict[str, Any]
    saved_at: datetime


def _content(entity: Entity) -> dict[str, Any]:
    return {name: getattr(entity, name) for name in CONTENT}


def snapshot(entity: Entity) -> Snapshot:
    """Take it before changing anything, for keep_changes."""
    return Snapshot(_content(entity), entity.updated_at)


def keep_first(db: AsyncSession, entity: Entity, author_id: uuid.UUID) -> None:
    """For an entity that was just inserted. The caller commits."""
    db.add(EntityVersion(entity_id=entity.id, number=1, author_id=author_id, **_content(entity)))


async def keep_changes(
    db: AsyncSession, changed: Iterable[tuple[Entity, Snapshot]], author_id: uuid.UUID
) -> None:
    """Adds a version of every entity that says something else than in its
    snapshot. The caller commits, and holds a lock on them: numbers are
    counted up here."""
    changed = [(entity, was) for entity, was in changed if _content(entity) != was.content]
    rows = await db.execute(
        select(EntityVersion.entity_id, func.max(EntityVersion.number))
        .where(EntityVersion.entity_id.in_([entity.id for entity, _ in changed]))
        .group_by(EntityVersion.entity_id)
    )
    newest = {entity_id: number for entity_id, number in rows}
    for entity, was in changed:
        number = newest.get(entity.id)
        if number is None:
            number = 1
            db.add(
                EntityVersion(
                    entity_id=entity.id, number=number, created_at=was.saved_at, **was.content
                )
            )
        db.add(
            EntityVersion(
                entity_id=entity.id, number=number + 1, author_id=author_id, **_content(entity)
            )
        )


@dataclass
class VersionSummary:
    number: int
    created_at: datetime
    author: str | None
    changes: set[str]  # names from CONTENT, empty for the first version


async def list_versions(
    db: AsyncSession, entity_id: uuid.UUID, *, limit: int, offset: int
) -> tuple[list[VersionSummary], int]:
    """Newest first, with the total. The texts are compared in the database,
    so that none have to be loaded."""
    total = await db.scalar(
        select(func.count()).select_from(EntityVersion).where(EntityVersion.entity_id == entity_id)
    )
    newest = (total or 0) - offset  # they're numbered 1, 2, 3…
    if newest < 1:
        return [], total or 0

    def differs(name: str) -> Any:
        column = getattr(EntityVersion, name)
        return column.is_distinct_from(func.lag(column).over(order_by=EntityVersion.number))

    rows = await db.execute(
        select(
            EntityVersion.number,
            EntityVersion.created_at,
            User.display_name,
            *(differs(name) for name in CONTENT),
        )
        .outerjoin(User, User.id == EntityVersion.author_id)
        .where(
            EntityVersion.entity_id == entity_id,
            # One more than asked for, to compare the oldest with.
            EntityVersion.number.between(newest - limit, newest),
        )
        .order_by(EntityVersion.number.desc())
    )
    versions = [
        VersionSummary(
            number=number,
            created_at=created_at,
            author=author,
            changes={n for n, is_new in zip(CONTENT, differ, strict=True) if is_new and number > 1},
        )
        for number, created_at, author, *differ in rows
        if number > newest - limit
    ]
    return versions, total or 0


async def get_version(
    db: AsyncSession, entity_id: uuid.UUID, number: int
) -> tuple[EntityVersion, str | None, EntityVersion | None] | None:
    """The version, its author's name, and the version before it."""
    rows = await db.execute(
        select(EntityVersion, User.display_name)
        .outerjoin(User, User.id == EntityVersion.author_id)
        .where(EntityVersion.entity_id == entity_id, EntityVersion.number.in_([number - 1, number]))
    )
    by_number = {version.number: (version, author) for version, author in rows}
    if number not in by_number:
        return None
    previous = by_number.get(number - 1)
    return (*by_number[number], previous[0] if previous else None)

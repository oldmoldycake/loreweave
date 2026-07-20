import uuid
from datetime import datetime

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class EntityMention(Base):
    """Derived wiki-link layer, rebuilt from the source's body on every body
    write. Deliberately separate from explicit relationships."""

    __tablename__ = "entity_mentions"
    __table_args__ = (
        # Exactly one of target / unresolved_name is set.
        CheckConstraint(
            "(target_entity_id IS NULL) != (unresolved_name IS NULL)",
            name="resolved_xor_unresolved",
        ),
        # NULLs never collide in Postgres unique constraints, so each
        # constraint deduplicates only its own variant. Named explicitly:
        # both share `source_entity_id` as column_0, so the naming
        # convention's uq_%(table_name)s_%(column_0_name)s template would
        # otherwise collide and fail to create the second constraint.
        UniqueConstraint(
            "source_entity_id",
            "target_entity_id",
            name="uq_entity_mentions_source_entity_id_target_entity_id",
        ),
        UniqueConstraint(
            "source_entity_id",
            "unresolved_name",
            name="uq_entity_mentions_source_entity_id_unresolved_name",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    source_entity_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("entities.id", ondelete="CASCADE"), index=True
    )
    # CASCADE is a backstop only: delete_entity converts inbound mentions to
    # unresolved rows first (wikilinks.unresolve_inbound_mentions), so the
    # link survives the delete as unresolved prose and is re-adopted if an
    # entity of that name reappears.
    target_entity_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("entities.id", ondelete="CASCADE"), index=True, default=None
    )
    unresolved_name: Mapped[str | None] = mapped_column(Text, default=None)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

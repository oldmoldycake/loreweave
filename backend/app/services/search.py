import uuid

from sqlalchemy import cast, desc, func, literal, select
from sqlalchemy.dialects.postgresql import REGCONFIG
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Entity

_ENGLISH = cast(literal("english"), REGCONFIG)
# « » markers survive JSON and are rendered as <mark> by the frontend without
# ever injecting HTML from user content.
_HEADLINE_OPTS = "StartSel=«, StopSel=», MaxWords=30, MinWords=10, ShortWord=2"


async def search_entities(
    db: AsyncSession, world_id: uuid.UUID, q: str, *, limit: int = 20
) -> list[dict]:
    tsq = func.websearch_to_tsquery(_ENGLISH, q)
    document = func.concat_ws(" ", Entity.name, Entity.summary, Entity.body)
    stmt = (
        select(
            Entity.id,
            Entity.name,
            Entity.slug,
            Entity.entity_type_id,
            func.ts_rank(Entity.search_tsv, tsq).label("rank"),
            func.ts_headline(_ENGLISH, document, tsq, _HEADLINE_OPTS).label("snippet"),
        )
        .where(Entity.world_id == world_id, Entity.search_tsv.op("@@")(tsq))
        .order_by(desc("rank"), Entity.name)
        .limit(limit)
    )
    return [dict(row._mapping) for row in (await db.execute(stmt)).all()]

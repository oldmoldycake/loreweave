import re
import uuid

from sqlalchemy import cast, desc, func, literal, or_, select
from sqlalchemy.dialects.postgresql import REGCONFIG
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Entity

_ENGLISH = cast(literal("english"), REGCONFIG)
# « » markers survive JSON and are rendered as <mark> by the frontend without
# ever injecting HTML from user content.
_HEADLINE_OPTS = "StartSel=«, StopSel=», MaxWords=30, MinWords=10, ShortWord=2"
_WORD_RE = re.compile(r"[\w']+", re.UNICODE)


def _prefix_expression(q: str) -> str | None:
    """`to_tsquery` input where the final term is a prefix match.

    'the ash' → "the & ash:*" — Postgres drops the stopword itself. Returns
    None when the query has no lexable words (punctuation-only input, or
    input that lexes to only apostrophes). Leading/trailing apostrophes are
    stripped from each token first — `to_tsquery` treats a leading `'` as
    opening a quoted lexeme, so tokens like `'` or `''` are invalid tsquery
    source and would otherwise raise a syntax error; internal apostrophes
    (don't) are left intact.
    """
    terms = [t.strip("'") for t in _WORD_RE.findall(q)]
    terms = [t for t in terms if t]
    if not terms:
        return None
    terms[-1] = terms[-1] + ":*"
    return " & ".join(terms)


def _ilike_pattern(q: str) -> str:
    escaped = q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


async def search_entities(
    db: AsyncSession, world_id: uuid.UUID, q: str, *, limit: int = 20, public_only: bool = False
) -> list[dict]:
    web_tsq = func.websearch_to_tsquery(_ENGLISH, q)
    prefix_src = _prefix_expression(q)
    match = Entity.search_tsv.op("@@")(web_tsq)
    rank = func.ts_rank(Entity.search_tsv, web_tsq)
    headline_tsq = web_tsq
    if prefix_src is not None:
        prefix_tsq = func.to_tsquery(_ENGLISH, prefix_src)
        match = or_(match, Entity.search_tsv.op("@@")(prefix_tsq))
        rank = func.greatest(rank, func.ts_rank(Entity.search_tsv, prefix_tsq))
        headline_tsq = prefix_tsq
    name_hit = Entity.name.ilike(_ilike_pattern(q))
    document = func.concat_ws(" ", Entity.name, Entity.summary, Entity.body)
    stmt = (
        select(
            Entity.id,
            Entity.name,
            Entity.slug,
            Entity.entity_type_id,
            rank.label("rank"),
            func.ts_headline(_ENGLISH, document, headline_tsq, _HEADLINE_OPTS).label("snippet"),
        )
        .where(Entity.world_id == world_id, match)
        .order_by(desc(name_hit), desc("rank"), Entity.name)
        .limit(limit)
    )
    if public_only:
        stmt = stmt.where(Entity.hidden_from_public.is_(False))
    return [dict(row._mapping) for row in (await db.execute(stmt)).all()]

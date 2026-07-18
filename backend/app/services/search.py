import re
import uuid

from sqlalchemy import Text, bindparam, cast, desc, func, literal, or_, select
from sqlalchemy.dialects.postgresql import ARRAY, REGCONFIG
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Entity
from app.services.wikilinks import WIKILINK_RE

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


def _strip_hidden_wikilinks(text: str, hidden_names_lower: set[str]) -> str:
    """Remove whole wikilink spans (`[[Target]]` / `[[Target|label]]`) that
    reference a hidden entity's name (case-insensitively, matching
    `wikilinks.resolve_name`'s own comparison). A visible entity's snippet
    must never quote a hidden entity's name through its own prose, even
    though the raw wikilink text is legitimately part of that visible
    entity's stored body."""

    def _replace(match: re.Match[str]) -> str:
        target = match.group(1).strip().lower()
        return "" if target in hidden_names_lower else match.group(0)

    return WIKILINK_RE.sub(_replace, text)


async def _sanitized_headlines(db: AsyncSession, docs: list[str], headline_tsq) -> list[str]:
    """Batch `ts_headline` over already-sanitized documents in one extra
    round trip (rather than one query per row) — WITH ORDINALITY preserves
    `docs` order so results zip straight back onto the caller's rows."""
    unnested = (
        func.unnest(bindparam("docs", value=docs, type_=ARRAY(Text())))
        .table_valued("doc", with_ordinality="ord")
        .render_derived()
    )
    stmt = (
        select(func.ts_headline(_ENGLISH, unnested.c.doc, headline_tsq, _HEADLINE_OPTS))
        .select_from(unnested)
        .order_by(unnested.c.ord)
    )
    return [row[0] for row in (await db.execute(stmt)).all()]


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

    # Matching/ranking always run against the raw tsvector — no text from it
    # ever ships, so a hidden entity's name embedded in a visible entity's
    # tsvector is harmless there. Only the SNIPPET text is public-facing;
    # when the world has any hidden entities, sanitize the snippet source
    # document before computing headlines so a visible entity's WIKILINKED
    # prose can never surface a hidden entity's name through its own
    # snippet. This lookup runs unconditionally whenever public_only=True
    # (not gated further), so public-mode search is always at least one
    # query more than private mode: 2 queries total when the world has no
    # hidden entities (this lookup + the fast-path select below), 3 when it
    # has any (this lookup + the row select + _sanitized_headlines). Private
    # mode never runs it — 1 query, byte-identical to before this fix.
    #
    # Residual vectors, accepted by design (not bugs — see controller
    # adjudication, task-4-report.md "Fix wave 2"):
    #   (a) Plain-prose, non-bracketed mentions of a hidden entity's name in
    #       a visible entity's summary/body are NOT redacted and WILL still
    #       appear in public snippets. Only `[[Target]]`/`[[Target|label]]`
    #       wikilink spans are machine-recognizable references we can
    #       reliably find and strip; free-text prose isn't, and the public
    #       entity-DETAIL page already ships that same author-controlled
    #       prose verbatim (search snippets are just a shorter view onto
    #       content that's already public elsewhere). Redacting arbitrary
    #       substrings here would be inconsistent with the detail page and
    #       would over-redact common words if a hidden entity happened to
    #       be named e.g. "The King".
    #   (b) Redaction keys on the hidden entity's NAME STRING, lowercased —
    #       not its id. A visible entity that happens to share a hidden
    #       entity's name (case-insensitively) has ITS OWN legitimate
    #       `[[SharedName]]` links over-redacted from snippets too, since
    #       `_strip_hidden_wikilinks` can't tell which entity a bare name
    #       string was meant to resolve to. Always over-redaction, never
    #       under-redaction — the safe direction for a privacy boundary.
    hidden_names: list[str] = []
    if public_only:
        hidden_names = list(
            (
                await db.scalars(
                    select(Entity.name).where(
                        Entity.world_id == world_id, Entity.hidden_from_public.is_(True)
                    )
                )
            ).all()
        )

    if not hidden_names:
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

    stmt = (
        select(
            Entity.id,
            Entity.name,
            Entity.slug,
            Entity.entity_type_id,
            rank.label("rank"),
            Entity.summary,
            Entity.body,
        )
        .where(Entity.world_id == world_id, match, Entity.hidden_from_public.is_(False))
        .order_by(desc(name_hit), desc("rank"), Entity.name)
        .limit(limit)
    )
    rows = (await db.execute(stmt)).all()
    if not rows:
        return []
    hidden_lower = {n.lower() for n in hidden_names}
    docs = [_strip_hidden_wikilinks(f"{r.name} {r.summary} {r.body}", hidden_lower) for r in rows]
    snippets = await _sanitized_headlines(db, docs, headline_tsq)
    return [
        {
            "id": r.id,
            "name": r.name,
            "slug": r.slug,
            "entity_type_id": r.entity_type_id,
            "rank": r.rank,
            "snippet": snippet,
        }
        for r, snippet in zip(rows, snippets, strict=True)
    ]

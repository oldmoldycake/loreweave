import re
import uuid

from sqlalchemy import Text, bindparam, cast, desc, func, literal, or_, select, union_all
from sqlalchemy.dialects.postgresql import ARRAY, REGCONFIG
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Entity
from app.services.wikilinks import WIKILINK_RE

_ENGLISH = cast(literal("english"), REGCONFIG)
# « » markers survive JSON and are rendered as <mark> by the frontend without
# ever injecting HTML from user content.
_HEADLINE_OPTS = "StartSel=«, StopSel=», MaxWords=30, MinWords=10, ShortWord=2"
_WORD_RE = re.compile(r"[\w']+", re.UNICODE)
# A quote, or a minus that starts a word: syntax that only
# `websearch_to_tsquery` understands. The hyphen in "Al-Rashid" isn't one.
_OPERATOR_RE = re.compile(r'"|(?<!\S)-\w')
# A dash between two words: `websearch_to_tsquery` would exclude the second.
_LONE_MINUS_RE = re.compile(r"(?<!\S)-+(?!\S)")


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


def _name_term(q: str) -> str:
    """The text that names are compared with: the query without extra
    whitespace, and without the quotes when one pair wraps all of it. The
    second of them may still be to come."""
    term = " ".join(q.split())
    quotes = term.count('"')
    if term.startswith('"') and (quotes == 1 or (quotes == 2 and term.endswith('"'))):
        term = term.strip('"').strip()
    return term


def _escape_like(text: str) -> str:
    """So that `%`, `_` and `\\` in a LIKE pattern match themselves."""
    return text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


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
    term = _name_term(q)
    if not term:
        return []
    web_tsq = func.websearch_to_tsquery(_ENGLISH, _LONE_MINUS_RE.sub(" ", q))
    prefix_src = None if _OPERATOR_RE.search(q) else _prefix_expression(q)
    text_match = Entity.search_tsv.op("@@")(web_tsq)
    rank = func.ts_rank(Entity.search_tsv, web_tsq)
    headline_tsq = web_tsq
    if prefix_src is not None:
        prefix_tsq = func.to_tsquery(_ENGLISH, prefix_src)
        text_match = or_(text_match, Entity.search_tsv.op("@@")(prefix_tsq))
        rank = func.greatest(rank, func.ts_rank(Entity.search_tsv, prefix_tsq))
        headline_tsq = prefix_tsq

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
    # mode never runs it: 1 query.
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

    # An entity matches by its text or by any part of its name. Names need
    # their own test: the full-text index stems words and drops stop words, so
    # it can't find "Will" or half a word. The two are a union, not one OR-ed
    # WHERE, so that the text test can use its index and only its hits have
    # their (large) `search_tsv` read. Grouping gives one row per entity, and
    # keeps the planner from testing the text of one entity after another.
    scope = [Entity.world_id == world_id]
    if public_only:
        scope.append(Entity.hidden_from_public.is_(False))
    literal_term = _escape_like(term)
    name_contains = Entity.name.ilike(f"%{literal_term}%")
    hits = union_all(
        select(Entity.id, Entity.name, rank.label("rank")).where(*scope, text_match),
        select(Entity.id, Entity.name, literal(0).label("rank")).where(*scope, name_contains),
    ).subquery()
    candidates = select(
        hits.c.id,
        hits.c.name,
        hits.c.name.ilike(literal_term).label("exact"),
        hits.c.name.ilike(f"{literal_term}%").label("starts"),
        hits.c.name.ilike(f"%{literal_term}%").label("contains"),
        func.max(hits.c.rank).label("rank"),
    ).group_by(hits.c.id, hits.c.name)
    # Picked before any snippet is made, so that only the rows returned pay
    # for `ts_headline`.
    top = candidates.order_by(
        desc("exact"), desc("starts"), desc("contains"), desc("rank"), hits.c.name, hits.c.id
    )
    top = top.limit(limit).subquery()
    columns = (Entity.id, Entity.name, Entity.slug, Entity.entity_type_id, top.c.rank)
    # A join keeps no order, so it's given again.
    best_first = (
        desc(top.c.exact),
        desc(top.c.starts),
        desc(top.c.contains),
        desc(top.c.rank),
        Entity.name,
        Entity.id,
    )

    if not hidden_names:
        document = func.concat_ws(" ", Entity.name, Entity.summary, Entity.body)
        snippet = func.ts_headline(_ENGLISH, document, headline_tsq, _HEADLINE_OPTS)
        stmt = (
            select(*columns, snippet.label("snippet"))
            .join(top, top.c.id == Entity.id)
            .order_by(*best_first)
        )
        return [dict(row._mapping) for row in (await db.execute(stmt)).all()]

    stmt = (
        select(*columns, Entity.summary, Entity.body)
        .join(top, top.c.id == Entity.id)
        .order_by(*best_first)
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

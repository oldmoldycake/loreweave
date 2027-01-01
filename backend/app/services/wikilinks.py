import re
import uuid
from collections.abc import Collection, Iterable, Iterator

from sqlalchemy import Row, Text, bindparam, delete, func, insert, select
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Entity, EntityMention

# [[Target]] or [[Target|display]]. Targets may not contain brackets or
# pipes; the display part may contain pipes. Code fences/spans are NOT
# excluded — a [[link]] in a code block is still indexed (known
# simplification, mirrored by the frontend renderer). The extra + is for a
# long text after a [[ that nobody closes: it's looked through only once.
WIKILINK_RE = re.compile(r"\[\[([^\[\]|]++)(?:\|([^\[\]]*+))?+\]\]")
# The target alone, of a link that may not be closed.
_TARGET_RE = re.compile(r"\[\[([^\[\]|]*+)")


# Entity names cap at String(200) (app/models/entity.py), so a target
# longer than that could never resolve — and letting it through would push
# an oversized value into EntityMention.unresolved_name, which sits under a
# btree unique constraint that 500s once a single index tuple exceeds
# Postgres's row-size limit. Skip it during parsing instead.
MAX_TARGET_LENGTH = 200


# What JS's trim() takes off, which decides in the frontend whether a link has
# a display text. Unlike in `_target_name`, no union: one that only Python
# finds empty would be replaced by the target's name.
_JS_WHITESPACE = (
    "\t\n\v\f\r \xa0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006"
    "\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"
)

# Where a backslash keeps Markdown from starting a list, a heading, a quote or
# a block of HTML. An address in <> is none of them: no tag has : or @ in its
# name.
_BLOCK_MARK = re.compile(
    r"^(?:\d{1,9}(?=[.)](?:\s|$))"
    r"|(?=(?:#{1,6}|[-+*])(?:\s|$)|>|<(?![a-zA-Z0-9][\w.+-]*+[:@])))"
)

# A text of nothing but one of these, such as *** or - - -, is a line, the
# underlining of a heading or a fence, and two such texts are emphasis.
_MARKS = "*_~`=#+-"

# How many links inside one another `text_for_visitors` takes apart. People
# write one or two, and each costs another look at the whole text.
_MAX_NESTED = 10

# How many characters and how many [[ of its texts one public page or search reads.
# That's about 170,000 words, and more links than people write. Each character takes
# time, and each link can cost a look-up and a part of the answer.
MAX_PUBLIC_LENGTH = 1_000_000
MAX_PUBLIC_LINKS = 5_000


def _target_name(target: str) -> str:
    # \s plus U+FEFF (BOM/ZWNBSP): JS's \s matches BOM but Python's does not,
    # and the frontend collapses whitespace with its own \s-based regex against
    # the same entity names (wikilinkText.ts) — union the two so a target with
    # a stray BOM normalizes identically on both sides of the resolver. Uses an
    # escape sequence rather than the raw character so the source file holds
    # only printable ASCII.
    return " ".join(target.replace("\ufeff", " ").split())


def parse_wikilinks(body: str) -> list[str]:
    """Distinct link targets in order of first appearance, with internal
    whitespace collapsed to single spaces.

    Normalizing matters because the target is matched against Entity.name:
    a double space typed in the editor, or a newline the target pattern
    happily spans when a formatter wraps a long line, would otherwise fork
    into a target that can never resolve — silently and permanently."""
    seen: dict[str, None] = {}
    for match in WIKILINK_RE.finditer(body):
        target = _target_name(match.group(1))
        if target and len(target) <= MAX_TARGET_LENGTH:
            seen.setdefault(target, None)
    return list(seen)


def limit_texts(texts: Iterable[str]) -> Iterator[tuple[str, bool]]:
    """Each text up to where it and those before it have more than MAX_PUBLIC_LENGTH
    characters or MAX_PUBLIC_LINKS [[, and whether that cut it."""
    length_left, links_left = MAX_PUBLIC_LENGTH, MAX_PUBLIC_LINKS
    for text in texts:
        start = text[:length_left]
        length_left -= len(start)
        links = start.count("[[")
        if links > links_left:
            start = "[[".join(start.split("[[", links_left + 1)[:-1])
        links_left = max(links_left - links, 0)
        yield start, len(start) < len(text)


def text_for_visitors(
    text: str, visible: Collection[str], *, drop_bare: bool = False, cut: bool = False
) -> str:
    """The text with only the links whose target, as `parse_wikilinks` gives it,
    is in `visible`. Any other becomes what WikiLinkMarkdown shows for it: its
    display text, or the name if it has none.

    That holds for a link in a display text and for the one around it, which
    only then has the form of a link: [[A|a friend of [[B]]]].

    `drop_bare` is for search snippets, which are shown as typed instead of
    rendered: a link without display text leaves nothing behind.

    `cut` says that the text went on after this. A link that is still open at the
    end is left out then: without its ]] it would stay as typed, name included."""

    def for_visitors(match: re.Match[str]) -> str:
        name = _target_name(match.group(1))
        if name in visible:
            return f"\0({match.group(0)[2:-2]}\0)"
        if not name or "\0" in name:
            return f"[\0{match.group(0)[1:]}"  # no link, and not to be found again
        shown = (match.group(2) or "").strip(_JS_WHITESPACE)
        if drop_bare:
            return shown
        ends_number = match.string.startswith((".", ")"), match.end())
        return _without_markup(shown or name, ends_number=ends_number)

    # The brackets of links that stay are put aside, as \0( and \0), so that what
    # is around such a link can be seen as one too. Postgres stores no \0.
    text = text.replace("\0", "")
    for _ in range(_MAX_NESTED):
        before, text = text, WIKILINK_RE.sub(for_visitors, text)
        if text == before:
            break
    else:
        # With a bracket in it, what's around these is no link, and stays as typed.
        text = WIKILINK_RE.sub(lambda match: "[]" + for_visitors(match), text)
    if cut:
        # The first that can be open: another [[ may be in its display text. What
        # has a link in its target, or one too long for a name, is none itself.
        for match in _TARGET_RE.finditer(text, text.rfind("]]") + 1):
            target = match.group(1)
            if "\0" not in target and len(_target_name(target)) <= MAX_TARGET_LENGTH:
                text = text[: match.start()]
                break
    return text.replace("\0(", "[[").replace("\0)", "]]").replace("\0", "")


def _without_markup(shown: str, *, ends_number: bool) -> str:
    """Keeps the text of a former link from being Markdown that it couldn't be
    in there. `ends_number`: a "." or ")" follows, which makes a number at the
    start of a line the first of a list. Doing it twice changes nothing."""
    mark = shown[0]
    if mark in _MARKS and not shown.replace(mark, "").strip():
        return shown.replace(mark, "\\" + mark)
    if ends_number and shown.isdecimal():
        return shown + "\\"
    return _BLOCK_MARK.sub(r"\g<0>\\", shown)


async def resolve_name(db: AsyncSession, world_id: uuid.UUID, name: str) -> Entity | None:
    """Case-insensitive match against entity names in the world; an
    exact-case match wins ties, otherwise the lowest slug does."""
    candidates = (
        await db.scalars(
            select(Entity)
            .where(
                Entity.world_id == world_id,
                func.lower(Entity.name) == name.lower(),
            )
            .order_by(Entity.slug)
        )
    ).all()
    if not candidates:
        return None
    for entity in candidates:
        if entity.name == name:
            return entity
    return candidates[0]


async def resolve_names(
    db: AsyncSession, world_id: uuid.UUID, names: Collection[str], *, public_only: bool = False
) -> dict[str, uuid.UUID]:
    """The entity that each of the names leads to, in one query. Same choice as
    `resolve_name`; a name that leads nowhere is left out. With `public_only`,
    so is one that leads to a hidden entity, even if a visible one shares it.

    Postgres lowercases both sides: Python has another lowercase for some
    letters, such as İ and the Σ at the end of a word."""
    if not names:
        return {}
    wanted = (
        func.unnest(bindparam("names", value=list(names), type_=ARRAY(Text())))
        .table_valued("name")
        .render_derived(name="wanted")
    )
    found = (
        select(wanted.c.name, Entity.id, Entity.hidden_from_public)
        .distinct(wanted.c.name)
        .join(Entity, func.lower(Entity.name) == func.lower(wanted.c.name))
        .where(Entity.world_id == world_id)
        .order_by(wanted.c.name, (Entity.name == wanted.c.name).desc(), Entity.slug)
        .subquery()
    )
    query = select(found.c.name, found.c.id)
    if public_only:
        query = query.where(found.c.hidden_from_public.is_(False))
    return dict((await db.execute(query)).all())


async def rebuild_mentions(db: AsyncSession, entity: Entity) -> None:
    """Re-derive the entity's outgoing mentions from its body. Adds to the
    session and flushes; caller owns the commit. Self-mentions are skipped;
    two spellings resolving to the same target collapse to one row."""
    await db.execute(delete(EntityMention).where(EntityMention.source_entity_id == entity.id))
    resolved_ids: set[uuid.UUID] = set()
    unresolved: set[str] = set()
    for name in parse_wikilinks(entity.body):
        target = await resolve_name(db, entity.world_id, name)
        if target is None:
            unresolved.add(name)
        elif target.id != entity.id:
            resolved_ids.add(target.id)
    for target_id in resolved_ids:
        db.add(EntityMention(source_entity_id=entity.id, target_entity_id=target_id))
    for name in sorted(unresolved):
        db.add(EntityMention(source_entity_id=entity.id, unresolved_name=name))
    await db.flush()


async def index_new_world(db: AsyncSession, world_id: uuid.UUID) -> None:
    """rebuild_mentions for every entity of a world that was just filled, with
    one query for all of them instead of one per link. Caller commits."""
    rows = (
        await db.execute(
            select(Entity.id, Entity.name, func.lower(Entity.name), Entity.body)
            .where(Entity.world_id == world_id)
            .order_by(Entity.slug)
        )
    ).all()
    # Same choice as resolve_name: the exact name first, then the lowest slug.
    by_name: dict[str, uuid.UUID] = {}
    by_lowercase: dict[str, uuid.UUID] = {}
    for entity_id, name, lowercase, _ in rows:
        by_name.setdefault(name, entity_id)
        by_lowercase.setdefault(lowercase, entity_id)
    mentions: list[dict] = []
    for source_id, _, _, body in rows:
        found: dict[tuple, None] = {}  # two spellings of one target count once
        for name in parse_wikilinks(body):
            target_id = by_name.get(name) or by_lowercase.get(name.lower())
            if target_id != source_id:
                found[target_id, None if target_id else name] = None
        mentions += [
            {"source_entity_id": source_id, "target_entity_id": t, "unresolved_name": n}
            for t, n in found
        ]
    if mentions:
        await db.execute(insert(EntityMention), mentions)


async def adopt_unresolved_mentions(db: AsyncSession, entity: Entity) -> None:
    """On entity CREATE and RENAME: unresolved mentions matching the (new)
    name, case-insensitively, re-resolve to it. Flushes; caller commits."""
    mentions = (
        await db.scalars(
            select(EntityMention)
            .join(Entity, EntityMention.source_entity_id == Entity.id)
            .where(
                Entity.world_id == entity.world_id,
                EntityMention.unresolved_name.is_not(None),
                func.lower(EntityMention.unresolved_name) == entity.name.lower(),
            )
        )
    ).all()
    already_linked = set(
        (
            await db.scalars(
                select(EntityMention.source_entity_id).where(
                    EntityMention.target_entity_id == entity.id
                )
            )
        ).all()
    )
    for mention in mentions:
        if mention.source_entity_id == entity.id or mention.source_entity_id in already_linked:
            # Resolved row for this pair already exists (or it would be a
            # self-mention) — dropping the unresolved row is enough.
            await db.delete(mention)
        else:
            mention.target_entity_id = entity.id
            mention.unresolved_name = None
            already_linked.add(mention.source_entity_id)
    await db.flush()


async def list_links(db: AsyncSession, entity_id: uuid.UUID) -> tuple[list[Entity], list[str]]:
    """(resolved target entities ordered by name, unresolved names sorted)."""
    resolved = (
        await db.scalars(
            select(Entity)
            .join(EntityMention, EntityMention.target_entity_id == Entity.id)
            .where(EntityMention.source_entity_id == entity_id)
            .order_by(Entity.name)
        )
    ).all()
    unresolved = (
        await db.scalars(
            select(EntityMention.unresolved_name)
            .where(
                EntityMention.source_entity_id == entity_id,
                EntityMention.unresolved_name.is_not(None),
            )
            .order_by(EntityMention.unresolved_name)
        )
    ).all()
    return list(resolved), list(unresolved)


async def list_backlinks(
    db: AsyncSession, entity_id: uuid.UUID, *, public_only: bool = False, limit: int = 500
) -> list[Row]:
    """'Referenced by': source entities whose prose mentions this one, by
    name. Only what a link or a card shows, never the texts: a hub page can
    have thousands of these. The frontend calls a list of `limit` cut off, so
    its BACKLINKS_LIMIT must be the same."""
    query = (
        select(Entity.id, Entity.name, Entity.slug, Entity.entity_type_id, Entity.summary)
        .join(EntityMention, EntityMention.source_entity_id == Entity.id)
        .where(EntityMention.target_entity_id == entity_id)
        # The id decides which of two equal names makes the cut.
        .order_by(Entity.name, Entity.id)
        .limit(limit)
    )
    if public_only:
        query = query.where(Entity.hidden_from_public.is_(False))
    return list((await db.execute(query)).all())


async def redrive_backlink_sources(db: AsyncSession, entity: Entity) -> None:
    """Rebuild outgoing mentions for every entity currently pointing AT this
    one. Flushes; caller commits.

    Called on rename. A resolved EntityMention persists only (source, target)
    — never the `[[link text]]` that produced it — so there is no way to tell
    which mentions named the old spelling without re-parsing each source body.
    Bounded by the backlink count, on an operation that is rare by nature.

    Must run BEFORE adopt_unresolved_mentions: this pass turns stale links
    into unresolved rows, and that pass then claims any that name the entity's
    NEW spelling."""
    sources = (
        await db.scalars(
            select(Entity)
            .join(EntityMention, EntityMention.source_entity_id == Entity.id)
            .where(EntityMention.target_entity_id == entity.id)
        )
    ).all()
    for source in sources:
        if source.id != entity.id:
            await rebuild_mentions(db, source)
    await db.flush()


async def unresolve_inbound_mentions(db: AsyncSession, entity: Entity) -> None:
    """Turn resolved mentions of `entity` back into unresolved rows carrying
    its name. Call BEFORE deleting it; flushes, caller commits.

    The target FK is ON DELETE CASCADE, so without this the rows vanish
    outright and the links become unrecoverable: adopt_unresolved_mentions
    only ever scans rows with a non-null unresolved_name, so re-creating an
    entity of the same name would not re-adopt them.

    ON DELETE SET NULL is not an option — the resolved_xor_unresolved CHECK
    demands exactly one of the two columns be set, so the target and the name
    have to move in the same statement."""
    mentions = (
        await db.scalars(select(EntityMention).where(EntityMention.target_entity_id == entity.id))
    ).all()
    for mention in mentions:
        mention.target_entity_id = None
        mention.unresolved_name = entity.name
    await db.flush()

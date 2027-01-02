"""Public read-only response shapes. Allowlists only — never reuse or
subclass private schemas here; anything not listed does not ship.

`dev_notes` and any member/invitation data must never appear anywhere in
this module."""

import uuid
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict

from app.schemas.dates import DatesOut
from app.schemas.world import Mood


class PublicTypeOut(BaseModel):
    id: uuid.UUID
    key: str
    name: str
    icon: str
    color: str


class PublicEntityCard(BaseModel):
    id: uuid.UUID
    slug: str
    name: str
    summary: str
    entity_type_id: uuid.UUID
    tags: list[str]
    portrait_media_id: uuid.UUID | None = None


class PublicEraOut(BaseModel):
    id: uuid.UUID
    position: int
    name: str
    abbreviation: str
    year_count: int | None
    counts_backward: bool


class PublicMonthOut(BaseModel):
    id: uuid.UUID
    position: int
    name: str
    day_count: int
    is_intercalary: bool


class PublicLeapRuleOut(BaseModel):
    every_n_years: int
    month_index: int
    day_delta: int


class PublicCalendarOut(BaseModel):
    """The active calendar's display definition — same fields the private
    calendars GET feeds the frontend engine, minus CRUD metadata (the
    calendar's own row id and its is_active flag: neither means anything
    once there is only ever one calendar on the public surface)."""

    name: str
    description: str
    anchor_day_offset: int
    epoch_weekday: int
    eras: list[PublicEraOut]
    months: list[PublicMonthOut]
    weekdays: list[str]
    leap_rules: list[PublicLeapRuleOut]


class PublicWorldOut(BaseModel):
    name: str
    slug: str
    description: str
    mood: Mood
    entity_count: int
    types: list[PublicTypeOut]
    tags: list[str]
    calendar: PublicCalendarOut | None = None
    # Additive cover exposure: the pipeline STATUS (pending/ready/failed or
    # None) and the version for the image's address only, never the storage
    # keys. The public frontend fetches the image via
    # /public/{slug}/cover[/thumb]; a published world's cover is public.
    cover_status: str | None = None
    cover_version: str | None


class PublicEntityListPage(BaseModel):
    items: list[PublicEntityCard]
    total: int
    limit: int
    offset: int


class PublicLinkOut(BaseModel):
    """Where a wikilink in the body or a markdown field leads. `name` is its
    target as written there, without extra whitespace. What leads nowhere, or
    to a hidden entity, is no link in those texts and isn't listed."""

    name: str
    slug: str


class PublicCustomFieldOut(BaseModel):
    label: str
    field_type: str
    value: Any


class PublicRelationshipOut(BaseModel):
    label: str
    direction: Literal["forward", "inverse"]
    other: PublicEntityCard
    start_era_id: uuid.UUID | None
    start_year: int | None
    start_month: int | None
    start_day: int | None
    end_era_id: uuid.UUID | None
    end_year: int | None
    end_month: int | None
    end_day: int | None
    note: str
    weight: int | None


class PublicMediaOut(BaseModel):
    id: uuid.UUID
    media_role: str
    thumb_status: str


class PublicSearchResult(BaseModel):
    """Same row shape as the private `SearchResult` — hand-written here
    rather than imported so a future private-search field addition never
    ships to the public internet without an explicit allowlist edit."""

    id: uuid.UUID
    name: str
    slug: str
    entity_type_id: uuid.UUID
    rank: float
    snippet: str


class PublicGraphNode(BaseModel):
    """Byte-shape copy of the private `GraphNode` (app/schemas/graph.py) —
    the frontend graph canvas consumes both without knowing which it got."""

    id: uuid.UUID
    name: str
    slug: str
    entity_type_id: uuid.UUID
    has_more: bool
    summary: str
    degree: int
    portrait_media_id: uuid.UUID | None
    portrait_thumb_ready: bool


class PublicGraphEdge(BaseModel):
    """Byte-shape copy of the private `GraphEdge`."""

    id: uuid.UUID
    source: uuid.UUID
    target: uuid.UUID
    type_key: str
    label: str  # forward label; reads correctly along source→target
    is_directional: bool


class PublicGraphOut(BaseModel):
    """Byte-shape copy of the private `GraphOut`."""

    root: uuid.UUID
    truncated: bool
    nodes: list[PublicGraphNode]
    edges: list[PublicGraphEdge]


class PublicGraphOverviewOut(BaseModel):
    """The private `GraphOverviewOut` without `mentions`, which visitors
    don't get yet."""

    truncated: bool
    nodes: list[PublicGraphNode]
    edges: list[PublicGraphEdge]


class PublicTimelineEntityRef(BaseModel):
    """Byte-shape copy of the private `EntityRef` (app/schemas/relationship.py),
    used only for the source/target of a public timeline relationship item."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    slug: str
    entity_type_id: uuid.UUID


class PublicTimelineEntityItem(BaseModel):
    """Byte-shape copy of the private `TimelineEntityItem`."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    slug: str
    entity_type_id: uuid.UUID
    summary: str
    start_era_id: uuid.UUID | None
    start_year: int | None
    start_month: int | None
    start_day: int | None
    end_era_id: uuid.UUID | None
    end_year: int | None
    end_month: int | None
    end_day: int | None


class PublicTimelineRelationshipItem(BaseModel):
    """Byte-shape copy of the private `TimelineRelationshipItem`."""

    id: uuid.UUID
    type_key: str
    label: str  # forward label; reads correctly along source→target
    source: PublicTimelineEntityRef
    target: PublicTimelineEntityRef
    note: str
    start_era_id: uuid.UUID | None
    start_year: int | None
    start_month: int | None
    start_day: int | None
    end_era_id: uuid.UUID | None
    end_year: int | None
    end_month: int | None
    end_day: int | None


class PublicTimelineOut(BaseModel):
    """Byte-shape copy of the private `TimelineOut`."""

    entities: list[PublicTimelineEntityItem]
    relationships: list[PublicTimelineRelationshipItem]
    truncated: bool


class PublicMapOut(BaseModel):
    """Hand-written allowlist — no uploader, no storage keys, no filename."""

    id: uuid.UUID
    name: str
    sort_order: int
    image_status: str
    image_version: str | None
    width: int
    height: int
    feature_count: int


class PublicMapFeatureOut(DatesOut):
    """Features surviving the visibility filter only — hand-written allowlist,
    never a subclass of the private MapFeatureOut.

    `target_map_id` stays an id: the public viewer navigates by id and the map
    list already names it. `hidden_from_public` is absent (its value is always
    False here, and echoing the flag would advertise that the concept exists)."""

    id: uuid.UUID
    kind: str
    label: str | None
    geometry: dict[str, Any]
    style: dict[str, Any]
    group_id: uuid.UUID | None
    entity: PublicEntityCard | None
    target_map_id: uuid.UUID | None


class PublicMapGroupOut(BaseModel):
    """The map legend, for groups that are not hidden. Hand-written allowlist —
    `hidden_from_public` is deliberately absent: every group in this response
    is visible by construction, and echoing the flag would tell a visitor the
    concept exists."""

    id: uuid.UUID
    name: str
    color: str | None
    fill: str
    sort_order: int


class PublicEntityOut(BaseModel):
    id: uuid.UUID
    slug: str
    name: str
    summary: str
    body: str
    entity_type_id: uuid.UUID
    tags: list[str]
    start_era_id: uuid.UUID | None
    start_year: int | None
    start_month: int | None
    start_day: int | None
    end_era_id: uuid.UUID | None
    end_year: int | None
    end_month: int | None
    end_day: int | None
    custom_fields: list[PublicCustomFieldOut]
    relationships: list[PublicRelationshipOut]
    relationships_truncated: bool
    backlinks: list[PublicEntityCard]
    links: list[PublicLinkOut]
    media: list[PublicMediaOut]

"""Public read-only response shapes. Allowlists only — never reuse or
subclass private schemas here; anything not listed does not ship.

`dev_notes` and any member/invitation data must never appear anywhere in
this module."""

import uuid
from typing import Any, Literal

from pydantic import BaseModel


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
    entity_count: int
    types: list[PublicTypeOut]
    tags: list[str]
    calendar: PublicCalendarOut | None = None


class PublicEntityListPage(BaseModel):
    items: list[PublicEntityCard]
    total: int
    limit: int
    offset: int


class PublicLinkOut(BaseModel):
    name: str
    slug: str | None = None


class PublicCustomFieldOut(BaseModel):
    label: str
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
    backlinks: list[PublicEntityCard]
    links: list[PublicLinkOut]
    media: list[PublicMediaOut]

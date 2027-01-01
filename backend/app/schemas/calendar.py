import uuid
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.lists import FailFastList
from app.services.calendars import MAX_LEAP_RULES

# The TS engine twin (frontend/src/features/calendars/engine.ts) reads this as
# a JS number, so anything past 2^53-1 is silently rounded by JSON.parse and
# the two engines diverge by a day. Bound it where the twin can still be exact.
JS_MAX_SAFE_INTEGER = 9_007_199_254_740_991

# Far more than a calendar needs. World files are held to the same limits.
MAX_ERAS = 100
MAX_MONTHS = 400


class EraIn(BaseModel):
    # id present on PATCH = keep (and update) the existing era row; absent =
    # new era. Stored dates reference eras by id, so ids must survive edits.
    id: uuid.UUID | None = None
    name: str = Field(min_length=1, max_length=100)
    abbreviation: str = Field(min_length=1, max_length=20)
    year_count: int | None = Field(default=None, ge=1)
    counts_backward: bool = False


class Month(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    day_count: int = Field(ge=1)
    is_intercalary: bool = False


class MonthIn(Month):
    # As for eras: with an id it's that month, without one a new month. Stored
    # dates have the number of their month, and get the new one if it moves.
    id: uuid.UUID | None = None


class LeapRuleIn(BaseModel):
    every_n_years: int = Field(ge=1)
    month_index: int = Field(ge=0)  # 0-based index into the months list
    day_delta: int


class CalendarPayload(BaseModel):
    """Full nested definition. POST creates from it; PATCH wholesale-replaces
    with it (children diffed in place server-side). List order = position."""

    name: str = Field(min_length=1, max_length=100)
    description: str = ""
    anchor_day_offset: int = Field(default=0, ge=-JS_MAX_SAFE_INTEGER, le=JS_MAX_SAFE_INTEGER)
    epoch_weekday: int = Field(default=0, ge=0)
    eras: FailFastList[EraIn] = Field(min_length=1, max_length=MAX_ERAS)
    months: FailFastList[MonthIn] = Field(min_length=1, max_length=MAX_MONTHS)
    weekdays: FailFastList[Annotated[str, Field(min_length=1, max_length=50)]] = Field(
        default_factory=list, max_length=100
    )
    leap_rules: FailFastList[LeapRuleIn] = Field(default_factory=list, max_length=MAX_LEAP_RULES)


class EraOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    position: int
    name: str
    abbreviation: str
    year_count: int | None
    counts_backward: bool


class MonthOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    position: int
    name: str
    day_count: int
    is_intercalary: bool


class LeapRuleOut(BaseModel):
    every_n_years: int
    month_index: int  # resolved from month_id by the router
    day_delta: int


class CalendarOut(BaseModel):
    id: uuid.UUID
    name: str
    description: str
    anchor_day_offset: int
    epoch_weekday: int
    is_active: bool
    eras: list[EraOut]
    months: list[MonthOut]
    weekdays: list[str]
    leap_rules: list[LeapRuleOut]


class ActivateOut(BaseModel):
    calendar: CalendarOut
    converted_dates: int

import uuid

from pydantic import BaseModel, Field

from app.services.dates import MAX_STORED_YEAR


class DatesIn(BaseModel):
    """An in-world date range, in the world's active calendar. The parts are
    checked together once that's known (calendar_store.require_valid_dates)."""

    start_era_id: uuid.UUID | None = None
    start_year: int | None = Field(default=None, le=MAX_STORED_YEAR)
    start_month: int | None = Field(default=None, ge=1)
    start_day: int | None = Field(default=None, ge=1)
    end_era_id: uuid.UUID | None = None
    end_year: int | None = Field(default=None, le=MAX_STORED_YEAR)
    end_month: int | None = Field(default=None, ge=1)
    end_day: int | None = Field(default=None, ge=1)


class DatesOut(BaseModel):
    start_era_id: uuid.UUID | None
    start_year: int | None
    start_month: int | None
    start_day: int | None
    end_era_id: uuid.UUID | None
    end_year: int | None
    end_month: int | None
    end_day: int | None

from pydantic import BaseModel, Field, field_validator

COLOR_PATTERN = r"^#[0-9a-fA-F]{6}$"


class EntityTypeCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    icon: str = Field(default="box", min_length=1, max_length=50)
    color: str = Field(default="#6366f1", pattern=COLOR_PATTERN)


class EntityTypeUpdate(BaseModel):
    # `key` is deliberately absent: it is an identifier, not a label.
    name: str | None = Field(default=None, min_length=1, max_length=100)
    icon: str | None = Field(default=None, min_length=1, max_length=50)
    color: str | None = Field(default=None, pattern=COLOR_PATTERN)

    @field_validator("name", "icon", "color")
    @classmethod
    def _reject_explicit_null(cls, value: object) -> object:
        if value is None:
            raise ValueError("field may not be null")
        return value

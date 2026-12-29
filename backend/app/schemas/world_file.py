"""What's in the world.json of an exported world (app/services/world_export.py
writes it). It lies in a zip, next to the images it names.

Ids only tie the parts of one file together: an import gives everything a new
one. Values follow the rules of the API, except where the app itself lets a
stored value drift from them. A file it exported must always import again."""

import uuid
from typing import Annotated, Any, Literal

from pydantic import AwareDatetime, BaseModel, Field, StringConstraints

from app.schemas.calendar import CalendarPayload, EraIn
from app.schemas.entity import EntityCreate
from app.schemas.entity_type import EntityTypeCreate
from app.schemas.field import FieldDefinitionCreate
from app.schemas.media import MediaRole
from app.schemas.relationship import RelationshipCreate
from app.schemas.relationship_type import RelationshipTypeCreate
from app.schemas.world_map import MapFeatureCreate, MapFeatureGroupCreate
from app.services.dates import MAX_STORED_YEAR
from app.services.world_export import FORMAT, VERSION

Key = Annotated[str, StringConstraints(pattern=r"^[a-z0-9_-]+$", max_length=50)]


class FileHeader(BaseModel):
    """Read on its own first, so that a file from a newer Loreweave is named
    as such instead of failing on whatever changed."""

    format: Literal[FORMAT]
    version: int = Field(ge=1)


class FileWorld(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: str
    cover: str | None


class FileEra(EraIn):
    id: uuid.UUID


class FileCalendar(CalendarPayload):
    is_active: bool
    eras: list[FileEra] = Field(min_length=1)


class FileField(FieldDefinitionCreate):
    id: uuid.UUID
    key: Key
    sort_order: int


class FileEntityType(EntityTypeCreate):
    id: uuid.UUID
    key: Key
    is_builtin: bool
    sort_order: int
    fields: list[FileField]


class FileImage(BaseModel):
    file: str
    filename: str = Field(max_length=255)
    media_role: MediaRole
    sort_order: int
    created_at: AwareDatetime


class FileEntity(EntityCreate):
    id: uuid.UUID
    slug: str = Field(pattern=r"^[a-z0-9-]+$", max_length=220)
    hidden_from_public: bool
    tags: list[str]
    images: list[FileImage]
    created_at: AwareDatetime
    updated_at: AwareDatetime


class FileRelationshipType(RelationshipTypeCreate):
    id: uuid.UUID
    key: Key
    is_builtin: bool
    sort_order: int


class FileRelationship(RelationshipCreate):
    created_at: AwareDatetime
    updated_at: AwareDatetime


class FileMapGroup(MapFeatureGroupCreate):
    id: uuid.UUID
    created_at: AwareDatetime
    updated_at: AwareDatetime


class FileMapFeature(MapFeatureCreate):
    start_era_id: uuid.UUID | None
    start_year: int | None = Field(le=MAX_STORED_YEAR)
    start_month: int | None = Field(ge=1)
    start_day: int | None = Field(ge=1)
    end_era_id: uuid.UUID | None
    end_year: int | None = Field(le=MAX_STORED_YEAR)
    end_month: int | None = Field(ge=1)
    end_day: int | None = Field(ge=1)
    created_at: AwareDatetime
    updated_at: AwareDatetime


class FileMap(BaseModel):
    id: uuid.UUID
    name: str = Field(min_length=1, max_length=200)
    sort_order: int
    # None if the server it came from had lost the image. The map is still
    # worth having for what's drawn on it.
    file: str | None
    filename: str = Field(max_length=255)
    width: int = Field(ge=1)
    height: int = Field(ge=1)
    features: list[FileMapFeature]
    created_at: AwareDatetime


class WorldFile(FileHeader):
    version: Literal[VERSION]
    world: FileWorld
    calendars: list[FileCalendar]
    entity_types: list[FileEntityType]
    tags: list[str]
    entities: list[FileEntity]
    relationship_types: list[FileRelationshipType]
    relationships: list[FileRelationship]
    map_groups: list[FileMapGroup]
    maps: list[FileMap]

    def image_files(self) -> list[str]:
        """Every image named in here, as often as it's named."""
        entity_images = [image.file for entity in self.entities for image in entity.images]
        named: list[Any] = [self.world.cover, *(m.file for m in self.maps), *entity_images]
        return [file for file in named if file is not None]

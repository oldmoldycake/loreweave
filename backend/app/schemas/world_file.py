"""What's in the world.json of an exported world (app/services/world_export.py
writes it). It lies in a zip, next to the images it names.

Every list stops at its first mistake (FailFastList). Keep it so for new ones.

Ids only tie the parts of one file together: an import gives everything a new
one. Values follow the rules of the API, except where the app itself lets a
stored value drift from them. A file it exported must always import again,
unless it's over one of the server's limits on size."""

import uuid
from typing import Annotated, Any, Literal

from pydantic import AwareDatetime, BaseModel, Field, StringConstraints

from app.schemas.calendar import MAX_ERAS, MAX_MONTHS, CalendarPayload, EraIn, Month
from app.schemas.entity import EntityCreate
from app.schemas.entity_type import EntityTypeCreate
from app.schemas.field import FieldDefinitionCreate
from app.schemas.lists import FailFastList
from app.schemas.media import MediaRole
from app.schemas.relationship import RelationshipCreate
from app.schemas.relationship_type import RelationshipTypeCreate
from app.schemas.world import Mood
from app.schemas.world_map import MapFeatureCreate, MapFeatureGroupCreate
from app.services.world_export import FORMAT

Key = Annotated[str, StringConstraints(pattern=r"^[a-z0-9_-]+$", max_length=50)]


class FileHeader(BaseModel):
    """Read on its own first, so that a file from a newer Loreweave is named
    as such instead of failing on whatever changed."""

    format: Literal[FORMAT]
    version: int = Field(ge=1)


class FileWorld(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    description: str
    # Version 1 files have none.
    mood: Mood = "ember"
    cover: str | None


class FileEra(EraIn):
    id: uuid.UUID


class FileCalendar(CalendarPayload):
    is_active: bool
    eras: FailFastList[FileEra] = Field(min_length=1, max_length=MAX_ERAS)
    # Without ids: nothing in a file refers to a month by one.
    months: FailFastList[Month] = Field(min_length=1, max_length=MAX_MONTHS)


class FileField(FieldDefinitionCreate):
    id: uuid.UUID
    key: Key
    sort_order: int


class FileEntityType(EntityTypeCreate):
    id: uuid.UUID
    key: Key
    is_builtin: bool
    sort_order: int
    fields: FailFastList[FileField]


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
    tags: FailFastList[str]
    images: FailFastList[FileImage]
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
    features: FailFastList[FileMapFeature]
    created_at: AwareDatetime


class WorldFile(FileHeader):
    version: Literal[1, 2]
    world: FileWorld
    calendars: FailFastList[FileCalendar]
    entity_types: FailFastList[FileEntityType]
    tags: FailFastList[str]
    entities: FailFastList[FileEntity]
    relationship_types: FailFastList[FileRelationshipType]
    relationships: FailFastList[FileRelationship]
    map_groups: FailFastList[FileMapGroup]
    maps: FailFastList[FileMap]

    def image_files(self) -> list[str]:
        """Every image named in here, as often as it's named."""
        entity_images = [image.file for entity in self.entities for image in entity.images]
        named: list[Any] = [self.world.cover, *(m.file for m in self.maps), *entity_images]
        return [file for file in named if file is not None]

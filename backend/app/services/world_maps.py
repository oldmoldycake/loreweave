import uuid

from fastapi import HTTPException, status
from sqlalchemy import case, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import MapFeature, MapFeatureGroup, WorldMap
from app.services.map_geometry import KIND_Z_ORDER, geometry_error, style_error
from app.services.media import image_version, open_image

# Maps exclude GIF (animation is meaningless for a map; the rendition
# pipeline re-encodes to WebP). Same declared-type -> extension shape as
# media.ALLOWED_TYPES.
MAP_ALLOWED_TYPES: dict[str, str] = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
}


def image_dimensions(data: bytes) -> tuple[int, int]:
    """(width, height) via header parse — no full decode. Data has already
    passed sanitize_image, so open() cannot fail here in practice."""
    with open_image(data) as img:
        return img.size


def original_key(world_id: uuid.UUID, map_id: uuid.UUID, rev: str, ext: str) -> str:
    return f"worlds/{world_id}/maps/{map_id}/{rev}/original.{ext}"


def map_image_version(world_map: WorldMap) -> str | None:
    """See image_version. None for a map imported without its image."""
    if world_map.size_bytes == 0:
        return None
    return image_version(world_map.object_key, world_map.image_status)


async def get_map_in_world(
    db: AsyncSession, world_id: uuid.UUID, map_id: uuid.UUID
) -> WorldMap | None:
    return await db.scalar(
        select(WorldMap).where(WorldMap.id == map_id, WorldMap.world_id == world_id)
    )


async def next_map_sort_order(db: AsyncSession, world_id: uuid.UUID) -> int:
    highest = await db.scalar(
        select(func.max(WorldMap.sort_order)).where(WorldMap.world_id == world_id)
    )
    return (highest if highest is not None else -1) + 1


async def get_group_in_world(
    db: AsyncSession, world_id: uuid.UUID, group_id: uuid.UUID
) -> MapFeatureGroup | None:
    return await db.scalar(
        select(MapFeatureGroup).where(
            MapFeatureGroup.id == group_id, MapFeatureGroup.world_id == world_id
        )
    )


async def next_group_sort_order(db: AsyncSession, world_id: uuid.UUID) -> int:
    highest = await db.scalar(
        select(func.max(MapFeatureGroup.sort_order)).where(MapFeatureGroup.world_id == world_id)
    )
    return (highest if highest is not None else -1) + 1


async def feature_counts(db: AsyncSession, world_id: uuid.UUID) -> dict[uuid.UUID, int]:
    """map_id -> feature count, ALL kinds (see WorldMapListItem.feature_count)."""
    rows = await db.execute(
        select(MapFeature.map_id, func.count())
        .join(WorldMap, WorldMap.id == MapFeature.map_id)
        .where(WorldMap.world_id == world_id)
        .group_by(MapFeature.map_id)
    )
    return dict(rows.all())


def feature_kind_rank():
    """SQL for the derived kind half of z-order: regions at the back, pins on
    top so they stay clickable. Never stored (spec section 1, Z-order)."""
    return case(*[(MapFeature.kind == k, v) for k, v in KIND_Z_ORDER.items()], else_=99)


def validate_geometry(kind: str, geometry: object) -> None:
    """Service-layer geometry gate. Raises HTTPException 422.

    The Pydantic boundary checks this too, but only on CREATE — a PATCH body
    has no `kind`, and no DB CHECK can cover coordinates inside JSONB, so this
    is the authoritative site."""
    err = geometry_error(kind, geometry)
    if err is not None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, err)


def validate_style(kind: str, style: object) -> None:
    """Service-layer style gate. Raises HTTPException 422."""
    err = style_error(kind, style)
    if err is not None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, err)

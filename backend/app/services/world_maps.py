import io
import uuid

from PIL import Image
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import MapPin, WorldMap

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
    with Image.open(io.BytesIO(data)) as img:
        return img.size


def original_key(world_id: uuid.UUID, map_id: uuid.UUID, rev: str, ext: str) -> str:
    return f"worlds/{world_id}/maps/{map_id}/{rev}/original.{ext}"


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


async def pin_counts(db: AsyncSession, world_id: uuid.UUID) -> dict[uuid.UUID, int]:
    rows = await db.execute(
        select(MapPin.map_id, func.count())
        .join(WorldMap, WorldMap.id == MapPin.map_id)
        .where(WorldMap.world_id == world_id)
        .group_by(MapPin.map_id)
    )
    return dict(rows.all())

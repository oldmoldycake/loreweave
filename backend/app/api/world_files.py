"""Export a world to a file, and import one."""

from datetime import UTC, datetime
from typing import Annotated

import anyio.to_thread
from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from fastapi.responses import StreamingResponse
from pydantic import ValidationError
from pydantic_core import from_json

from app.api.worlds import world_out
from app.core.config import Settings, get_settings
from app.deps import CurrentUser, DbSession, WorldContext, require_world_access, upload_route
from app.schemas.world import WorldOut
from app.schemas.world_file import FileHeader, WorldFile
from app.services import world_export, world_import
from app.services import worlds as worlds_service
from app.services.jobs import Enqueuer
from app.services.world_import import WorldFileError

router = APIRouter(
    prefix="/worlds", tags=["worlds"], route_class=upload_route("world_import_max_bytes")
)

Owner = Annotated[WorldContext, Depends(require_world_access("owner"))]
AppSettings = Annotated[Settings, Depends(get_settings)]


@router.get(
    "/{world_id}/export",
    response_class=StreamingResponse,
    responses={200: {"content": {"application/zip": {}}}},
)
async def export_world(ctx: Owner, db: DbSession) -> StreamingResponse:
    """The whole world in one zip file, hidden entities and dev notes included."""
    # Slugs are plain ASCII, so this can go into a header as it is.
    filename = f"{ctx.world.slug}-{datetime.now(UTC):%Y-%m-%d}.zip"
    return StreamingResponse(
        await world_export.export_world(db, ctx.world),
        media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-store",
        },
    )


# Pydantic's words for a JSON file, where its words for parsed objects differ.
_JSON_MESSAGES = {
    "model_type": "Input should be an object",
    "dict_type": "Input should be an object",
    "list_type": "Input should be a valid array",
}


def _parse(data: bytes) -> WorldFile:
    # Parsed here, once: validating the bytes themselves, every mistake would
    # keep its own copy of what it's about, such as the whole file for each
    # part that's missing.
    try:
        content = from_json(data)
        header = FileHeader.model_validate(content)
    except ValueError:  # not JSON, or not the header of a world file
        raise WorldFileError("This isn't a world exported from Loreweave") from None
    if header.version > world_export.VERSION:
        raise WorldFileError(
            "This file was made by a newer version of Loreweave. Update this server first"
        )
    try:
        return WorldFile.model_validate(content)
    except ValidationError as exc:
        error = exc.errors(include_url=False, include_input=False, include_context=False)[0]
        where = ".".join(str(part) for part in error["loc"])
        message = _JSON_MESSAGES.get(error["type"], error["msg"])
        raise WorldFileError(f"The file has a mistake at {where}: {message}") from None


@router.post("/import", status_code=status.HTTP_201_CREATED)
async def import_world(
    user: CurrentUser,
    db: DbSession,
    settings: AppSettings,
    enqueue: Enqueuer,
    file: Annotated[UploadFile, File()],
) -> WorldOut:
    """Makes a new world, owned by the caller, from a file /export wrote."""
    try:
        archive = await anyio.to_thread.run_sync(world_import.open_archive, file.file)
        data = await anyio.to_thread.run_sync(world_import.read_data, archive)
        payload = await anyio.to_thread.run_sync(_parse, data)
        del data
        world_import.check_images(payload, archive, settings.world_import_max_bytes)
        world = await world_import.import_world(db, user, payload, archive, settings, enqueue)
    except WorldFileError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from None
    return world_out(world, "owner", *await worlds_service.world_stats(db, world.id))

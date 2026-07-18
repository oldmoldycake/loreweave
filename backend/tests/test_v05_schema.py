import uuid

import pytest
from sqlalchemy import inspect, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncEngine


async def test_migration_creates_new_tables(database_engine: AsyncEngine) -> None:
    async with database_engine.connect() as conn:
        tables = await conn.run_sync(lambda c: inspect(c).get_table_names())
    assert {"invitations", "media", "identities"} <= set(tables)


async def _user_id(engine: AsyncEngine) -> str:
    user_id = str(uuid.uuid4())
    async with engine.begin() as conn:
        await conn.execute(
            text(
                "INSERT INTO users (id, email, display_name, is_admin) VALUES (:i, :e, 'T', false)"
            ),
            {"i": user_id, "e": f"{user_id}@example.com"},
        )
    return user_id


async def _world_id(engine: AsyncEngine, owner_id: str) -> str:
    world_id = str(uuid.uuid4())
    async with engine.begin() as conn:
        await conn.execute(
            text(
                "INSERT INTO worlds (id, name, slug, description, owner_id)"
                " VALUES (:i, 'W', :s, '', :o)"
            ),
            {"i": world_id, "s": f"w-{world_id[:8]}", "o": owner_id},
        )
    return world_id


async def test_invitation_role_check_rejects_owner(
    database_engine: AsyncEngine,
) -> None:
    owner = await _user_id(database_engine)
    world = await _world_id(database_engine, owner)
    with pytest.raises(IntegrityError):
        async with database_engine.begin() as conn:
            await conn.execute(
                text(
                    "INSERT INTO invitations (id, world_id, email, role,"
                    " token_hash, expires_at, created_by) VALUES"
                    " (gen_random_uuid(), :w, 'x@example.com', 'owner',"
                    "  :h, now() + interval '7 days', :u)"
                ),
                {"w": world, "h": "0" * 64, "u": owner},
            )


async def _entity_id(engine: AsyncEngine, world_id: str) -> str:
    entity_id = str(uuid.uuid4())
    async with engine.begin() as conn:
        type_id = (
            await conn.execute(
                text(
                    "INSERT INTO entity_types (id, world_id, key, name, icon,"
                    " color, is_builtin, sort_order) VALUES"
                    " (gen_random_uuid(), :w, 'person', 'Person', 'user',"
                    "  '#6366f1', true, 0) RETURNING id"
                ),
                {"w": world_id},
            )
        ).scalar_one()
        await conn.execute(
            text(
                # summary/body/dev_notes have Python-side defaults only
                # (no server_default) — raw SQL must supply them.
                "INSERT INTO entities (id, world_id, entity_type_id, name,"
                " slug, summary, body, dev_notes)"
                " VALUES (:i, :w, :t, 'Frodo', :s, '', '', '')"
            ),
            {"i": entity_id, "w": world_id, "t": type_id, "s": f"frodo-{entity_id[:8]}"},
        )
    return entity_id


_MEDIA_SQL = (
    "INSERT INTO media (id, world_id, entity_id, uploader_id, media_role,"
    " sort_order, filename, content_type, size_bytes, object_key,"
    " thumb_status) VALUES (gen_random_uuid(), :w, :e, :u, :r, 0, 'a.png',"
    " 'image/png', 1, :k, :ts)"
)


async def test_media_thumb_status_check(database_engine: AsyncEngine) -> None:
    owner = await _user_id(database_engine)
    world = await _world_id(database_engine, owner)
    entity = await _entity_id(database_engine, world)
    with pytest.raises(IntegrityError):
        async with database_engine.begin() as conn:
            await conn.execute(
                text(_MEDIA_SQL),
                {
                    "w": world,
                    "e": entity,
                    "u": owner,
                    "r": "gallery",
                    "k": str(uuid.uuid4()),
                    "ts": "sideways",
                },
            )


async def test_one_portrait_per_entity_partial_unique(
    database_engine: AsyncEngine,
) -> None:
    owner = await _user_id(database_engine)
    world = await _world_id(database_engine, owner)
    entity = await _entity_id(database_engine, world)
    async with database_engine.begin() as conn:
        await conn.execute(
            text(_MEDIA_SQL),
            {
                "w": world,
                "e": entity,
                "u": owner,
                "r": "portrait",
                "k": str(uuid.uuid4()),
                "ts": "pending",
            },
        )
        # A second gallery row is fine — the index is portrait-only.
        await conn.execute(
            text(_MEDIA_SQL),
            {
                "w": world,
                "e": entity,
                "u": owner,
                "r": "gallery",
                "k": str(uuid.uuid4()),
                "ts": "pending",
            },
        )
    with pytest.raises(IntegrityError):
        async with database_engine.begin() as conn:
            await conn.execute(
                text(_MEDIA_SQL),
                {
                    "w": world,
                    "e": entity,
                    "u": owner,
                    "r": "portrait",
                    "k": str(uuid.uuid4()),
                    "ts": "pending",
                },
            )


async def test_identity_unique_issuer_subject(
    database_engine: AsyncEngine,
) -> None:
    user_a = await _user_id(database_engine)
    user_b = await _user_id(database_engine)
    sql = text(
        "INSERT INTO identities (id, user_id, issuer, subject)"
        " VALUES (gen_random_uuid(), :u, 'https://idp.example', 'sub-1')"
    )
    async with database_engine.begin() as conn:
        await conn.execute(sql, {"u": user_a})
    with pytest.raises(IntegrityError):
        async with database_engine.begin() as conn:
            await conn.execute(sql, {"u": user_b})


def test_empty_smtp_env_means_disabled() -> None:
    from app.core.config import Settings

    assert Settings(smtp_host="").smtp_host is None  # compose passes ""
    assert Settings(smtp_host="mail.example.com").smtp_host == "mail.example.com"


async def test_media_single_column_entity_index_dropped(
    database_engine: AsyncEngine,
) -> None:
    async with database_engine.connect() as conn:
        indexes = await conn.run_sync(lambda c: inspect(c).get_indexes("media"))
    names = {i["name"] for i in indexes}
    assert "ix_media_entity_id" not in names  # redundant prefix of…
    assert "ix_media_entity_role" in names  # …the composite that stays

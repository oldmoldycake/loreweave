import hashlib
import secrets

import anyio
import anyio.to_thread
from argon2 import PasswordHasher
from argon2.exceptions import VerificationError

_hasher = PasswordHasher()

# Verified against when a login targets a nonexistent or passwordless account,
# so both paths cost one argon2 verification (user-enumeration timing).
_DUMMY_HASH = _hasher.hash("loreweave-dummy-password")


# argon2 is slow on purpose and takes 64 MB a time. So it runs in threads, where
# it holds up nobody else, and only so many at once; the others wait their turn.
# That can take a while: hold no database connection meanwhile.
_hashing = anyio.CapacityLimiter(2)


async def hash_password(password: str) -> str:
    return await anyio.to_thread.run_sync(_hasher.hash, password, limiter=_hashing)


def _matches(password: str, password_hash: str) -> bool:
    try:
        return _hasher.verify(password_hash, password)
    except VerificationError:
        return False


async def verify_password(password: str, password_hash: str) -> bool:
    return await anyio.to_thread.run_sync(_matches, password, password_hash, limiter=_hashing)


async def dummy_password_verify() -> None:
    await verify_password("not-the-dummy-password", _DUMMY_HASH)


def generate_session_token() -> str:
    return secrets.token_urlsafe(32)


def hash_session_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()

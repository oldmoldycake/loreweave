import hashlib
import secrets

from argon2 import PasswordHasher
from argon2.exceptions import VerificationError

_hasher = PasswordHasher()

# Verified against when a login targets a nonexistent or passwordless account,
# so both paths cost one argon2 verification (user-enumeration timing).
_DUMMY_HASH = _hasher.hash("loreweave-dummy-password")


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return _hasher.verify(password_hash, password)
    except VerificationError:
        return False


def dummy_password_verify() -> None:
    verify_password("not-the-dummy-password", _DUMMY_HASH)


def generate_session_token() -> str:
    return secrets.token_urlsafe(32)


def hash_session_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()

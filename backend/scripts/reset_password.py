"""Make a link for someone who forgot their password.

    python -m scripts.reset_password ana@example.com

It works once, for an hour, and lets whoever opens it choose a new password,
so send it to nobody else. This is how to reset a password when SMTP isn't set
up; it also gives a password to an account that only signs in through SSO.
"""

import argparse
import asyncio
import sys

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

from app.core.config import get_settings
from app.models import User
from app.services import auth


async def reset_link(email: str) -> str | None:
    settings = get_settings()
    engine = create_async_engine(settings.database_url)
    try:
        async with AsyncSession(engine) as db:
            user = await db.scalar(select(User).where(User.email == email.strip().lower()))
            if user is None:
                return None
            token = await auth.create_password_reset(db, user)
            return auth.password_reset_url(settings.app_base_url, token)
    finally:
        await engine.dispose()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("email")
    email = parser.parse_args().email
    if not get_settings().password_auth_enabled:
        sys.exit("Passwords are switched off here (PASSWORD_AUTH_ENABLED=false).")
    link = asyncio.run(reset_link(email))
    if link is None:
        sys.exit(f"No account uses {email}.")
    print(link)


if __name__ == "__main__":
    main()

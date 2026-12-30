"""Optional SMTP delivery for invitations and account emails.

SMTP_HOST unset = disabled (the UI copy-link flow delivers invitations
instead, and scripts/reset_password.py makes reset links). Sends run as
fire-and-forget BackgroundTasks; failures are LOGGED, never raised — the
invitation or link itself already exists."""

from collections.abc import Awaitable, Callable
from email.message import EmailMessage

import aiosmtplib
import structlog

from app.core.config import Settings

log = structlog.get_logger()

EmailSender = Callable[..., Awaitable[None]]


async def _send(settings: Settings, *, to: str, subject: str, text: str) -> None:
    message = EmailMessage()
    message["From"] = settings.smtp_from or settings.smtp_user or "loreweave@localhost"
    message["To"] = to
    message["Subject"] = subject
    message.set_content(text)
    await aiosmtplib.send(
        message,
        hostname=settings.smtp_host,
        port=settings.smtp_port,
        username=settings.smtp_user,
        password=settings.smtp_password,
    )


async def send_invitation_email(
    settings: Settings,
    *,
    to: str,
    world_name: str,
    inviter_name: str,
    join_url: str,
) -> None:
    try:
        await _send(
            settings,
            to=to,
            subject=f"{inviter_name} invited you to '{world_name}' on Loreweave",
            text=(
                f"{inviter_name} invited you to build the world '{world_name}'"
                " together on Loreweave.\n\n"
                f"Open this link to join:\n{join_url}\n\n"
                "The link expires; ask for a new invitation if it stops working."
            ),
        )
    except Exception:
        log.warning("invitation_email_failed", to=to, world=world_name)


async def send_password_reset_email(settings: Settings, *, to: str, reset_url: str) -> None:
    try:
        await _send(
            settings,
            to=to,
            subject="Reset your Loreweave password",
            text=(
                "Someone asked to reset the password of your Loreweave account.\n\n"
                f"Open this link to choose a new one:\n{reset_url}\n\n"
                "It works once, for an hour. If it wasn't you, ignore this email:"
                " your password stays as it is."
            ),
        )
    except Exception:
        log.warning("password_reset_email_failed", to=to, exc_info=True)


async def send_confirm_address_email(settings: Settings, *, to: str, confirm_url: str) -> None:
    try:
        await _send(
            settings,
            to=to,
            subject="Confirm your new email address for Loreweave",
            text=(
                "Someone asked to use this address for their Loreweave account.\n\n"
                f"If it was you, open this link to confirm it:\n{confirm_url}\n\n"
                "It works once, for a day, and only while you're logged in to that"
                " account. If it wasn't you, ignore this email."
            ),
        )
    except Exception:
        log.warning("confirm_address_email_failed", to=to, exc_info=True)


async def send_address_changed_email(settings: Settings, *, to: str) -> None:
    try:
        await _send(
            settings,
            to=to,
            subject="Your Loreweave account has a new email address",
            text=(
                f"Your Loreweave account on {settings.app_base_url} now uses another"
                " email address. You can't log in with this one any more.\n\n"
                "If you didn't change it, someone else knows your password. Ask an"
                " admin of the server for a link to reset it."
            ),
        )
    except Exception:
        log.warning("address_changed_email_failed", to=to, exc_info=True)


def get_reset_email_sender() -> EmailSender:
    """DI seam, like get_email_sender."""
    return send_password_reset_email


def get_confirm_address_email_sender() -> EmailSender:
    """DI seam, like get_email_sender."""
    return send_confirm_address_email


def get_address_changed_email_sender() -> EmailSender:
    """DI seam, like get_email_sender."""
    return send_address_changed_email


def get_email_sender() -> EmailSender:
    """DI seam: tests record sends via dependency override."""
    return send_invitation_email

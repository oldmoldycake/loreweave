"""Optional SMTP delivery for invitations.

SMTP_HOST unset = disabled (the UI copy-link flow delivers instead). Sends
run as fire-and-forget BackgroundTasks; failures are LOGGED, never raised —
the invitation itself already succeeded."""

from collections.abc import Awaitable, Callable
from email.message import EmailMessage

import aiosmtplib
import structlog

from app.core.config import Settings

log = structlog.get_logger()

EmailSender = Callable[..., Awaitable[None]]


async def send_invitation_email(
    settings: Settings,
    *,
    to: str,
    world_name: str,
    inviter_name: str,
    join_url: str,
) -> None:
    message = EmailMessage()
    message["From"] = settings.smtp_from or settings.smtp_user or "loreweave@localhost"
    message["To"] = to
    message["Subject"] = f"{inviter_name} invited you to '{world_name}' on Loreweave"
    message.set_content(
        f"{inviter_name} invited you to build the world '{world_name}'"
        " together on Loreweave.\n\n"
        f"Open this link to join:\n{join_url}\n\n"
        "The link expires; ask for a new invitation if it stops working."
    )
    try:
        await aiosmtplib.send(
            message,
            hostname=settings.smtp_host,
            port=settings.smtp_port,
            username=settings.smtp_user,
            password=settings.smtp_password,
        )
    except Exception:
        log.warning("invitation_email_failed", to=to, world=world_name)


def get_email_sender() -> EmailSender:
    """DI seam: tests record sends via dependency override."""
    return send_invitation_email

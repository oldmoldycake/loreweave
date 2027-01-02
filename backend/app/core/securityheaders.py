"""Headers that tell the browser what our pages may do. Strict-Transport-
Security isn't among them: browsers remember it for months, so it belongs to
whoever runs the HTTPS proxy."""

import base64
import hashlib
import re

from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

# FastAPI's API docs pages, which load their script from a CDN.
_DOCS_PATHS = ("/api/docs", "/redoc")

_INLINE_SCRIPT = re.compile(r"<script>(.*?)</script>", re.DOTALL)

_FOR_EVERY_PAGE = "object-src 'none'; base-uri 'none'; frame-ancestors 'none'"


def content_security_policy(page: str) -> str:
    """`page` is the built index.html. Its small inline script is allowed by
    hash, so no other inline script can run."""
    hashes = "".join(
        f" 'sha256-{base64.b64encode(hashlib.sha256(script.encode()).digest()).decode()}'"
        for script in _INLINE_SCRIPT.findall(page)
    )
    return "; ".join(
        (
            "default-src 'self'",
            f"script-src 'self'{hashes}",
            # The editor and popovers add their own <style> tags.
            "style-src 'self' 'unsafe-inline'",
            # Entity text can show images from any site.
            "img-src * data:",
            # Vite puts the smallest font files straight into the stylesheet.
            "font-src 'self' data:",
            "form-action 'self'",
            _FOR_EVERY_PAGE,
        )
    )


class SecurityHeadersMiddleware:
    def __init__(self, app: ASGIApp, *, page: str = "") -> None:
        self.app = app
        self.policy = content_security_policy(page)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        is_docs = scope["path"].startswith(_DOCS_PATHS)

        async def send_with_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                headers["Content-Security-Policy"] = _FOR_EVERY_PAGE if is_docs else self.policy
                headers["X-Content-Type-Options"] = "nosniff"
                headers["X-Frame-Options"] = "DENY"
                # Addresses here can hold a world's name or, in older links, an
                # invitation token.
                headers["Referrer-Policy"] = "same-origin"
            await send(message)

        await self.app(scope, receive, send_with_headers)

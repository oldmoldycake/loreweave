"""Caps how much of a request body is ever read.

FastAPI reads the whole body before it runs a route's dependencies, so without
this anyone could make the server hold an arbitrarily large request, logged in
or not: JSON in memory, forms in temp files."""

from fastapi import HTTPException, status
from starlette.datastructures import Headers
from starlette.types import ASGIApp, Message, Receive, Scope, Send

# For everything except file uploads. The largest legitimate request is a map
# region with the maximum 20,000 points, at under 1 MB.
MAX_BODY_BYTES = 5 * 1024 * 1024

# The boundaries, headers and short text fields around an uploaded file.
FORM_OVERHEAD_BYTES = 64 * 1024

_LIMIT = "loreweave.body_limit"


def allow_file(scope: Scope, max_file_bytes: int) -> None:
    """Raise this request's limit to fit one file. Only call it once the caller
    is known to be allowed to upload (see app.deps.upload_route)."""
    scope[_LIMIT] = (
        max_file_bytes + FORM_OVERHEAD_BYTES,
        f"File exceeds the {max_file_bytes}-byte limit",
    )


class BodyLimitMiddleware:
    """Enforced when the body is read, not when the request arrives, because
    the route decides the limit. Content-Length rejects an honest client before
    anything is read; counting catches a missing or false one.

    Must be the innermost middleware: FastAPI passes an HTTPException raised
    while reading the body through as the response, but @app.middleware("http")
    layers in between would wrap it in an ExceptionGroup and lose it."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        scope[_LIMIT] = (MAX_BODY_BYTES, f"Request exceeds the {MAX_BODY_BYTES}-byte limit")
        declared = Headers(scope=scope).get("content-length", "")
        declared_bytes = int(declared) if declared.isdecimal() else 0
        received_bytes = 0

        async def limited_receive() -> Message:
            nonlocal received_bytes
            limit, detail = scope[_LIMIT]
            if declared_bytes <= limit:
                message = await receive()
                received_bytes += len(message.get("body", b""))
                if received_bytes <= limit:
                    return message
            raise HTTPException(status.HTTP_413_CONTENT_TOO_LARGE, detail)

        await self.app(scope, limited_receive, send)

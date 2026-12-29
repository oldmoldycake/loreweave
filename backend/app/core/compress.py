"""Gzips pages, scripts, styles and API responses for clients that accept it."""

from starlette.datastructures import MutableHeaders
from starlette.middleware.gzip import DEFAULT_EXCLUDED_CONTENT_TYPES, GZipMiddleware
from starlette.types import ASGIApp, Message, Receive, Scope, Send

# What's compressed already, like images. The last one is what fonts are sent
# as: the Python image doesn't know their file type.
_EXCLUDED = (*DEFAULT_EXCLUDED_CONTENT_TYPES, "application/octet-stream")

# Anything smaller fits in a single network packet as it is.
_MINIMUM_BYTES = 1000

# Starlette's default of 9 takes a third longer to save under 1%.
_LEVEL = 6


class CompressMiddleware:
    """Starlette's GZipMiddleware, with ETags that allow for it."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = GZipMiddleware(
            app,
            minimum_size=_MINIMUM_BYTES,
            compresslevel=_LEVEL,
            exclude_content_types=_EXCLUDED,
        )

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        async def send_with_weak_etag(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = MutableHeaders(scope=message)
                compressed = headers.get("content-encoding") == "gzip"
                if compressed and headers.get("etag", "").startswith('"'):
                    # A strong ETag promises identical bytes. Left as it is, a
                    # client could resume a gzipped download with a piece of
                    # the plain file.
                    headers["etag"] = f"W/{headers['etag']}"
            await send(message)

        await self.app(scope, receive, send_with_weak_etag)

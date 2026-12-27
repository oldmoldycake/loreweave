"""Gzips pages, scripts, styles and API responses for clients that accept it."""

from starlette.datastructures import Headers, MutableHeaders
from starlette.middleware.gzip import GZipResponder, IdentityResponder
from starlette.types import ASGIApp, Message, Receive, Scope, Send

# Everything else we serve is images and fonts, which are compressed already.
_COMPRESSIBLE = ("text/", "application/json", "image/svg+xml")

# Anything smaller fits in a single network packet as it is.
_MINIMUM_BYTES = 1000

# Starlette's default of 9 takes a third longer to save under 1%.
_LEVEL = 6


class CompressMiddleware:
    """Starlette's GZipMiddleware, minus the two things it gets wrong for us:
    it compresses images again, and it corrupts partial (206) responses."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        responder: ASGIApp
        if "gzip" in Headers(scope=scope).get("accept-encoding", ""):
            responder = _Responder(self.app, _MINIMUM_BYTES, _LEVEL)
        else:
            # Only adds Vary, so that caches don't mix the two up.
            responder = IdentityResponder(self.app, _MINIMUM_BYTES)
        await responder(scope, receive, send)


class _Responder(GZipResponder):
    """`content_type_is_excluded` is a Starlette internal; the tests in
    tests/test_compress.py guard this."""

    async def send_with_compression(self, message: Message) -> None:
        await super().send_with_compression(message)
        if message["type"] != "http.response.start":
            return
        headers = MutableHeaders(raw=message["headers"])
        content_type = headers.get("content-type", "")
        if message["status"] == 206 or not content_type.startswith(_COMPRESSIBLE):
            self.content_type_is_excluded = True
        elif headers.get("etag", "").startswith('"'):
            # A strong ETag promises identical bytes. Left as it is, a client
            # could resume a gzipped download with a piece of the plain file.
            headers["etag"] = f"W/{headers['etag']}"

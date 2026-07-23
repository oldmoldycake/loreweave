"""Single-image SPA serving: the built Vite/React bundle is baked into the
image at app/static and served by FastAPI, so there is no separate frontend
container. Enabled only when the build is present (production image) — a
no-op in local dev, where Vite serves the SPA and proxies /api."""

from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

# Vite content-hashes everything under /assets — safe to cache forever
# (mirrors the retired nginx `location /assets/` block).
_IMMUTABLE = "public, max-age=31536000, immutable"


class _CachedStaticFiles(StaticFiles):
    """StaticFiles that stamps hashed assets immutable. `file_response` is a
    Starlette internal hook; the test in tests/test_spa.py guards this."""

    def file_response(self, *args, **kwargs):
        response = super().file_response(*args, **kwargs)
        response.headers["Cache-Control"] = _IMMUTABLE
        return response


def mount_spa(app: FastAPI, static_dir: Path) -> None:
    """Serve the SPA from `static_dir`. Call AFTER the /api router is included
    so matched API routes win; unmatched /api paths must 404 as JSON, never
    fall through to index.html."""
    app.mount("/assets", _CachedStaticFiles(directory=static_dir / "assets"), name="assets")

    index = static_dir / "index.html"
    root = static_dir.resolve()

    @app.get("/{full_path:path}", include_in_schema=False)
    async def spa_fallback(full_path: str):
        # /api is owned by the router included before this mount. Only
        # *unmatched* /api paths reach here — answer JSON 404, not HTML.
        if full_path == "api" or full_path.startswith("api/"):
            return JSONResponse({"detail": "Not Found"}, status_code=404)
        # A real in-tree file (favicon, robots.txt, ...). /assets/* is served
        # by the mount above. Resolve + containment-check to block traversal.
        if full_path:
            candidate = (static_dir / full_path).resolve()
            if candidate.is_file() and candidate.is_relative_to(root):
                return FileResponse(candidate)
        # SPA client route (deep link) → index.html, no-cache so a new
        # deploy's hashed asset references are picked up immediately.
        return FileResponse(index, headers={"Cache-Control": "no-cache"})

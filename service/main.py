"""FastAPI entry point for the sources service on Vercel."""
import os

if os.environ.get("VERCEL"):
    os.environ.setdefault("CAPAS_CACHE_DIR", "/tmp/poc-fuentes")
    # Vercel assigns the internal host. HTTP calls still require the service
    # credential. Only the signed WebSocket endpoint has a public route.
    os.environ["ATLAS_API_HOSTS"] = "*"
    origins = set(os.environ.get("ATLAS_WEB_ORIGINS", "").split(","))
    for name in ("VERCEL_URL", "VERCEL_BRANCH_URL", "VERCEL_PROJECT_PRODUCTION_URL"):
        if host := os.environ.get(name):
            origins.add("https://" + host)
    os.environ["ATLAS_WEB_ORIGINS"] = ",".join(sorted(origins))

from backend.app import app

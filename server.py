from fastapi import FastAPI, Request
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

import accounts
import secret_store
from app import routes_auth, routes_brainstorm, routes_characters, routes_chats, routes_invites, routes_oauth, routes_profiles, routes_shots, routes_videos, routes_visuals, routes_voice, runtime
from models import BASE_DIR

try:
    secret_store.migrate_to_encrypted()
except secret_store.SecretStoreError as e:
    raise SystemExit(str(e)) from None
runtime.claim_unowned_chats(runtime.db, runtime.settings)
runtime.import_legacy_chats(runtime.db, runtime.settings)
runtime.migrate_profiles_to_admin(runtime.db, runtime.settings)

# The frontend types are generated from this app's OpenAPI schema (make types, scripts/export_openapi.py).
# On a server the interactive docs and the schema would be public (the proxy no longer gates them), so they are off there.
# app.openapi() still works without the URL, which is all scripts/export_openapi.py needs.
_no_docs = {"docs_url": None, "redoc_url": None, "openapi_url": None} if runtime.settings.deployed else {}
app = FastAPI(**_no_docs)


@app.exception_handler(RequestValidationError)
async def validation_error(request: Request, exc: RequestValidationError):
    if not request.url.path.startswith(("/api/auth/", "/api/profiles")):
        return await request_validation_exception_handler(request, exc)
    # FastAPI can echo passwords, invite codes and provider keys inside the offending input.
    errors = [{k: v for k, v in e.items() if k not in ("input", "ctx")} for e in exc.errors()]
    return JSONResponse({"detail": errors}, status_code=422)


@app.exception_handler(accounts.Busy)
async def hashing_busy(request: Request, exc: accounts.Busy):
    # The same answer whatever the username, so it says nothing about which accounts exist.
    return JSONResponse({"detail": "Busy, try again shortly"}, status_code=503, headers={"Retry-After": "2"})


app.include_router(routes_auth.router)
app.include_router(routes_auth.token_router)
app.include_router(routes_invites.admin)
app.include_router(routes_invites.public)
app.include_router(routes_oauth.router)
app.include_router(routes_oauth.trial_router)
app.include_router(routes_chats.router)
app.include_router(routes_characters.router)
app.include_router(routes_shots.router)
app.include_router(routes_visuals.router)
app.include_router(routes_videos.router)
app.include_router(routes_brainstorm.router)
app.include_router(routes_voice.router)
app.include_router(routes_profiles.profiles)
app.include_router(routes_profiles.web_settings)

# Mounted only when built, so the API (and its tests) work before `make build` has run.
FRONTEND_DIR = BASE_DIR / "frontend" / "dist"
if FRONTEND_DIR.exists():
    app.mount("/", StaticFiles(directory=FRONTEND_DIR, html=True), name="frontend")

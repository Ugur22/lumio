"""Provider-profile and web-search-key routes, plus the origin check that guards every state-changing key route."""

import uuid
from typing import Annotated
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi import Path as PathParam
from fastapi.concurrency import run_in_threadpool
from openai import OpenAI, OpenAIError

import profile_store
import secret_store
from app import auth, illustration, image_beatapi, profile_video, providers, runtime, video
from app.logs import log
from models import (
    LOCAL_HOSTS,
    EditProfile,
    ModelPrice,
    ModelsQuery,
    ModelsResult,
    NewProfile,
    Profile,
    ProfileList,
    ProfileView,
    WebKey,
    UserView,
    WebStatus,
)

def require_local_origin(request: Request) -> None:
    # A page on another site can fire requests at localhost, so state-changing key
    # routes only accept a browser origin that is this very local server.
    if request.method in ("GET", "HEAD"):
        return
    if request.url.hostname not in LOCAL_HOSTS and request.url.hostname != runtime.settings.public_host:
        raise HTTPException(403, f"Host {request.headers.get('host', '')!r} is not a local address")
    auth.check_origin(request, auth.DEV_ORIGINS)


profiles = APIRouter(prefix="/api/profiles", dependencies=[Depends(require_local_origin)])

ProfileId = Annotated[str, PathParam(pattern=r"^[0-9a-z]{1,32}$")]
# Every route works on the caller's own store and secret accounts; a profile id is only ever trusted after it was
# found in that store, so another user's profile answers 404 exactly like a missing one.
CurrentUser = Annotated[UserView, Depends(auth.current_user)]


def new_profile_id() -> str:
    return uuid.uuid4().hex[:8]


def view(profile: Profile, user: UserView, mine: list[Profile]) -> ProfileView:
    if providers.is_trial(profile):
        return ProfileView(**profile.model_dump(), configured=True, last4=None, source="server", managed=True, key_store=secret_store.store_kind())
    key, source = profile_store.resolve_key(runtime.settings, user, profile)
    if profile.video_only:
        vp = video.video_provider(profile)
        vkey = video.video_key(profile, user, mine)
        configured = vkey is not None
        shared = bool(profile.video_key_profile)
        last4 = None if shared else (key[-4:] if key and len(key) >= 12 else None)
        return ProfileView(
            **profile.model_dump(),
            configured=configured,
            last4=last4,
            source=None if shared else source,
            key_store=secret_store.store_kind(),
            modelark_configured=configured if vp == "modelark" else False,
            alibaba_configured=configured if vp == "alibaba" else False,
            beatapi_configured=configured if vp == "beatapi" else False,
        )
    configured = key is not None or not profile.needs_key
    if profile.image_only and profile.image_key_profile:
        # Its own key, if one is left over, is not the key in use.
        key, source, configured = None, None, image_beatapi.api_key(profile, user, mine) is not None
    last4 = key[-4:] if key and len(key) >= 12 else None
    return ProfileView(
        **profile.model_dump(),
        configured=configured,
        last4=last4,
        source=source,
        key_store=secret_store.store_kind(),
        **profile_video.configured_flags(profile, user, mine),
    )


def listing(user: UserView, store=None) -> ProfileList:
    store = providers.user_store(user, store)
    return ProfileList(active=store.active, profiles=[view(p, user, store.profiles) for p in store.profiles])


def store_key(account: str, key: str | None) -> None:
    key = (key or "").strip()
    if not key:
        return
    if len(key) > 512:
        raise HTTPException(422, "Enter a valid API key")
    try:
        secret_store.set_key(key, account)
    except Exception:
        log.exception("Could not write the key to the keychain")
        raise HTTPException(503, "The system keychain is unavailable")


def has_key(key) -> bool:
    """A key counts only if something is left after stripping: store_key drops a blank one and keeps the saved key."""
    return bool(key and key.get_secret_value().strip())


def refuse_key_redirect(profile: Profile, base_url: str | None) -> None:
    # With shared access to a server, "keep the saved key but use another URL" would hand the key to that URL.
    if base_url is not None and base_url != profile.base_url:
        raise HTTPException(403, "Changing the base URL needs the API key entered again")


def save_profile(user: UserView, store, profile: Profile, body: NewProfile | EditProfile) -> ProfileList:
    key = body.key.get_secret_value().strip() if has_key(body.key) else None
    ark_key = body.modelark_key.get_secret_value().strip() if has_key(body.modelark_key) else None
    ali_key = body.alibaba_key.get_secret_value().strip() if has_key(body.alibaba_key) else None
    beat_key = body.beatapi_key.get_secret_value().strip() if has_key(body.beatapi_key) else None
    if any(len(value) > 512 for value in (key, ark_key, ali_key, beat_key) if value):
        raise HTTPException(422, "Enter a valid API key")
    if profile.video_only:
        video.pin_video_only(profile, user, store.profiles)
        vp = video.video_provider(profile)
        key = key or {"alibaba": ali_key, "beatapi": beat_key}.get(vp, ark_key)
        ark_key, ali_key, beat_key = None, None, None
        if key:
            profile.video_key_profile = ""
        video.validate_params(profile.video_model, profile.video_resolution, profile.video_ratio, profile.video_duration, provider=vp)
        vkey = key or video.video_key(profile, user, store.profiles)
        if not vkey:
            raise HTTPException(422, f"Enter your {video.provider_name(vp)} API key.")
        warning = video.verify_modelark_key(vkey, profile.video_model) if vp == "modelark" else None
        if profile.video_key_profile:
            secret_store.delete_key(profile_store.profile_account(user, profile.id))
        store_key(profile_store.profile_account(user, profile.id), key)
        profile_store.save_store(runtime.settings, user, store)
        result = listing(user, store)
        if warning:
            providers.find_profile(result, profile.id).image_warning = warning
        return result
    new_image_key, where = ark_key, " under Illustrations"
    if profile.image_only:
        illustration.pin_image_only(profile)
        key = key or (beat_key if profile.image_provider == "beatapi" else ark_key)
        ark_key, ali_key, beat_key = None, None, None
        new_image_key, where = key, ""
    direct = profile.image_provider == "modelark"
    beat = profile.image_provider == "beatapi"
    if direct:
        if profile.image_model != illustration.MODELARK_MODEL:
            raise HTTPException(422, [{"loc": ["body", "image_model"], "msg": "Image model must be Seedream 5.5 for ModelArk."}])
        if profile.image_size not in illustration.MODELARK_SIZES:
            raise HTTPException(422, "Choose a fixed image size of at least 1024×1024 for ModelArk.")
        if ark_key:
            profile.image_key_profile = ""
        image_key = new_image_key or illustration.modelark_key(profile, user, store.profiles)
        if not image_key:
            raise HTTPException(422, f"Enter your ModelArk API key{where}.")
    elif beat:
        if ark_key and profile.video_provider != "modelark":
            raise HTTPException(422, "Select ModelArk before saving a ModelArk key.")
        image_beatapi.validate(profile)
        typed = key if profile.image_only else beat_key
        if typed:
            profile.image_key_profile = ""
        if not (typed or image_beatapi.api_key(profile, user, store.profiles)):
            raise HTTPException(422, f"Enter your BeatAPI API key{where}.")
    else:
        if ark_key and profile.video_provider != "modelark":
            raise HTTPException(422, "Select ModelArk before saving a ModelArk key.")
        if " " in profile.image_size:  # left over from BeatAPI
            profile.image_size = "1024x1024"
        if providers.is_venice(profile) and profile.image_size not in illustration.VENICE_SIZES:
            raise HTTPException(422, "Venice supports sizes up to 1792×1024 (16:9).")
        profile.profile_image_model = None
        profile.image_key_profile = ""
    if ali_key and profile.video_provider != "alibaba":
        raise HTTPException(422, "Select Alibaba Cloud before saving an Alibaba Cloud key.")
    if beat_key and profile.video_provider != "beatapi" and not beat:
        raise HTTPException(422, "Select BeatAPI before saving a BeatAPI key.")
    warning = None
    # BeatAPI's models are fixed in image_beatapi.py, so there is no catalog to check them against.
    if profile.image_model and not beat and (direct or urlsplit(profile.base_url).scheme == "https"):
        if not direct:
            image_key = key or providers.profile_key(profile, user)
        models = illustration.catalog(profile, image_key)
        if models is None:
            warning = "Could not verify the image model. Check the provider’s model list before illustrating."
            log.warning("Image model list unavailable for profile %s", profile.id)
        elif profile.image_model not in models:
            raise HTTPException(422, [{"loc": ["body", "image_model"], "msg": "Image model not found in this provider’s image catalog."}])
    vwarning = profile_video.apply_settings(profile, user, store.profiles, {"modelark": ark_key, "alibaba": ali_key, "beatapi": beat_key})
    if vwarning:
        warning = f"{warning} {vwarning}" if warning else vwarning
    store_key(profile_store.profile_account(user, profile.id), key)
    if ark_key:
        store_key(profile_store.modelark_account(user, profile.id), ark_key)
    if ali_key:
        store_key(profile_store.alibaba_account(user, profile.id), ali_key)
    if beat_key:
        store_key(profile_store.beatapi_account(user, profile.id), beat_key)
    profile_store.save_store(runtime.settings, user, store)
    result = listing(user, store)
    if warning:
        providers.find_profile(result, profile.id).image_warning = warning
    return result


@profiles.get("", response_model=ProfileList)
def list_profiles(user: CurrentUser):
    return listing(user)


@profiles.post("", response_model=ProfileList, status_code=201)
def create_profile(body: NewProfile, user: CurrentUser):
    providers.require_no_trial(user)
    store = profile_store.load_store(runtime.settings, user)
    if len(store.profiles) >= providers.MAX_PROFILES:
        raise HTTPException(409, f"You can keep up to {providers.MAX_PROFILES} providers. Delete one first.")
    taken = {p.id for p in store.profiles}
    profile_id = new_profile_id()
    while profile_id in taken:
        profile_id = new_profile_id()
    providers.ensure_public_url(body.base_url)
    profile = Profile(id=profile_id, **body.model_dump(exclude={"key", "modelark_key", "alibaba_key", "beatapi_key"}))
    store.profiles.append(profile)
    store.active = store.active or profile.id
    return save_profile(user, store, profile, body)


@profiles.patch("/{profile_id}", response_model=ProfileList)
def edit_profile(profile_id: ProfileId, body: EditProfile, user: CurrentUser):
    store = profile_store.load_store(runtime.settings, user)
    profile = providers.find_profile(store, profile_id)
    if runtime.settings.deployed and not has_key(body.key):
        refuse_key_redirect(profile, body.base_url)
    if body.base_url is not None:
        providers.ensure_public_url(body.base_url)
    if body.image_provider in ("modelark", "beatapi") and profile.image_provider == "profile":
        profile.profile_image_model = profile.image_model
    image_provider = profile.image_provider
    old_vp = video.video_provider(profile) if profile.video_only else None
    for field, value in body.model_dump(exclude={"key", "modelark_key", "alibaba_key", "beatapi_key"}, exclude_none=True, exclude_unset=True).items():
        setattr(profile, field, value)
    if profile.image_only:
        # Its saved key belongs to this provider, so it must not be sent to another one.
        profile.image_provider = image_provider
    if old_vp and profile.video_only:
        vp = video.video_provider(profile)
        # The saved key belongs to the old provider, so it must not be sent to the new one.
        if vp != old_vp and not (has_key(body.key) or has_key(getattr(body, f"{vp}_key", None)) or profile.video_key_profile):
            raise HTTPException(422, f"Enter your {video.provider_name(vp)} API key to switch provider.")
    if "context_window" in body.model_fields_set:  # an explicit null clears it
        profile.context_window = body.context_window
    if "image_model" in body.model_fields_set:
        profile.image_model = body.image_model
    return save_profile(user, store, profile, body)


@profiles.delete("/{profile_id}", response_model=ProfileList)
def delete_profile(profile_id: ProfileId, user: CurrentUser):
    store = profile_store.load_store(runtime.settings, user)
    providers.find_profile(store, profile_id)
    store.profiles = [p for p in store.profiles if p.id != profile_id]
    for other in store.profiles:
        if other.image_key_profile == profile_id:
            other.image_key_profile = ""
        if other.video_key_profile == profile_id:
            other.video_key_profile = ""
    if store.active == profile_id:
        store.active = store.profiles[0].id if store.profiles else None
    secret_store.delete_key(profile_store.profile_account(user, profile_id))
    secret_store.delete_key(profile_store.modelark_account(user, profile_id))
    secret_store.delete_key(profile_store.alibaba_account(user, profile_id))
    secret_store.delete_key(profile_store.beatapi_account(user, profile_id))
    if profile_id == profile_store.DEFAULT_ID and profile_store.is_local(user):
        secret_store.delete_key()
    profile_store.save_store(runtime.settings, user, store)
    return listing(user, store)


@profiles.post("/{profile_id}/activate", response_model=ProfileList)
def activate_profile(profile_id: ProfileId, user: CurrentUser):
    store = profile_store.load_store(runtime.settings, user)
    providers.find_profile(store, profile_id)
    store.active = profile_id
    profile_store.save_store(runtime.settings, user, store)
    return listing(user, store)


def context_size(model) -> int | None:
    for field in ("context_length", "context_window"):
        n = getattr(model, field, None)
        if isinstance(n, int) and not isinstance(n, bool) and n > 0:
            return n
    return None


def model_price(model) -> ModelPrice | None:
    spec = getattr(model, "model_spec", None)
    nested = spec.get("pricing") if isinstance(spec, dict) else None
    rates = nested or getattr(model, "pricing", None)
    if not isinstance(rates, dict):
        return None

    def amount(value) -> float:
        if isinstance(value, dict):
            value = value["usd"]
        if isinstance(value, bool):
            raise ValueError
        return float(value)

    try:
        if amount(rates.get("request", 0)) != 0:
            return None
        if nested:
            return ModelPrice(input=amount(rates["input"]), output=amount(rates["output"]))
        return ModelPrice(input=amount(rates["prompt"]) * 1_000_000, output=amount(rates["completion"]) * 1_000_000)
    except (ValueError, KeyError, TypeError, OverflowError):
        return None


@profiles.post("/models", response_model=ModelsResult)
async def list_models(body: ModelsQuery, user: CurrentUser):
    """Lists the provider's models; doubles as the key test. Works on unsaved profiles."""
    await run_in_threadpool(providers.require_no_trial, user)
    base_url, key, needs_key = body.base_url, None, body.needs_key
    if body.key:
        key = body.key.get_secret_value().strip() or None
    if body.profile_id:
        profile = providers.find_profile(profile_store.load_store(runtime.settings, user), body.profile_id)
        if runtime.settings.deployed and not has_key(body.key):
            refuse_key_redirect(profile, base_url)
        base_url = profile.base_url if (profile.image_only or profile.video_only) else base_url or profile.base_url
        needs_key = profile.needs_key
        key = key or (video.video_key(profile, user) if profile.video_only else profile_store.resolve_key(runtime.settings, user, profile)[0])
    if not base_url:
        raise HTTPException(422, "Enter a base URL")
    if key is None and needs_key:
        raise HTTPException(409, "Enter an API key first")
    await run_in_threadpool(providers.ensure_public_url, base_url)  # DNS lookup, so off the event loop

    def fetch_models() -> list:
        # Opened, read and closed on one thread: closing a client while another thread reads from it can corrupt an unrelated file (see safe_stream.py).
        client = OpenAI(base_url=base_url, api_key=key or providers.NO_KEY, **providers.client_options())
        try:
            return list(client.models.list())
        finally:
            client.close()

    try:
        page = await run_in_threadpool(fetch_models)
        result: dict = {"models": sorted(m.id for m in page)}
        result["prices"] = {m.id: price for m in page if (price := model_price(m))} or None
        # OpenRouter reports sizes; most providers don't, so the key is only present when known.
        windows = {m.id: n for m in page if (n := context_size(m))}
        if windows:
            result["context_windows"] = windows
        return result
    except OpenAIError as e:
        # If the name now resolves somewhere internal (DNS rebinding), the error text is that service's, not a provider's.
        if runtime.settings.deployed and not await run_in_threadpool(providers.is_public_url, base_url):
            raise HTTPException(502, "Could not reach the provider")
        raise HTTPException(502, providers.client_error(e, key))


web_settings = APIRouter(prefix="/api/web", dependencies=[Depends(require_local_origin)])


def web_status(user: UserView) -> WebStatus:
    key = secret_store.get_key(profile_store.tavily_account(user))
    return WebStatus(
        configured=key is not None,
        last4=key[-4:] if key and len(key) >= 12 else None,
        key_store=secret_store.store_kind(),
    )


@web_settings.get("", response_model=WebStatus)
def get_web_status(user: CurrentUser):
    return web_status(user)


@web_settings.put("/key", response_model=WebStatus)
def set_web_key(body: WebKey, user: CurrentUser):
    providers.require_no_trial(user)
    store_key(profile_store.tavily_account(user), body.key.get_secret_value())
    return web_status(user)


@web_settings.delete("/key", response_model=WebStatus)
def delete_web_key(user: CurrentUser):
    secret_store.delete_key(profile_store.tavily_account(user))
    return web_status(user)

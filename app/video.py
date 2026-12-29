"""Video generation for ModelArk (Seedance), Alibaba Cloud Model Studio (HappyWan / Wan 3.0) and BeatAPI (all of them)."""

import threading
import time
import uuid
from urllib.parse import urljoin

import httpx2
from fastapi import HTTPException

import profile_store
import secret_store
from app import illustration, providers, runtime, story, video_alibaba, video_beatapi, video_files
from app.logs import log
from app.video_catalog import (
    DEFAULT_MODEL_FOR,
    MODELS_FOR_PROVIDER,
    RESOLUTIONS_FOR,
    SEEDANCE_MODELS,
    duration_bounds,
    model_name,
    price,
    supported_ratio,
)
from app.video_catalog import ALIBABA_MODELS as ALIBABA_MODELS
from app.video_catalog import provider_name as provider_name
from app.video_catalog import validate_params as validate_params
from app.video_files import VideoError as VideoError
from app.video_length import reference_seconds as reference_seconds
from app.video_modelark import cancel_task as cancel_task
from app.video_modelark import _needs_adaptive_edit_params, create_task, poll_task
from app.video_modelark import verify_modelark_key as verify_modelark_key
from models import (
    MAX_PICTURE_CHARS,
    SEEDANCE_FLASH_MODEL,
    Profile,
    ProposedVideo,
    UserView,
    VideoMediaType,
    VideoModel,
    VideoProvider,
    VideoRatio,
    VideoResolution,
)

POLL_INTERVAL = 2.0
POLL_TIMEOUT = 360.0
# Clips run up to 45 s here, and a started task is billed even if nobody waits for it. 15 minutes was too short for a
# real clip; BeatAPI's own example waits 30, and long clips can need more.
BEATAPI_POLL_TIMEOUT = 3600.0
# Alibaba makes the same 45 s HappyWan clips, so it needs the same wait.
ALIBABA_POLL_TIMEOUT = 3600.0
MAX_GENERATED_VIDEO_BYTES = 100 * 1024 * 1024
MAX_REDIRECTS = 3


def video_provider(profile: Profile) -> VideoProvider:
    if profile.video_provider in ("modelark", "alibaba", "beatapi"):
        return profile.video_provider
    if profile.video_only:
        return "alibaba" if profile.video_model in ALIBABA_MODELS or profile.video_workspace else "modelark"
    return "none"


def clean_prompt(content: str) -> str:
    prompt = story.prompt_line(content)
    if not prompt:
        raise HTTPException(422, "Describe the video first.")
    if (over := len(prompt) - MAX_PICTURE_CHARS) > 0:
        raise HTTPException(422, f"This description is {over} characters too long for one video. Shorten it and send it again.")
    return prompt


def enabled(profile: Profile) -> bool:
    return video_provider(profile) in ("modelark", "alibaba", "beatapi")


def supports_video_references(profile: Profile) -> bool:
    return video_provider(profile) in ("modelark", "beatapi")


def _shared_source(profile: Profile, user: UserView, mine: list[Profile] | None = None) -> Profile | None:
    if not profile.video_key_profile:
        return None
    if mine is None:
        mine = profile_store.load_store(runtime.settings, user).profiles
    vp = video_provider(profile)
    return next(
        (
            p for p in mine
            if p.id == profile.video_key_profile
            and (
                (vp == "modelark" and (p.image_only or (p.video_only and video_provider(p) == "modelark" and not p.video_key_profile)))
                or (vp in ("alibaba", "beatapi") and p.video_only and video_provider(p) == vp and not p.video_key_profile)
            )
        ),
        None,
    )


def pin_video_only(profile: Profile, user: UserView | None = None, mine: list[Profile] | None = None) -> None:
    vp = video_provider(profile)
    if vp not in ("modelark", "alibaba", "beatapi"):
        vp = "modelark"
    models = MODELS_FOR_PROVIDER[vp]
    model: VideoModel = profile.video_model if profile.video_model in models else DEFAULT_MODEL_FOR[vp]
    profile.video_provider = vp
    profile.video_model = model
    profile.model = model
    if vp == "alibaba":
        raw_ws = profile.video_workspace
        if not raw_ws and user is not None and (shared := _shared_source(profile, user, mine)):
            raw_ws = shared.video_workspace
        if not raw_ws and profile.base_url:
            raw_ws = profile.base_url
        ws = video_alibaba.normalize_workspace(raw_ws)
        profile.video_workspace = ws
        profile.base_url = video_alibaba.workspace_base_url(ws)
    else:
        profile.video_workspace = ""
        profile.base_url = video_beatapi.BEATAPI_URL if vp == "beatapi" else illustration.MODELARK_URL
    if profile.video_resolution not in RESOLUTIONS_FOR[model]:
        profile.video_resolution = "720p"
    profile.video_ratio = supported_ratio(model, profile.video_ratio, vp)
    lo, hi = duration_bounds(model, vp)
    profile.video_duration = min(hi, max(lo, profile.video_duration))
    profile.image_only = False
    profile.image_provider = "profile"
    profile.image_model = None
    profile.image_key_profile = ""
    profile.needs_key = True
    profile.vision = False
    profile.context_window = None


def video_key(profile: Profile, user: UserView, mine: list[Profile] | None = None) -> str | None:
    if profile.video_key_profile:
        shared = _shared_source(profile, user, mine)
        return providers.profile_key(shared, user) if shared else None
    if profile.video_only:
        return providers.profile_key(profile, user)
    if video_provider(profile) == "alibaba":
        return secret_store.get_key(profile_store.alibaba_account(user, profile.id))
    if video_provider(profile) == "beatapi":
        return secret_store.get_key(profile_store.beatapi_account(user, profile.id))
    return illustration.modelark_key(profile, user, mine)


def video_base_url(profile: Profile, user: UserView, mine: list[Profile] | None = None) -> str:
    if video_provider(profile) == "alibaba":
        ws = profile.video_workspace
        if not ws and (shared := _shared_source(profile, user, mine)):
            ws = shared.video_workspace
        if not ws:
            raise HTTPException(409, "Add your Alibaba Cloud Frankfurt workspace ID in Providers.")
        return video_alibaba.workspace_base_url(ws)
    if video_provider(profile) == "beatapi":
        return video_beatapi.BEATAPI_URL
    return illustration.MODELARK_URL


def proposal(
    profile: Profile,
    prompt: str,
    source_image: str | None = None,
    note: str | None = None,
    source_videos: list[str] | tuple[str, ...] = (),
    source_images: list[str] | tuple[str, ...] = (),
    *,
    chat_id: str,
) -> ProposedVideo:
    vp = video_provider(profile)
    models = MODELS_FOR_PROVIDER.get(vp, SEEDANCE_MODELS)
    default_model = DEFAULT_MODEL_FOR.get(vp, SEEDANCE_FLASH_MODEL)
    model: VideoModel = profile.video_model if profile.video_model in models else default_model
    resolution: VideoResolution = profile.video_resolution if profile.video_resolution in RESOLUTIONS_FOR[model] else "720p"
    lo, hi = duration_bounds(model, vp)
    duration = min(hi, max(lo, profile.video_duration))
    imgs = list(dict.fromkeys([*([source_image] if source_image else []), *source_images]))
    footage = reference_seconds(chat_id, source_videos)
    return ProposedVideo(
        id=uuid.uuid4().hex,
        profile_id=profile.id,
        provider=vp,
        prompt=prompt[:MAX_PICTURE_CHARS],
        model=model,
        resolution=resolution,
        ratio=supported_ratio(model, profile.video_ratio, vp),
        duration=duration,
        audio=profile.video_audio,
        price=price(model, resolution, duration, provider=vp, reference_seconds=footage),
        source_image=imgs[0] if imgs else None,
        source_images=imgs,
        source_videos=list(dict.fromkeys(source_videos)),
        reference_seconds=footage,
        note=note,
        max_chars=MAX_PICTURE_CHARS,
    )


def cost_unknown(offer: ProposedVideo) -> bool:
    """Reference footage that is billed but could not be measured: the user has to accept that, even with confirmation off."""
    return offer.provider == "beatapi" and bool(offer.source_videos) and offer.reference_seconds is None


def sniff_mp4(raw: bytes) -> bool:
    return len(raw) >= 12 and raw[4:8] == b"ftyp"


sniff_video = video_files.sniff_video


def download_video(video_url: str, key: str | None = None) -> bytes:
    current = video_url
    for _ in range(MAX_REDIRECTS + 1):
        providers.ensure_public_url(current)
        with httpx2.stream("GET", current, timeout=60, follow_redirects=False) as resp:
            if resp.status_code in (301, 302, 303, 307, 308):
                location = resp.headers.get("location")
                if not location:
                    raise VideoError("Video download redirect was missing a destination.", status=502)
                current = urljoin(current, location)
                continue
            if resp.status_code >= 400:
                raise VideoError(f"Could not download the generated video (HTTP {resp.status_code}).", status=502)
            buf = bytearray()
            for chunk in resp.iter_bytes():
                buf.extend(chunk)
                if len(buf) > MAX_GENERATED_VIDEO_BYTES:
                    raise VideoError(f"The generated video exceeded {MAX_GENERATED_VIDEO_BYTES // (1024 * 1024)} MB.", status=502)
            raw = bytes(buf)
            if not sniff_mp4(raw):
                raise VideoError("The provider returned an unsupported video format.", status=502)
            return raw
    raise VideoError("Too many redirects while downloading the generated video.", status=502)


def _download_paid(video_url: str, key: str, provider: VideoProvider) -> bytes:
    """Retries a download that failed in passing; the last error keeps the link, because the video is already billed."""
    for attempt in range(3):
        try:
            return download_video(video_url, key=key)
        except (httpx2.TransportError, HTTPException, VideoError) as e:
            detail = e.detail if isinstance(e, VideoError) else f"The connection to {provider_name(provider)}'s file server failed."
            log.warning("%s video download failed (attempt %s): %s", provider_name(provider), attempt + 1, type(e).__name__)
        if attempt < 2:
            time.sleep(POLL_INTERVAL)
    limit = "within 72 hours" if provider == "beatapi" else "soon, before the link expires"
    raise VideoError(f"{detail} The video is finished and billed; download it {limit}: {providers.redact(video_url, key)}", status=502)


def generate_video(
    key: str,
    model: VideoModel,
    prompt: str,
    resolution: VideoResolution,
    ratio: VideoRatio,
    duration: int,
    audio: bool,
    cancelled: threading.Event | None = None,
    source_image_url: str | None = None,
    source_videos: list[tuple[bytes, VideoMediaType, str | None]] | tuple[tuple[bytes, VideoMediaType, str | None], ...] = (),
    source_image_urls: list[str] | tuple[str, ...] = (),
    *,
    provider: VideoProvider = "modelark",
    base_url: str | None = None,
) -> bytes | None:
    try:
        img_urls = list(source_image_urls) or ([source_image_url] if source_image_url else [])
        if provider == "alibaba":
            if source_videos or len(img_urls) > 1:
                raise VideoError("Reference videos and multiple reference images are only supported with ModelArk Seedance or BeatAPI.", status=409)
            if not base_url:
                raise VideoError("Alibaba Cloud Frankfurt workspace ID is not configured.", status=409)
            label = model_name(model)
            task_id = video_alibaba.create_task(
                base_url, key, model, label, prompt, resolution, ratio, duration, audio, VideoError,
                source_image_url=img_urls[0] if img_urls else None,
            )
            video_url = video_alibaba.poll_task(
                base_url, key, task_id, label, VideoError, cancelled=cancelled, poll_interval=POLL_INTERVAL, poll_timeout=ALIBABA_POLL_TIMEOUT,
            )
        elif provider == "beatapi":
            video_url = video_beatapi.generate(
                key, model, model_name(model), prompt, resolution, ratio, duration, audio, VideoError,
                source_image_urls=img_urls, source_videos=source_videos, cancelled=cancelled,
                poll_interval=POLL_INTERVAL, poll_timeout=BEATAPI_POLL_TIMEOUT,
            )
        else:
            ref_video_urls: list[str] = []
            for raw_vid, media_type, filename in source_videos:
                ref_url = video_files.upload_reference_video(key, raw_vid, media_type, filename, cancelled=cancelled)
                if ref_url is None or (cancelled and cancelled.is_set()):
                    return None
                ref_video_urls.append(ref_url)

            def _run_modelark(req_ratio: str, req_duration: int) -> str | None:
                tid = create_task(
                    key, model, prompt, resolution, req_ratio, req_duration, audio,
                    source_image_url=source_image_url, source_video_urls=ref_video_urls, source_image_urls=img_urls,
                )
                return poll_task(key, tid, model, cancelled=cancelled, poll_interval=POLL_INTERVAL, poll_timeout=POLL_TIMEOUT)

            try:
                video_url = _run_modelark(ratio, duration)
            except VideoError as err:
                if ref_video_urls and _needs_adaptive_edit_params(err) and not (cancelled and cancelled.is_set()):
                    log.info("ModelArk classified reference video task as video editing; retrying with ratio=adaptive and duration=-1")
                    video_url = _run_modelark("adaptive", -1)
                else:
                    raise
        if video_url is None or (cancelled and cancelled.is_set()):
            return None
        return _download_paid(video_url, key, provider) if provider in ("alibaba", "beatapi") else download_video(video_url, key=key)
    except HTTPException as e:
        raise VideoError(str(e.detail), status=e.status_code) from None
    except VideoError:
        raise
    except (httpx2.HTTPError, ValueError, TypeError, KeyError, OSError) as e:
        fallback = {"alibaba": "Could not reach Alibaba Cloud Model Studio.", "beatapi": "Could not reach BeatAPI."}.get(provider, "Could not reach ModelArk.")
        detail = providers.redact(" ".join(str(e).split()), key)[:200] or fallback
        raise VideoError(detail, status=502) from None

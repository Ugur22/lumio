"""Video generation for BytePlus ModelArk (Seedance) and Alibaba Cloud Model Studio (HappyWan / Wan 3.0)."""

import threading
import time
import uuid
from urllib.parse import urljoin

import httpx2
from fastapi import HTTPException

import profile_store
import secret_store
from app import illustration, providers, runtime, story, video_alibaba, video_files
from app.logs import log
from app.video_files import VideoError as VideoError
from models import (
    HAPPYWAN_MODEL,
    HAPPYWAN_PRIME_MODEL,
    MAX_PICTURE_CHARS,
    SEEDANCE_25_FLASH_MODEL,
    SEEDANCE_25_MODEL,
    SEEDANCE_FLASH_MODEL,
    SEEDANCE_PRO_MODEL,
    WAN3_MODEL,
    WAN3_PRIME_MODEL,
    Profile,
    ProposedVideo,
    UserView,
    VideoMediaType,
    VideoModel,
    VideoProvider,
    VideoRatio,
    VideoResolution,
)

SEEDANCE_MODELS: tuple[VideoModel, ...] = (SEEDANCE_FLASH_MODEL, SEEDANCE_PRO_MODEL, SEEDANCE_25_FLASH_MODEL, SEEDANCE_25_MODEL)
ALIBABA_MODELS: tuple[VideoModel, ...] = (HAPPYWAN_MODEL, HAPPYWAN_PRIME_MODEL, WAN3_MODEL, WAN3_PRIME_MODEL)
ALL_VIDEO_MODELS: tuple[VideoModel, ...] = (*SEEDANCE_MODELS, *ALIBABA_MODELS)
MODELS_FOR_PROVIDER: dict[str, tuple[VideoModel, ...]] = {
    "modelark": SEEDANCE_MODELS,
    "alibaba": ALIBABA_MODELS,
}
DEFAULT_MODEL_FOR: dict[str, VideoModel] = {
    "modelark": SEEDANCE_FLASH_MODEL,
    "alibaba": HAPPYWAN_MODEL,
}
RESOLUTIONS_FOR: dict[str, tuple[VideoResolution, ...]] = {
    SEEDANCE_FLASH_MODEL: ("480p", "720p", "1080p"),
    SEEDANCE_PRO_MODEL: ("720p", "1080p"),
    SEEDANCE_25_FLASH_MODEL: ("480p", "720p"),
    SEEDANCE_25_MODEL: ("480p", "720p", "1080p"),
    HAPPYWAN_MODEL: ("480p", "720p", "1080p"),
    HAPPYWAN_PRIME_MODEL: ("480p", "720p", "1080p"),
    WAN3_MODEL: ("480p", "720p", "1080p"),
    WAN3_PRIME_MODEL: ("480p", "720p", "1080p"),
}
DURATION_BOUNDS_FOR: dict[str, tuple[int, int]] = {
    SEEDANCE_FLASH_MODEL: (4, 30),
    SEEDANCE_PRO_MODEL: (4, 30),
    SEEDANCE_25_FLASH_MODEL: (4, 30),
    SEEDANCE_25_MODEL: (4, 30),
    HAPPYWAN_MODEL: (2, 45),
    HAPPYWAN_PRIME_MODEL: (2, 45),
    WAN3_MODEL: (2, 30),
    WAN3_PRIME_MODEL: (2, 30),
}
VIDEO_RATIOS: tuple[VideoRatio, ...] = ("16:9", "9:16", "1:1", "4:3", "3:4", "21:9")
MIN_DURATION, MAX_DURATION = 4, 30

# Conservative USD/second estimates for online video inference.
_RATES_PER_SEC: dict[tuple[str, str], float] = {
    (SEEDANCE_FLASH_MODEL, "480p"): 0.04,
    (SEEDANCE_FLASH_MODEL, "720p"): 0.09,
    (SEEDANCE_FLASH_MODEL, "1080p"): 0.20,
    (SEEDANCE_PRO_MODEL, "720p"): 0.244,
    (SEEDANCE_PRO_MODEL, "1080p"): 0.602,
    (SEEDANCE_25_FLASH_MODEL, "480p"): 0.068,
    (SEEDANCE_25_FLASH_MODEL, "720p"): 0.152,
    (SEEDANCE_25_MODEL, "480p"): 0.103,
    (SEEDANCE_25_MODEL, "720p"): 0.231,
    (SEEDANCE_25_MODEL, "1080p"): 0.569,
    (HAPPYWAN_MODEL, "480p"): 0.05,
    (HAPPYWAN_MODEL, "720p"): 0.10,
    (HAPPYWAN_MODEL, "1080p"): 0.20,
    (HAPPYWAN_PRIME_MODEL, "480p"): 0.07,
    (HAPPYWAN_PRIME_MODEL, "720p"): 0.14,
    (HAPPYWAN_PRIME_MODEL, "1080p"): 0.28,
    (WAN3_MODEL, "480p"): 0.05,
    (WAN3_MODEL, "720p"): 0.10,
    (WAN3_MODEL, "1080p"): 0.20,
    (WAN3_PRIME_MODEL, "480p"): 0.068,
    (WAN3_PRIME_MODEL, "720p"): 0.14,
    (WAN3_PRIME_MODEL, "1080p"): 0.28,
}

POLL_INTERVAL = 2.0
POLL_TIMEOUT = 360.0
MAX_GENERATED_VIDEO_BYTES = 100 * 1024 * 1024
MAX_REDIRECTS = 3


def model_name(model: str) -> str:
    return {
        SEEDANCE_FLASH_MODEL: "Seedance 2.6 Flash",
        SEEDANCE_PRO_MODEL: "Seedance 2.6",
        SEEDANCE_25_FLASH_MODEL: "Seedance 2.5 Flash",
        SEEDANCE_25_MODEL: "Seedance 2.5",
        HAPPYWAN_MODEL: "HappyWan",
        HAPPYWAN_PRIME_MODEL: "HappyWan Prime",
        WAN3_MODEL: "Wan 3.0",
        WAN3_PRIME_MODEL: "Wan 3.0 Prime",
    }.get(model, model)


def provider_name(provider: VideoProvider) -> str:
    return "Alibaba Cloud" if provider == "alibaba" else "ModelArk"


def video_provider(profile: Profile) -> VideoProvider:
    if profile.video_provider in ("modelark", "alibaba"):
        return profile.video_provider
    if profile.video_only:
        return "alibaba" if profile.video_model in ALIBABA_MODELS or profile.video_workspace else "modelark"
    return "none"


def duration_bounds(model: str) -> tuple[int, int]:
    return DURATION_BOUNDS_FOR.get(model, (MIN_DURATION, MAX_DURATION))


def price(model: str, resolution: str, duration: int) -> float | None:
    rate = _RATES_PER_SEC.get((model, resolution))
    lo, hi = duration_bounds(model)
    if rate is None or not (lo <= duration <= hi):
        return None
    return round(rate * duration, 4)


def validate_params(model: str, resolution: str, ratio: str, duration: int, *, provider: VideoProvider | None = None) -> None:
    valid_models = MODELS_FOR_PROVIDER[provider] if provider in MODELS_FOR_PROVIDER else ALL_VIDEO_MODELS
    if model not in valid_models:
        if provider == "alibaba":
            raise HTTPException(422, "Choose a supported HappyWan or Wan 3.0 model.")
        if provider == "modelark":
            raise HTTPException(422, "Choose a supported Seedance 2.6 or 2.5 model.")
        raise HTTPException(422, "Choose a supported video model.")
    allowed = RESOLUTIONS_FOR[model]
    if resolution not in allowed:
        raise HTTPException(422, f"{model_name(model)} supports {', '.join(allowed)}.")
    if ratio not in VIDEO_RATIOS:
        raise HTTPException(422, "Choose a supported video aspect ratio.")
    lo, hi = duration_bounds(model)
    if not (lo <= duration <= hi):
        raise HTTPException(422, f"{model_name(model)} duration must be between {lo} and {hi} seconds.")


def clean_prompt(content: str) -> str:
    prompt = story.prompt_line(content)
    if not prompt:
        raise HTTPException(422, "Describe the video first.")
    if (over := len(prompt) - MAX_PICTURE_CHARS) > 0:
        raise HTTPException(422, f"This description is {over} characters too long for one video. Shorten it and send it again.")
    return prompt


def enabled(profile: Profile) -> bool:
    return video_provider(profile) in ("modelark", "alibaba")


def supports_video_references(profile: Profile) -> bool:
    return video_provider(profile) == "modelark"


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
                or (vp == "alibaba" and p.video_only and video_provider(p) == "alibaba" and not p.video_key_profile)
            )
        ),
        None,
    )


def pin_video_only(profile: Profile, user: UserView | None = None, mine: list[Profile] | None = None) -> None:
    vp = video_provider(profile)
    if vp not in ("modelark", "alibaba"):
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
        profile.base_url = illustration.MODELARK_URL
    if profile.video_resolution not in RESOLUTIONS_FOR[model]:
        profile.video_resolution = "720p"
    lo, hi = duration_bounds(model)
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
    return illustration.modelark_key(profile, user, mine)


def video_base_url(profile: Profile, user: UserView, mine: list[Profile] | None = None) -> str:
    if video_provider(profile) == "alibaba":
        ws = profile.video_workspace
        if not ws and (shared := _shared_source(profile, user, mine)):
            ws = shared.video_workspace
        if not ws:
            raise HTTPException(409, "Add your Alibaba Cloud Frankfurt workspace ID in Providers.")
        return video_alibaba.workspace_base_url(ws)
    return illustration.MODELARK_URL


def verify_modelark_key(key: str, model: str) -> str | None:
    providers.ensure_public_url(illustration.MODELARK_URL)
    try:
        data = illustration._get_models(illustration.MODELARK_URL, key, direct=True)
    except HTTPException:
        raise
    except (httpx2.HTTPError, httpx2.InvalidURL, ValueError, KeyError, TypeError, OSError):
        log.warning("ModelArk model list unavailable while verifying video profile")
        return "Could not verify the video model. Check your BytePlus ModelArk console before generating."
    if not isinstance(data, list) or not all(isinstance(m, dict) and isinstance(m.get("id"), str) for m in data):
        return "Could not verify the video model. Check your BytePlus ModelArk console before generating."
    ids = {m["id"] for m in data}
    if model not in ids:
        return f"{model_name(model)} was not listed in your ModelArk catalog. Make sure it is activated in the BytePlus console before generating."
    return None


def proposal(
    profile: Profile,
    prompt: str,
    source_image: str | None = None,
    note: str | None = None,
    source_videos: list[str] | tuple[str, ...] = (),
    source_images: list[str] | tuple[str, ...] = (),
) -> ProposedVideo:
    vp = video_provider(profile)
    models = MODELS_FOR_PROVIDER.get(vp, SEEDANCE_MODELS)
    default_model = DEFAULT_MODEL_FOR.get(vp, SEEDANCE_FLASH_MODEL)
    model: VideoModel = profile.video_model if profile.video_model in models else default_model
    resolution: VideoResolution = profile.video_resolution if profile.video_resolution in RESOLUTIONS_FOR[model] else "720p"
    lo, hi = duration_bounds(model)
    duration = min(hi, max(lo, profile.video_duration))
    imgs = list(dict.fromkeys([*([source_image] if source_image else []), *source_images]))
    return ProposedVideo(
        id=uuid.uuid4().hex,
        profile_id=profile.id,
        prompt=prompt[:MAX_PICTURE_CHARS],
        model=model,
        resolution=resolution,
        ratio=profile.video_ratio,
        duration=duration,
        audio=profile.video_audio,
        price=price(model, resolution, duration),
        source_image=imgs[0] if imgs else None,
        source_images=imgs,
        source_videos=list(dict.fromkeys(source_videos)),
        note=note,
        max_chars=MAX_PICTURE_CHARS,
    )


def sniff_mp4(raw: bytes) -> bool:
    return len(raw) >= 12 and raw[4:8] == b"ftyp"


sniff_video = video_files.sniff_video


def _status_reason(status: int, body: str, model: str, key: str) -> str:
    default = providers.readable_reason(providers.redact(" ".join(body.split()), key))[:200]
    return {
        401: "Check the ModelArk API key in Providers.",
        402: "Out of ModelArk credits.",
        403: f"Check access to {model_name(model)} in ModelArk.",
    }.get(status, default or f"ModelArk returned HTTP {status}.")


def _http_error(resp: httpx2.Response, model: str, key: str) -> VideoError:
    return VideoError(_status_reason(resp.status_code, resp.text or "", model, key), status=resp.status_code)


def _headers(key: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {key}", "Content-Type": "application/json"}


def create_task(
    key: str,
    model: VideoModel,
    prompt: str,
    resolution: VideoResolution,
    ratio: VideoRatio | str,
    duration: int,
    audio: bool,
    source_image_url: str | None = None,
    source_video_urls: list[str] | tuple[str, ...] = (),
    source_image_urls: list[str] | tuple[str, ...] = (),
) -> str:
    url = f"{illustration.MODELARK_URL}/contents/generations/tasks"
    providers.ensure_public_url(url)
    img_urls = list(source_image_urls) or ([source_image_url] if source_image_url else [])
    omni = bool(source_video_urls) or len(img_urls) > 1
    content: list[dict] = [{"type": "text", "text": prompt}]
    if omni:
        for img_url in img_urls:
            content.append({"type": "image_url", "role": "reference_image", "image_url": {"url": img_url}})
    elif img_urls:
        content.append({"type": "image_url", "role": "first_frame", "image_url": {"url": img_urls[0]}})
    for vid_url in source_video_urls:
        content.append({"type": "video_url", "role": "reference_video", "video_url": {"url": vid_url}})
    payload = {
        "model": model,
        "content": content,
        "resolution": resolution,
        "ratio": "adaptive" if (img_urls and not omni) else ratio,
        "duration": duration,
        "generate_audio": audio,
        "watermark": False,
    }
    resp = httpx2.post(url, json=payload, headers=_headers(key), timeout=30, follow_redirects=False)
    if resp.status_code >= 400:
        raise _http_error(resp, model, key)
    body = resp.json()
    task_id = body.get("id") if isinstance(body, dict) else None
    if not isinstance(task_id, str) or not task_id.strip():
        raise VideoError("ModelArk did not return a video task id.", status=502)
    return task_id.strip()


def cancel_task(key: str, task_id: str) -> None:
    url = f"{illustration.MODELARK_URL}/contents/generations/tasks/{task_id}"
    try:
        providers.ensure_public_url(url)
        httpx2.delete(url, headers={"Authorization": f"Bearer {key}"}, timeout=10, follow_redirects=False)
    except Exception:
        log.debug("Best-effort cancel of ModelArk video task %s failed", task_id)


def poll_task(key: str, task_id: str, model: str, cancelled: threading.Event | None = None) -> str | None:
    url = f"{illustration.MODELARK_URL}/contents/generations/tasks/{task_id}"
    deadline = time.monotonic() + POLL_TIMEOUT
    while True:
        if cancelled and cancelled.is_set():
            cancel_task(key, task_id)
            return None
        providers.ensure_public_url(url)
        resp = httpx2.get(url, headers={"Authorization": f"Bearer {key}"}, timeout=20, follow_redirects=False)
        if resp.status_code >= 400:
            raise _http_error(resp, model, key)
        body = resp.json()
        if not isinstance(body, dict):
            raise VideoError("ModelArk returned an unexpected task status.", status=502)
        status = body.get("status")
        if status == "succeeded":
            content = body.get("content")
            video_url = content.get("video_url") if isinstance(content, dict) else None
            if not isinstance(video_url, str) or not video_url.strip():
                raise VideoError("ModelArk finished the video task without a video URL.", status=502)
            return video_url.strip()
        if status == "failed":
            err = body.get("error")
            msg = err.get("message") if isinstance(err, dict) else None
            detail = providers.redact(" ".join(str(msg).split()), key)[:300] if msg else "Video generation failed."
            raise VideoError(detail, status=502)
        if status in ("expired", "cancelled"):
            raise VideoError(f"Video generation {status}.", status=502)
        if time.monotonic() >= deadline:
            raise VideoError("Video generation timed out. Check your BytePlus ModelArk console.", status=504)
        if cancelled:
            if cancelled.wait(POLL_INTERVAL):
                cancel_task(key, task_id)
                return None
        elif POLL_INTERVAL > 0:
            time.sleep(POLL_INTERVAL)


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


def _needs_adaptive_edit_params(err: VideoError) -> bool:
    msg = err.detail.lower()
    return "video editing" in msg or ("ratio" in msg and "duration" in msg and "adaptive" in msg)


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
                raise VideoError("Reference videos and multiple reference images are only supported with ModelArk Seedance.", status=409)
            if not base_url:
                raise VideoError("Alibaba Cloud Frankfurt workspace ID is not configured.", status=409)
            label = model_name(model)
            task_id = video_alibaba.create_task(
                base_url, key, model, label, prompt, resolution, ratio, duration, audio, VideoError,
                source_image_url=img_urls[0] if img_urls else None,
            )
            video_url = video_alibaba.poll_task(
                base_url, key, task_id, label, VideoError, cancelled=cancelled, poll_interval=POLL_INTERVAL, poll_timeout=POLL_TIMEOUT,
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
                return poll_task(key, tid, model, cancelled=cancelled)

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
        return download_video(video_url, key=key)
    except HTTPException as e:
        raise VideoError(str(e.detail), status=e.status_code) from None
    except VideoError:
        raise
    except (httpx2.HTTPError, ValueError, TypeError, KeyError, OSError) as e:
        fallback = "Could not reach Alibaba Cloud Model Studio." if provider == "alibaba" else "Could not reach ModelArk."
        detail = providers.redact(" ".join(str(e).split()), key)[:200] or fallback
        raise VideoError(detail, status=502) from None

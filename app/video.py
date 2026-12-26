"""BytePlus ModelArk Seedance 2.6 video generation: pricing, async task polling, and SSRF-checked MP4 download."""

import threading
import time
import uuid
from urllib.parse import urljoin

import httpx2
from fastapi import HTTPException

import profile_store
from app import illustration, providers, runtime, story
from app.logs import log
from models import (
    MAX_PICTURE_CHARS,
    SEEDANCE_25_FLASH_MODEL,
    SEEDANCE_25_MODEL,
    SEEDANCE_FLASH_MODEL,
    SEEDANCE_PRO_MODEL,
    Profile,
    ProposedVideo,
    UserView,
    VideoModel,
    VideoRatio,
    VideoResolution,
)

SEEDANCE_MODELS: tuple[VideoModel, ...] = (SEEDANCE_FLASH_MODEL, SEEDANCE_PRO_MODEL, SEEDANCE_25_FLASH_MODEL, SEEDANCE_25_MODEL)
RESOLUTIONS_FOR: dict[str, tuple[VideoResolution, ...]] = {
    SEEDANCE_FLASH_MODEL: ("480p", "720p", "1080p"),
    SEEDANCE_PRO_MODEL: ("720p", "1080p"),
    SEEDANCE_25_FLASH_MODEL: ("480p", "720p"),
    SEEDANCE_25_MODEL: ("480p", "720p", "1080p"),
}
VIDEO_RATIOS: tuple[VideoRatio, ...] = ("16:9", "9:16", "1:1", "4:3", "3:4", "21:9")
MIN_DURATION, MAX_DURATION = 4, 30

# Conservative USD/second estimates for ModelArk Seedance online inference (24 fps).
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
}

POLL_INTERVAL = 2.0
POLL_TIMEOUT = 360.0
MAX_GENERATED_VIDEO_BYTES = 100 * 1024 * 1024
MAX_REDIRECTS = 3


class VideoError(Exception):
    def __init__(self, detail: str, status: int | None = None) -> None:
        super().__init__(detail)
        self.detail = detail
        self.status = status


def model_name(model: str) -> str:
    return {
        SEEDANCE_FLASH_MODEL: "Seedance 2.6 Flash",
        SEEDANCE_PRO_MODEL: "Seedance 2.6",
        SEEDANCE_25_FLASH_MODEL: "Seedance 2.5 Flash",
        SEEDANCE_25_MODEL: "Seedance 2.5",
    }.get(model, model)


def price(model: str, resolution: str, duration: int) -> float | None:
    rate = _RATES_PER_SEC.get((model, resolution))
    if rate is None or not (MIN_DURATION <= duration <= MAX_DURATION):
        return None
    return round(rate * duration, 4)


def validate_params(model: str, resolution: str, ratio: str, duration: int) -> None:
    if model not in SEEDANCE_MODELS:
        raise HTTPException(422, "Choose a supported Seedance 2.6 or 2.5 model.")
    allowed = RESOLUTIONS_FOR[model]
    if resolution not in allowed:
        raise HTTPException(422, f"{model_name(model)} supports {', '.join(allowed)}.")
    if ratio not in VIDEO_RATIOS:
        raise HTTPException(422, "Choose a supported video aspect ratio.")
    if not (MIN_DURATION <= duration <= MAX_DURATION):
        raise HTTPException(422, f"Video duration must be between {MIN_DURATION} and {MAX_DURATION} seconds.")


def clean_prompt(content: str) -> str:
    prompt = story.prompt_line(content)
    if not prompt:
        raise HTTPException(422, "Describe the video first.")
    if (over := len(prompt) - MAX_PICTURE_CHARS) > 0:
        raise HTTPException(422, f"This description is {over} characters too long for one video. Shorten it and send it again.")
    return prompt


def enabled(profile: Profile) -> bool:
    return profile.video_only or profile.video_provider == "modelark"


def pin_video_only(profile: Profile) -> None:
    model: VideoModel = profile.video_model if profile.video_model in SEEDANCE_MODELS else SEEDANCE_FLASH_MODEL
    profile.base_url = illustration.MODELARK_URL
    profile.video_provider = "modelark"
    profile.video_model = model
    profile.model = model
    if profile.video_resolution not in RESOLUTIONS_FOR[model]:
        profile.video_resolution = "720p"
    profile.image_only = False
    profile.image_provider = "profile"
    profile.image_model = None
    profile.image_key_profile = ""
    profile.needs_key = True
    profile.vision = False
    profile.context_window = None


def video_key(profile: Profile, user: UserView, mine: list[Profile] | None = None) -> str | None:
    if profile.video_key_profile:
        if mine is None:
            mine = profile_store.load_store(runtime.settings, user).profiles
        shared = next(
            (p for p in mine if p.id == profile.video_key_profile and (p.image_only or (p.video_only and not p.video_key_profile))),
            None,
        )
        return providers.profile_key(shared, user) if shared else None
    if profile.video_only:
        return providers.profile_key(profile, user)
    return illustration.modelark_key(profile, user, mine)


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


def proposal(profile: Profile, prompt: str, source_image: str | None = None, note: str | None = None) -> ProposedVideo:
    model: VideoModel = profile.video_model if profile.video_model in SEEDANCE_MODELS else SEEDANCE_FLASH_MODEL
    resolution: VideoResolution = profile.video_resolution if profile.video_resolution in RESOLUTIONS_FOR[model] else "720p"
    return ProposedVideo(
        id=uuid.uuid4().hex,
        profile_id=profile.id,
        prompt=prompt[:MAX_PICTURE_CHARS],
        model=model,
        resolution=resolution,
        ratio=profile.video_ratio,
        duration=profile.video_duration,
        audio=profile.video_audio,
        price=price(model, resolution, profile.video_duration),
        source_image=source_image,
        note=note,
        max_chars=MAX_PICTURE_CHARS,
    )


def sniff_mp4(raw: bytes) -> bool:
    return len(raw) >= 12 and raw[4:8] == b"ftyp"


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
    ratio: VideoRatio,
    duration: int,
    audio: bool,
    source_image_url: str | None = None,
) -> str:
    url = f"{illustration.MODELARK_URL}/contents/generations/tasks"
    providers.ensure_public_url(url)
    content: list[dict] = [{"type": "text", "text": prompt}]
    if source_image_url:
        content.append({"type": "image_url", "role": "first_frame", "image_url": {"url": source_image_url}})
    payload = {
        "model": model,
        "content": content,
        "resolution": resolution,
        "ratio": "adaptive" if source_image_url else ratio,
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
            detail = providers.redact(" ".join(str(msg).split()), key)[:200] if msg else "Video generation failed."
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
) -> bytes | None:
    try:
        task_id = create_task(key, model, prompt, resolution, ratio, duration, audio, source_image_url=source_image_url)
        video_url = poll_task(key, task_id, model, cancelled=cancelled)
        if video_url is None:
            return None
        if cancelled and cancelled.is_set():
            return None
        return download_video(video_url, key=key)
    except HTTPException as e:
        raise VideoError(str(e.detail), status=e.status_code) from None
    except VideoError:
        raise
    except (httpx2.HTTPError, ValueError, TypeError, KeyError, OSError) as e:
        detail = providers.redact(" ".join(str(e).split()), key)[:200] or "Could not reach ModelArk."
        raise VideoError(detail, status=502) from None

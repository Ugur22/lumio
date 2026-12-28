"""BytePlus ModelArk (Seedance) task calls: verify a key, create, poll and cancel."""

import threading
import time

import httpx2
from fastapi import HTTPException

from app import illustration, providers
from app.logs import log
from app.video_catalog import model_name
from app.video_files import VideoError
from models import VideoModel, VideoRatio, VideoResolution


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


def poll_task(
    key: str,
    task_id: str,
    model: str,
    cancelled: threading.Event | None = None,
    *,
    poll_interval: float = 2.0,
    poll_timeout: float = 360.0,
) -> str | None:
    url = f"{illustration.MODELARK_URL}/contents/generations/tasks/{task_id}"
    deadline = time.monotonic() + poll_timeout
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
            if cancelled.wait(poll_interval):
                cancel_task(key, task_id)
                return None
        elif poll_interval > 0:
            time.sleep(poll_interval)


def _needs_adaptive_edit_params(err: VideoError) -> bool:
    msg = err.detail.lower()
    return "video editing" in msg or ("ratio" in msg and "duration" in msg and "adaptive" in msg)

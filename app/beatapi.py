"""What BeatAPI (api.beatapi.io) video and image generation share: file uploads and async tasks.

The key is only ever sent to BEATAPI_URL: task URLs are built from it, and redirects are not followed."""

import base64
import binascii
import threading
import time
import uuid
from typing import Literal
from urllib.parse import quote

import httpx2
from fastapi import HTTPException

from app import providers
from app.logs import log

BEATAPI_URL = "https://api.beatapi.io"
# The declared Content-Type must agree with the filename's extension, or the upload is refused.
UPLOAD_EXTENSIONS = {"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "video/mp4": "mp4", "video/quicktime": "mov"}
MAX_IMAGE_BYTES = 50 * 1024 * 1024
MAX_VIDEO_BYTES = 100 * 1024 * 1024
MAX_POLL_WAIT = 30.0
CREATE_ATTEMPTS = 4
CREATE_RETRY_WAIT = 5.0

Error = type[Exception]
Kind = Literal["video", "image"]


def _auth(key: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {key}"}


def _clean(text: object, key: str) -> str:
    return providers.redact(" ".join(str(text).split()), key)[:300]


def _status_reason(status: int, body: str, label: str, key: str) -> str:
    fixed = {
        401: "Check the BeatAPI API key in Providers.",
        402: "Out of BeatAPI credits.",
    }.get(status)
    detail = providers.readable_reason(providers.redact(" ".join(body.split()), key))[:300]
    if status == 403:
        # Several causes (no top-up yet, the key's IP allowlist, its model group), and only the reply says which one.
        return f"BeatAPI refused access to {label}: {detail or 'check your balance and key settings.'}"
    return fixed or detail or f"BeatAPI returned HTTP {status}."


def _data(resp: httpx2.Response) -> dict:
    body = resp.json()
    if not isinstance(body, dict):
        return {}
    data = body.get("data")
    return data if isinstance(data, dict) else body


def upload_file(
    key: str,
    raw: bytes,
    media_type: str,
    stem: str = "reference",
    *,
    error_cls: Error,
    cancelled: threading.Event | None = None,
) -> str | None:
    """Hosts one input file on BeatAPI and returns its URL, or None when cancelled."""
    if cancelled and cancelled.is_set():
        return None
    ext = UPLOAD_EXTENSIONS.get(media_type)
    if not ext:
        raise error_cls("BeatAPI accepts PNG, JPEG and WebP pictures and MP4 or MOV videos only.", status=409)
    limit = MAX_IMAGE_BYTES if media_type.startswith("image/") else MAX_VIDEO_BYTES
    if len(raw) > limit:
        raise error_cls(f"BeatAPI accepts files up to {limit // (1024 * 1024)} MB.", status=409)
    url = f"{BEATAPI_URL}/v1/files"
    providers.ensure_public_url(url)
    resp = httpx2.post(
        url,
        headers=_auth(key),
        data={"purpose": "input"},
        files={"file": (f"{stem}.{ext}", bytes(raw), media_type)},
        timeout=120,
        follow_redirects=False,
    )
    if resp.status_code >= 300:
        raise error_cls(_status_reason(resp.status_code, resp.text or "", "file uploads", key), status=resp.status_code)
    file_url = _data(resp).get("url")
    if not isinstance(file_url, str) or not file_url.strip().startswith("https://"):
        raise error_cls("BeatAPI did not return a URL for the uploaded file.", status=502)
    providers.ensure_public_url(file_url.strip())
    return file_url.strip()


def upload_data_url(
    key: str, image_url: str, *, error_cls: Error, cancelled: threading.Event | None = None, unreadable: str = "The picture to animate could not be read.",
) -> str | None:
    """A web URL is passed through; a `data:` picture is uploaded."""
    if image_url.startswith(("https://", "http://")):
        providers.ensure_public_url(image_url)
        return image_url
    header, _, encoded = image_url.partition(",")
    if not (header.startswith("data:") and header.endswith(";base64") and encoded):
        raise error_cls(unreadable, status=409)
    try:
        raw = base64.b64decode(encoded, validate=True)
    except (binascii.Error, ValueError):
        raise error_cls(unreadable, status=409) from None
    media_type = header[len("data:") : -len(";base64")].lower()
    return upload_file(key, raw, media_type, error_cls=error_cls, cancelled=cancelled)


def post_task(key: str, path: str, body: dict, kind: Kind) -> httpx2.Response:
    url = f"{BEATAPI_URL}{path}"
    providers.ensure_public_url(url)
    headers = _auth(key) | {"Content-Type": "application/json", "Idempotency-Key": uuid.uuid4().hex}
    # A lost reply may still have created a task. Repeating the same key and body returns that task instead of
    # billing a second one; while the first request is still running, the answer is 409 idempotency_conflict.
    for attempt in range(CREATE_ATTEMPTS):
        last = attempt == CREATE_ATTEMPTS - 1
        try:
            resp = httpx2.post(url, json=body, headers=headers, timeout=30, follow_redirects=False)
        except httpx2.TransportError:
            if last:
                raise
        else:
            if last or resp.status_code != 409 or "idempotency_conflict" not in (resp.text or ""):
                return resp
        log.warning("BeatAPI did not confirm the %s task; repeating the request with the same idempotency key", kind)
        time.sleep(CREATE_RETRY_WAIT)
    raise AssertionError("unreachable")


def created_task_id(resp: httpx2.Response, key: str, label: str, error_cls: Error, kind: Kind) -> str:
    if resp.status_code >= 300:
        raise error_cls(_status_reason(resp.status_code, resp.text or "", label, key), status=resp.status_code)
    task_id = _data(resp).get("id")
    if not isinstance(task_id, str) or not task_id.strip():
        raise error_cls(f"BeatAPI did not return {_a(kind)} task id.", status=502)
    return task_id.strip()


def _a(kind: Kind) -> str:
    return "an image" if kind == "image" else "a video"


def _task_url(task_id: str) -> str:
    return f"{BEATAPI_URL}/v1/tasks/{quote(task_id, safe='')}"


def cancel_task(key: str, task_id: str) -> None:
    """Best effort: only a queued task can be cancelled (409 task_not_queued otherwise)."""
    url = f"{_task_url(task_id)}/cancel"
    try:
        providers.ensure_public_url(url)
        httpx2.post(url, headers=_auth(key), timeout=10, follow_redirects=False)
    except Exception:
        log.debug("Best-effort cancel of BeatAPI task %s failed", task_id)


def _output_url(task: dict) -> str | None:
    output = task.get("output")
    if not isinstance(output, dict):
        return None
    media = output.get("media")
    first = media[0] if isinstance(media, list) and media else None
    for url in (first.get("url") if isinstance(first, dict) else None, output.get("url")):
        if isinstance(url, str) and url.strip():
            return url.strip()
    return None


def _failure_status(task: dict, kind: Kind) -> int:
    """Failed image tasks are refunded, so one that BeatAPI calls retryable gets the 503 the illustration worker repeats once."""
    if kind == "video":
        return 502
    if (task.get("error_code")) in ("bad_request", "content_policy_violation"):
        return 422
    return 503 if task.get("retryable") is True else 502


def _failure(task: dict, key: str, kind: Kind) -> str:
    err = task.get("error")
    err = err if isinstance(err, dict) else {}
    if (task.get("error_code") or err.get("code")) == "task_cancelled":
        return f"{kind.capitalize()} generation cancelled."
    message = task.get("error_message") or err.get("message")
    return _clean(message, key) if message else f"{kind.capitalize()} generation failed."


def _read_task(url: str, key: str, label: str, error_cls: Error) -> dict:
    """The task, or {} after a passing failure: the task is already paid for, so one bad status check must not lose it."""
    try:
        # Also refuses a name that briefly does not resolve, so it gets the same second chance.
        providers.ensure_public_url(url)
        resp = httpx2.get(url, headers=_auth(key), timeout=20, follow_redirects=False)
    except (httpx2.TransportError, HTTPException) as e:
        log.warning("BeatAPI status check failed (%s); trying again", type(e).__name__)
        return {}
    if resp.status_code == 429 or resp.status_code >= 500:
        log.warning("BeatAPI status check returned HTTP %s; trying again", resp.status_code)
        return {}
    if resp.status_code >= 300:
        raise error_cls(_status_reason(resp.status_code, resp.text or "", label, key), status=resp.status_code)
    return _data(resp) or {"status": ""}


def poll_task(
    key: str,
    task_id: str,
    model_label: str,
    error_cls: Error,
    *,
    kind: Kind = "video",
    cancelled: threading.Event | None = None,
    poll_interval: float = 2.0,
    poll_timeout: float = 360.0,
) -> str | None:
    url = _task_url(task_id)
    deadline = time.monotonic() + poll_timeout
    while True:
        if cancelled and cancelled.is_set():
            cancel_task(key, task_id)
            return None
        task = _read_task(url, key, model_label, error_cls)
        status = str(task.get("status") or "").lower()
        if task and not status:
            raise error_cls("BeatAPI returned an unexpected task status.", status=502)
        if status == "succeeded":
            if output_url := _output_url(task):
                return output_url
            raise error_cls(f"BeatAPI finished the {kind} task without {_a(kind)} URL.", status=502)
        if status == "failed":
            raise error_cls(_failure(task, key, kind), status=_failure_status(task, kind))
        if status in ("cancelled", "canceled", "expired"):
            raise error_cls(f"{kind.capitalize()} generation {status}.", status=502)
        if time.monotonic() >= deadline:
            cancel_task(key, task_id)
            raise error_cls(
                f"{kind.capitalize()} generation timed out (BeatAPI task {_clean(task_id, key)}). "
                "A task that already started is still billed, and its file is kept for 72 hours.",
                status=504,
            )
        wait = poll_interval
        hint = task.get("poll_after_seconds")
        if poll_interval > 0 and isinstance(hint, (int, float)) and hint > 0:
            wait = min(MAX_POLL_WAIT, float(hint))
        if cancelled:
            if cancelled.wait(wait):
                cancel_task(key, task_id)
                return None
        elif wait > 0:
            time.sleep(wait)

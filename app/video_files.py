"""BytePlus ModelArk Files API helpers for uploading reference videos and sniffing MP4/MOV containers."""

import threading
import time
from urllib.parse import quote

import httpx2

from app import illustration, providers
from models import VIDEO_EXTENSIONS, VideoMediaType

FILES_POLL_INTERVAL = 1.0
FILES_POLL_TIMEOUT = 120.0
_BOX_TYPES = (b"ftyp", b"moov", b"mdat", b"wide", b"free")
_MAX_FILENAME_CHARS = 120


class VideoError(Exception):
    def __init__(self, detail: str, status: int | None = None) -> None:
        super().__init__(detail)
        self.detail = detail
        self.status = status


def sniff_video(raw: bytes | bytearray) -> bool:
    """Checks for MP4/QuickTime ISO BMFF top-level box markers."""
    return len(raw) >= 12 and raw[4:8] in _BOX_TYPES


def sanitize_filename(name: str | None) -> str | None:
    if not name:
        return None
    base = name.replace("\\", "/").rsplit("/", 1)[-1]
    cleaned = "".join(ch for ch in base if ord(ch) >= 32 and ord(ch) != 127).strip()
    if not cleaned or cleaned in (".", ".."):
        return None
    return cleaned[:_MAX_FILENAME_CHARS].strip() or None


def _file_error_reason(status: int, body: str, key: str) -> str:
    default = providers.readable_reason(providers.redact(" ".join(body.split()), key))[:200]
    return {
        401: "Check the ModelArk API key in Providers.",
        402: "Out of ModelArk credits.",
        403: "Check ModelArk Files API access for your API key.",
    }.get(status, default or f"ModelArk Files API returned HTTP {status}.")


def _file_failure_detail(body: dict, status: str, key: str) -> str:
    err = body.get("error")
    msg = err.get("message") if isinstance(err, dict) else (err if isinstance(err, str) else None)
    if msg:
        return providers.redact(" ".join(str(msg).split()), key)[:200]
    return f"Reference video processing {status}."


def _download_url(body: dict) -> str | None:
    url = body.get("download_url")
    return url.strip() if isinstance(url, str) and url.strip() else None


def upload_reference_video(
    key: str,
    raw: bytes,
    media_type: VideoMediaType,
    filename: str | None = None,
    cancelled: threading.Event | None = None,
) -> str | None:
    """Uploads a reference video to ModelArk's Files API (purpose=agent) and returns its presigned download URL."""
    if cancelled and cancelled.is_set():
        return None
    ext = VIDEO_EXTENSIONS.get(media_type, "mp4")
    safe_name = sanitize_filename(filename) or f"reference.{ext}"
    url = f"{illustration.MODELARK_URL}/files"
    providers.ensure_public_url(url)
    resp = httpx2.post(
        url,
        headers={"Authorization": f"Bearer {key}"},
        data={"purpose": "agent"},
        files={"file": (safe_name, raw, media_type)},
        timeout=120,
        follow_redirects=False,
    )
    if resp.status_code >= 400:
        raise VideoError(_file_error_reason(resp.status_code, resp.text or "", key), status=resp.status_code)
    body = resp.json()
    file_id = body.get("id") if isinstance(body, dict) else None
    if not isinstance(file_id, str) or not file_id.strip():
        raise VideoError("ModelArk did not return a file id.", status=502)
    file_id = file_id.strip()
    status = body.get("status")
    if status == "active":
        if dl := _download_url(body):
            return dl
    if status in ("failed", "expired", "deleted", "cancelled"):
        raise VideoError(_file_failure_detail(body, status, key), status=502)

    poll_url = f"{illustration.MODELARK_URL}/files/{quote(file_id, safe='')}"
    deadline = time.monotonic() + FILES_POLL_TIMEOUT
    while True:
        if cancelled and cancelled.is_set():
            return None
        providers.ensure_public_url(poll_url)
        poll_resp = httpx2.get(
            poll_url,
            headers={"Authorization": f"Bearer {key}"},
            timeout=20,
            follow_redirects=False,
        )
        if poll_resp.status_code >= 400:
            raise VideoError(_file_error_reason(poll_resp.status_code, poll_resp.text or "", key), status=poll_resp.status_code)
        poll_body = poll_resp.json()
        if not isinstance(poll_body, dict):
            raise VideoError("ModelArk returned an unexpected file status.", status=502)
        poll_status = poll_body.get("status")
        if poll_status == "active":
            dl = _download_url(poll_body)
            if not dl:
                raise VideoError("ModelArk did not return a download URL for the uploaded reference video.", status=502)
            return dl
        if poll_status in ("failed", "expired", "deleted", "cancelled"):
            raise VideoError(_file_failure_detail(poll_body, poll_status, key), status=502)
        if time.monotonic() >= deadline:
            raise VideoError("Reference video processing timed out. Try again.", status=504)
        if cancelled:
            if cancelled.wait(FILES_POLL_INTERVAL):
                return None
        elif FILES_POLL_INTERVAL > 0:
            time.sleep(FILES_POLL_INTERVAL)

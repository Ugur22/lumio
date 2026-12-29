"""Alibaba Cloud Model Studio (Frankfurt) async video generation for HappyWan and Wan 3.0."""

import json
import re
import threading
import time
from urllib.parse import urlsplit

import httpx2
from fastapi import HTTPException

from app import providers
from app.logs import log
from models import VideoModel, VideoRatio, VideoResolution

FRANKFURT_HOST = "eu-central-1.maas.aliyuncs.com"
_WORKSPACE_RE = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$")


def normalize_workspace(raw: str) -> str:
    """Accepts a raw Workspace ID or a pasted Frankfurt Model Studio URL and returns the validated workspace label."""
    text = (raw or "").strip()
    if not text:
        raise HTTPException(422, "Enter your Alibaba Cloud Frankfurt workspace ID.")
    if "://" in text or "." in text or "/" in text:
        host = (urlsplit(text if "://" in text else f"https://{text}").hostname or "").lower()
        suffix = f".{FRANKFURT_HOST}"
        if not host.endswith(suffix):
            raise HTTPException(422, f"Enter a Frankfurt workspace ID (from https://<WorkspaceId>.{FRANKFURT_HOST}).")
        text = host[: -len(suffix)]
    if not _WORKSPACE_RE.fullmatch(text):
        raise HTTPException(422, f"Enter a valid Frankfurt workspace ID (letters, numbers, and hyphens from https://<WorkspaceId>.{FRANKFURT_HOST}).")
    return text.lower()


def workspace_base_url(workspace: str) -> str:
    return f"https://{normalize_workspace(workspace)}.{FRANKFURT_HOST}"


def _dashscope_reason(body: str, key: str) -> str:
    text = providers.redact(" ".join(body.split()), key)
    try:
        parsed = json.loads(text)
    except ValueError:
        return providers.readable_reason(text)[:200]
    if isinstance(parsed, dict):
        msg = parsed.get("message")
        if isinstance(msg, str) and msg.strip():
            return " ".join(msg.split())[:200]
    return providers.readable_reason(text)[:200]


def _status_reason(status: int, body: str, model_label: str, key: str) -> str:
    default = _dashscope_reason(body, key)
    return {
        401: "Check the Alibaba Cloud API key in Providers.",
        402: "Out of Alibaba Cloud Model Studio credits.",
        403: f"Check access to {model_label} in your Frankfurt workspace.",
    }.get(status, default or f"Alibaba Cloud Model Studio returned HTTP {status}.")


def _headers(key: str, *, async_task: bool = False) -> dict[str, str]:
    headers = {"Authorization": f"Bearer {key}", "Content-Type": "application/json"}
    if async_task:
        headers["X-DashScope-Async"] = "enable"
    return headers


def create_task(
    base_url: str,
    key: str,
    model: VideoModel,
    model_label: str,
    prompt: str,
    resolution: VideoResolution,
    ratio: VideoRatio,
    duration: int,
    audio: bool,
    error_cls: type[Exception],
    source_image_url: str | None = None,
) -> str:
    url = f"{base_url}/api/v1/services/aigc/video-generation/video-synthesis"
    providers.ensure_public_url(url)
    input_body: dict = {"prompt": prompt}
    if source_image_url:
        input_body["media"] = [{"type": "first_frame", "url": source_image_url}]
    payload = {
        "model": model,
        "input": input_body,
        "parameters": {
            "resolution": resolution.upper(),
            "ratio": "adaptive" if source_image_url else ratio,
            "duration": duration,
            "audio": audio,
            "watermark": False,
        },
    }
    resp = httpx2.post(url, json=payload, headers=_headers(key, async_task=True), timeout=30, follow_redirects=False)
    if resp.status_code >= 400:
        raise error_cls(_status_reason(resp.status_code, resp.text or "", model_label, key), status=resp.status_code)
    body = resp.json()
    output = body.get("output") if isinstance(body, dict) else None
    task_id = output.get("task_id") if isinstance(output, dict) else None
    if not isinstance(task_id, str) or not task_id.strip():
        raise error_cls("Alibaba Cloud Model Studio did not return a video task id.", status=502)
    return task_id.strip()


def cancel_task(base_url: str, key: str, task_id: str) -> None:
    url = f"{base_url}/api/v1/tasks/{task_id}/cancel"
    try:
        providers.ensure_public_url(url)
        httpx2.post(url, headers={"Authorization": f"Bearer {key}"}, timeout=10, follow_redirects=False)
    except Exception:
        log.debug("Best-effort cancel of Alibaba video task %s failed", task_id)


def _read_task(url: str, key: str, label: str, error_cls: type[Exception]) -> object | None:
    """The reply, or None after a passing failure: the task is already paid for, so one bad status check must not lose it."""
    try:
        # Also refuses a name that briefly does not resolve, so it gets the same second chance.
        providers.ensure_public_url(url)
        resp = httpx2.get(url, headers={"Authorization": f"Bearer {key}"}, timeout=20, follow_redirects=False)
    except (httpx2.TransportError, HTTPException) as e:
        log.warning("Alibaba status check failed (%s); trying again", type(e).__name__)
        return None
    if resp.status_code == 429 or resp.status_code >= 500:
        log.warning("Alibaba status check returned HTTP %s; trying again", resp.status_code)
        return None
    if resp.status_code >= 400:
        raise error_cls(_status_reason(resp.status_code, resp.text or "", label, key), status=resp.status_code)
    return resp.json()


def poll_task(
    base_url: str,
    key: str,
    task_id: str,
    model_label: str,
    error_cls: type[Exception],
    *,
    cancelled: threading.Event | None = None,
    poll_interval: float = 2.0,
    poll_timeout: float = 360.0,
) -> str | None:
    url = f"{base_url}/api/v1/tasks/{task_id}"
    deadline = time.monotonic() + poll_timeout
    while True:
        if cancelled and cancelled.is_set():
            cancel_task(base_url, key, task_id)
            return None
        body = _read_task(url, key, model_label, error_cls)
        output = body.get("output") if isinstance(body, dict) else None
        if body is not None and not isinstance(output, dict):
            raise error_cls("Alibaba Cloud Model Studio returned an unexpected task status.", status=502)
        output = output or {}
        status = str(output.get("task_status") or "").upper()
        if status == "SUCCEEDED":
            video_url = output.get("video_url")
            if not isinstance(video_url, str) or not video_url.strip():
                raise error_cls("Alibaba Cloud Model Studio finished the video task without a video URL.", status=502)
            return video_url.strip()
        if status == "FAILED":
            msg = output.get("message") or (body or {}).get("message")
            detail = providers.redact(" ".join(str(msg).split()), key)[:200] if msg else "Video generation failed."
            raise error_cls(detail, status=502)
        if status in ("CANCELED", "CANCELLED", "UNKNOWN"):
            raise error_cls(f"Video generation {status.lower()}.", status=502)
        if time.monotonic() >= deadline:
            raise error_cls("Video generation timed out. Check your Alibaba Cloud Model Studio console.", status=504)
        if cancelled:
            if cancelled.wait(poll_interval):
                cancel_task(base_url, key, task_id)
                return None
        elif poll_interval > 0:
            time.sleep(poll_interval)

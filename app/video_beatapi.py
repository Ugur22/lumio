"""BeatAPI video generation: its request payloads. Uploads and tasks are in `beatapi.py`."""

import threading

from app import beatapi, video_files
from app.beatapi import BEATAPI_URL as BEATAPI_URL
from app.beatapi import poll_task as poll_task
from app.logs import log
from app.video_catalog import BEATAPI_WAN_MODELS
from models import (
    SEEDANCE_25_FLASH_MODEL,
    SEEDANCE_25_MODEL,
    SEEDANCE_FLASH_MODEL,
    SEEDANCE_PRO_MODEL,
    WAN3_MODEL,
    WAN3_PRIME_MODEL,
    VideoMediaType,
    VideoModel,
    VideoRatio,
    VideoResolution,
)

TASKS_PATH = "/v1/videos/tasks"
# Lumio's ids are ModelArk's and Alibaba's; HappyWan's are the same everywhere.
BEATAPI_IDS: dict[str, str] = {
    WAN3_MODEL: "wan-3.0",
    WAN3_PRIME_MODEL: "wan-3.0-prime",
    SEEDANCE_FLASH_MODEL: "seedance-2.6-flash",
    SEEDANCE_PRO_MODEL: "seedance-2.6",
    SEEDANCE_25_FLASH_MODEL: "seedance-2.5-flash",
    SEEDANCE_25_MODEL: "seedance-2.5",
}


def upload_file(
    key: str, raw: bytes, media_type: str, filename: str | None = None, *, error_cls: beatapi.Error, cancelled: threading.Event | None = None,
) -> str | None:
    stem = (video_files.sanitize_filename(filename) or "reference").rsplit(".", 1)[0] or "reference"
    return beatapi.upload_file(key, raw, media_type, stem, error_cls=error_cls, cancelled=cancelled)


def _ratio_refused(body: str) -> bool:
    # Not a bare "ratio": that is also part of "duration".
    text = body.lower()
    return any(word in text for word in ("aspect_ratio", "aspect ratio", "adaptive"))


def create_task(
    key: str,
    model: VideoModel,
    model_label: str,
    prompt: str,
    resolution: VideoResolution,
    ratio: VideoRatio,
    duration: int,
    audio: bool,
    error_cls: beatapi.Error,
    *,
    source_image_urls: list[str] | tuple[str, ...] = (),
    source_video_urls: list[str] | tuple[str, ...] = (),
) -> str:
    payload: dict = {"model": BEATAPI_IDS.get(model, model), "prompt": prompt, "resolution": resolution, "duration": duration}
    wan = model in BEATAPI_WAN_MODELS
    if not wan:
        payload["generate_audio"] = audio
    # A first frame (`images`) and `reference_*` are mutually exclusive. With a first frame BeatAPI picks the ratio
    # nearest the picture and refuses the request if one is sent.
    if wan:
        # Wan never follows the picture's shape: without a ratio, even an upright picture becomes a 16:9 video.
        payload["aspect_ratio"] = ratio
        if source_image_urls:
            payload["images"] = list(source_image_urls)
        if source_video_urls:
            payload["reference_videos"] = list(source_video_urls)
    elif source_video_urls or len(source_image_urls) > 1:
        payload["aspect_ratio"] = ratio
        if source_image_urls:
            payload["reference_images"] = list(source_image_urls)
        if source_video_urls:
            payload["reference_videos"] = list(source_video_urls)
    elif source_image_urls:
        payload["images"] = [source_image_urls[0]]
    else:
        payload["aspect_ratio"] = ratio

    resp = beatapi.post_task(key, TASKS_PATH, payload, "video")
    # Editing or extending a clip does not take a ratio. Only a refused creation is repeated: once a task exists, a
    # second one would be billed too. Wan always takes a ratio, and would silently make a 16:9 video without one.
    if resp.status_code == 400 and source_video_urls and not wan and _ratio_refused(resp.text or ""):
        log.info("BeatAPI refused the aspect ratio for a reference video task; retrying without it")
        resp = beatapi.post_task(key, TASKS_PATH, {k: v for k, v in payload.items() if k != "aspect_ratio"}, "video")
    return beatapi.created_task_id(resp, key, model_label, error_cls, "video")


def generate(
    key: str,
    model: VideoModel,
    model_label: str,
    prompt: str,
    resolution: VideoResolution,
    ratio: VideoRatio,
    duration: int,
    audio: bool,
    error_cls: beatapi.Error,
    *,
    source_image_urls: list[str] | tuple[str, ...] = (),
    source_videos: list[tuple[bytes, VideoMediaType, str | None]] | tuple[tuple[bytes, VideoMediaType, str | None], ...] = (),
    cancelled: threading.Event | None = None,
    poll_interval: float = 2.0,
    poll_timeout: float = 360.0,
) -> str | None:
    """Uploads the inputs, creates one task and waits for it; returns the video's URL, or None when cancelled."""
    if model in BEATAPI_WAN_MODELS and source_image_urls and source_videos:
        raise error_cls(f"{model_label} on BeatAPI takes pictures or clips, not both. Choose HappyWan or Seedance instead.", status=409)
    images: list[str] = []
    for source in source_image_urls:
        hosted = beatapi.upload_data_url(key, source, error_cls=error_cls, cancelled=cancelled)
        if hosted is None:
            return None
        images.append(hosted)
    videos: list[str] = []
    for raw, media_type, filename in source_videos:
        hosted = upload_file(key, raw, media_type, filename, error_cls=error_cls, cancelled=cancelled)
        if hosted is None:
            return None
        videos.append(hosted)
    if cancelled and cancelled.is_set():
        return None
    task_id = create_task(
        key, model, model_label, prompt, resolution, ratio, duration, audio, error_cls,
        source_image_urls=images, source_video_urls=videos,
    )
    return poll_task(
        key, task_id, model_label, error_cls, cancelled=cancelled, poll_interval=poll_interval, poll_timeout=poll_timeout,
    )

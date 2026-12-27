import base64
import logging
import re
import shutil
import time
import uuid
from pathlib import Path

from models import IMAGE_EXTENSIONS, VIDEO_EXTENSIONS, ImageData, ImageRef, Settings, VideoMediaType, VideoRef

log = logging.getLogger("dolphinllm")

DAY = 24 * 60 * 60


def chat_dir(settings: Settings, chat_id: str) -> Path:
    return settings.images_dir / chat_id


def image_path(settings: Settings, chat_id: str, ref: ImageRef) -> Path:
    return chat_dir(settings, chat_id) / f"{ref.id}.{IMAGE_EXTENSIONS[ref.media_type]}"


def video_path(settings: Settings, chat_id: str, ref: VideoRef) -> Path:
    return chat_dir(settings, chat_id) / f"{ref.id}.{VIDEO_EXTENSIONS.get(ref.media_type, 'mp4')}"


def save_video(
    settings: Settings,
    chat_id: str,
    raw: bytes,
    media_type: VideoMediaType = "video/mp4",
    filename: str | None = None,
) -> VideoRef:
    ref = VideoRef(id=uuid.uuid4().hex, media_type=media_type, filename=filename)
    path = video_path(settings, chat_id, ref)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(raw)
    return ref


def find_uploaded_video(settings: Settings, chat_id: str, video_id: str) -> VideoRef | None:
    if not re.fullmatch(r"[0-9a-f]{32}", video_id):
        return None
    folder = chat_dir(settings, chat_id)
    for media_type, ext in VIDEO_EXTENSIONS.items():
        if (folder / f"{video_id}.{ext}").is_file():
            return VideoRef(id=video_id, media_type=media_type)  # type: ignore[arg-type]
    return None


def read_video(settings: Settings, chat_id: str, ref: VideoRef) -> bytes | None:
    try:
        return video_path(settings, chat_id, ref).read_bytes()
    except FileNotFoundError:
        return None


def delete_videos(settings: Settings, chat_id: str, refs: list[VideoRef]) -> None:
    """Removes video files saved for a reply that never reached the chat."""
    for ref in refs:
        video_path(settings, chat_id, ref).unlink(missing_ok=True)
    try:
        chat_dir(settings, chat_id).rmdir()  # only succeeds when empty
    except OSError:
        pass


def save_images(settings: Settings, chat_id: str, images: list[ImageData], refs: list[ImageRef] | None = None) -> list[ImageRef]:
    saved = []
    for idx, image in enumerate(images):
        ref = refs[idx] if refs is not None else ImageRef(id=uuid.uuid4().hex, media_type=image.media_type)
        path = image_path(settings, chat_id, ref)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(base64.b64decode(image.data))
        saved.append(ref)
    return saved


def data_url(settings: Settings, chat_id: str, ref: ImageRef) -> str | None:
    """None once the file has been pruned, so callers can degrade to a placeholder."""
    path = image_path(settings, chat_id, ref)
    try:
        raw = path.read_bytes()
    except FileNotFoundError:
        return None
    return f"data:{ref.media_type};base64,{base64.b64encode(raw).decode()}"


def delete_images(settings: Settings, chat_id: str, refs: list[ImageRef]) -> None:
    """Removes files saved for a reply that never reached the chat."""
    for ref in refs:
        image_path(settings, chat_id, ref).unlink(missing_ok=True)
    try:
        chat_dir(settings, chat_id).rmdir()  # only succeeds when empty
    except OSError:
        pass


def delete_chat_images(settings: Settings, chat_id: str) -> None:
    shutil.rmtree(chat_dir(settings, chat_id), ignore_errors=True)


def prune(settings: Settings, now: float | None = None) -> int:
    """Deletes images past the retention period and returns how many went."""
    cutoff = (now if now is not None else time.time()) - settings.image_retention_days * DAY
    removed = 0
    if not settings.images_dir.exists():
        return removed
    for folder in settings.images_dir.iterdir():
        if not folder.is_dir():
            continue
        for file in folder.iterdir():
            try:
                if file.stat().st_mtime < cutoff:
                    file.unlink()
                    removed += 1
            except OSError:
                log.warning("Could not prune %s", file.name)
        try:
            folder.rmdir()  # only succeeds when empty
        except OSError:
            pass
    return removed

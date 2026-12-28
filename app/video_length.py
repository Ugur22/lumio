"""Length of stored MP4/MOV reference clips, read from the file header. BeatAPI bills reference footage per second."""

import os
from pathlib import Path
from typing import BinaryIO

import images
from app import runtime


def _find_box(file: BinaryIO, name: bytes, end: int) -> int | None:
    """Moves to the content of the first box called `name` before `end`; returns where that box ends."""
    while (start := file.tell()) + 8 <= end:
        header = file.read(8)
        if len(header) < 8:
            return None
        size, content = int.from_bytes(header[:4], "big"), 8
        if size == 1:  # a 64-bit size follows the name
            size, content = int.from_bytes(file.read(8), "big"), 16
        elif size == 0:  # the box runs to the end of the file
            size = end - start
        if size < content or start + size > end:
            return None
        if header[4:] == name:
            return start + size
        file.seek(start + size)
    return None


def clip_seconds(path: Path) -> int | None:
    """Whole seconds, rounded up as they are billed; None when the header does not say."""
    try:
        with path.open("rb") as file:
            moov_end = _find_box(file, b"moov", os.fstat(file.fileno()).st_size)
            if moov_end is None or _find_box(file, b"mvhd", moov_end) is None:
                return None
            wide = file.read(4)[:1] == b"\x01"
            file.seek(16 if wide else 8, os.SEEK_CUR)  # creation and modification time
            scale = int.from_bytes(file.read(4), "big")
            width = 8 if wide else 4
            raw = file.read(width)
    except OSError:
        return None
    length = int.from_bytes(raw, "big")
    if len(raw) < width or not scale or not length or raw == b"\xff" * width:
        return None
    return -(-length // scale)


def reference_seconds(chat_id: str, video_ids: list[str] | tuple[str, ...]) -> int | None:
    """Billed seconds of all reference clips together; None when one of them cannot be measured."""
    total = 0
    for video_id in dict.fromkeys(video_ids):
        ref = images.find_uploaded_video(runtime.settings, chat_id, video_id)
        seconds = clip_seconds(images.video_path(runtime.settings, chat_id, ref)) if ref else None
        if seconds is None:
            return None
        total += seconds
    return total

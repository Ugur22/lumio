import asyncio
import json

import images
import storage
from app import runtime
from app.logs import log
from models import Brainstorm, Chat, FailedImage, FailedVideo, ImageData, ImageRef, Message, ProposedImage, ProposedVideo, Source, Usage, VideoRef


def make_title(content: str, limit: int = 50) -> str:
    text = " ".join(content.split())
    if len(text) <= limit:
        return text or "Image"
    cut = text[:limit].rsplit(" ", 1)[0] if " " in text[:limit] else text[:limit]
    return cut.rstrip(" ,;:-") + "…"


def sse(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


def append_turn(
    chat: Chat,
    lease: storage.Lease,
    content: str,
    reply: str,
    sources: list[Source],
    uploads: list[ImageData] = (),
    query: str | None = None,
    usage: Usage | None = None,
    reply_images: list[ImageRef] = (),
    rev: int | None = None,
    failed_images: list[FailedImage] = (),
    system_note: str | None = None,
    proposed_images: list[ProposedImage] = (),
    brainstorm: Brainstorm | None = None,
    reply_videos: list[VideoRef] = (),
    failed_videos: list[FailedVideo] = (),
    proposed_videos: list[ProposedVideo] = (),
    upload_refs: list[ImageRef] = (),
    uploaded_videos: list[VideoRef] | tuple[VideoRef, ...] = (),
) -> Chat:
    """Adds the question and its reply to the stored chat.

    Raises storage.ChatNotFound if it was deleted meanwhile and storage.LeaseLost if `lease` no longer owns the chat;
    either way nothing is stored and the files saved for the uploads are removed.
    """
    refs = images.save_images(runtime.settings, chat.id, list(uploads), refs=list(upload_refs) or None)
    try:
        return runtime.db.append_generated(
            lease,
            [
                Message(role="user", content=content, sources=sources, images=refs, videos=list(uploaded_videos), query=query),
                Message(role="assistant", content=reply, images=list(reply_images), failed_images=list(failed_images),
                        proposed_images=list(proposed_images), videos=list(reply_videos), failed_videos=list(failed_videos),
                        proposed_videos=list(proposed_videos), system_note=system_note, brainstorm=brainstorm),
            ],
            title=make_title(content),
            usage=usage,
            rev=rev,
        )
    except BaseException:
        images.delete_images(runtime.settings, chat.id, [*refs, *reply_images])
        images.delete_videos(runtime.settings, chat.id, list(reply_videos))
        raise


class StopReport:
    """Where a cancelled stream_reply leaves its last frame (done if the partial reply was saved, else error), so the
    job can close its readers with a terminal event instead of a silent end."""

    def __init__(self) -> None:
        self.frame: str | None = None
        self.event = asyncio.Event()

    def set(self, frame: str) -> None:
        if self.frame is None:
            self.frame = frame
            self.event.set()


def save_failure(e: BaseException) -> str:
    """The `error` frame for a save that did not happen."""
    if isinstance(e, storage.ChatNotFound):
        return sse("error", {"detail": "This chat was deleted while the reply was being written"})
    if isinstance(e, storage.LeaseLost):
        log.warning("Reply not saved: its generation lease expired or was taken over")
        return sse("error", {"detail": "This reply was not saved because another request took over this chat. Try again."})
    log.error("Could not save the reply", exc_info=e)
    return sse("error", {"detail": "The reply could not be saved. Try again."})

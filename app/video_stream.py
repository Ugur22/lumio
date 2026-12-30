"""Streaming SSE reply for video-only profiles."""

import asyncio
import sqlite3
import threading
import uuid
from collections.abc import AsyncIterator

from fastapi.concurrency import run_in_threadpool

import images
import storage
from app import illustration, runtime, story, streaming, threads, video
from app.image_usage import SessionUsage
from app.logs import log
from models import Chat, FailedVideo, ImageData, ImageRef, Message, Profile, ProposedVideo, VideoMediaType, VideoRef, utcnow


def _done_frame(saved: Chat) -> str:
    return streaming.sse(
        "done",
        saved.model_dump(mode="json")
        | {"usage": None, "context": story.context_info(saved, None).model_dump()},
    )


async def stream_reply(
    chat: Chat,
    content: str,
    prompt: str,
    profile: Profile,
    key: str,
    usage: SessionUsage,
    *,
    confirm: bool,
    lease: storage.Lease,
    rev: int | None = None,
    report: streaming.StopReport | None = None,
    base_url: str | None = None,
    uploaded_videos: list[VideoRef] | tuple[VideoRef, ...] = (),
    uploads: list[ImageData] | tuple[ImageData, ...] = (),
    upload_refs: list[ImageRef] | tuple[ImageRef, ...] = (),
    pending_image_urls: list[str] | tuple[str, ...] = (),
) -> AsyncIterator[str]:
    cancelled = threading.Event()
    finished = False
    saving = False
    committed = False
    stored: list[VideoRef] = []
    save_task: asyncio.Future | None = None

    try:
        offer = video.proposal(
            profile, prompt,
            source_videos=[ref.id for ref in uploaded_videos],
            source_images=[ref.id for ref in upload_refs],
            chat_id=chat.id,
        )
        if confirm or video.cost_unknown(offer):
            reply_text = f"[[vid:{offer.id}]]"
            videos: list[VideoRef] = []
            proposals: list[ProposedVideo] = [offer]
            failures: list[FailedVideo] = []
        else:
            source_payloads: list[tuple[bytes, VideoMediaType, str | None]] = []
            for vref in uploaded_videos:
                raw_ref = images.read_video(runtime.settings, chat.id, vref)
                if raw_ref is None:
                    finished = True
                    yield streaming.sse("error", {"detail": "An attached reference video is no longer available. Upload it again."})
                    return
                source_payloads.append((raw_ref, vref.media_type, vref.filename))
            if not await threads.run_stoppable(usage.wait_for_slot, profile.image_budget):
                finished = True
                yield streaming.sse("error", {"detail": illustration.BUDGET_REACHED})
                return
            try:
                raw = await threads.run_stoppable(
                    video.generate_video, key, offer.model, prompt, offer.resolution, offer.ratio, offer.duration, offer.audio, cancelled,
                    source_videos=source_payloads,
                    source_image_urls=pending_image_urls,
                    provider=video.video_provider(profile), base_url=base_url,
                )
            except video.VideoError as err:
                log.warning("Video generation failed (%s: %s) for prompt %r", err.status, err.detail, prompt[:200])
                failure = FailedVideo(id=uuid.uuid4().hex, profile_id=profile.id, prompt=prompt, status=err.status, detail=err.detail)
                reply_text, videos, proposals, failures = f"[[vid:{failure.id}]]", [], [], [failure]
            else:
                if raw is None:
                    return
                ref = images.save_video(runtime.settings, chat.id, raw).model_copy(
                    update={
                        "prompt": prompt,
                        "model": offer.model,
                        "resolution": offer.resolution,
                        "ratio": offer.ratio,
                        "duration": offer.duration,
                        "audio": offer.audio,
                        "source_image": offer.source_image,
                        "source_images": offer.source_images,
                        "source_videos": offer.source_videos,
                        "created": utcnow(),
                    }
                )
                stored.append(ref)
                usage.charge(offer.price, generated=True)
                reply_text, videos, proposals, failures = f"[[vid:{ref.id}]]", [ref], [], []
            finally:
                usage.release()

        finished = True

        def save_and_release() -> Chat:
            saved_img_refs = images.save_images(runtime.settings, chat.id, list(uploads), refs=list(upload_refs) or None) if uploads else []
            try:
                note = usage.note(profile.image_budget)
                saved = runtime.db.append_generated(
                    lease,
                    [
                        Message(role="user", content=content, images=saved_img_refs, videos=list(uploaded_videos)),
                        Message(role="assistant", content=reply_text, videos=videos, proposed_videos=proposals, failed_videos=failures, system_note=note),
                    ],
                    title=streaming.make_title(content),
                    rev=rev,
                )
                if note:
                    usage.notified = profile.image_budget
                return saved
            except BaseException:
                images.delete_images(runtime.settings, chat.id, saved_img_refs)
                images.delete_videos(runtime.settings, chat.id, stored)
                raise
            finally:
                lease.release()

        saving = True
        save_task = asyncio.ensure_future(run_in_threadpool(save_and_release))
        try:
            saved = await asyncio.shield(save_task)
        except (storage.ChatNotFound, storage.LeaseLost, sqlite3.Error) as e:
            yield streaming.save_failure(e)
            return
        committed = True
        yield _done_frame(saved)
    finally:
        try:
            cancelled.set()
            if not finished:
                last = streaming.sse("error", {"detail": "Stopped before the video was ready. It may still be billed if it was already being rendered."})
                if report:
                    report.set(last)
            elif saving and not committed and report and save_task is not None:
                def settle(t: asyncio.Future) -> None:
                    report.set(streaming.save_failure(t.exception()) if t.exception() else _done_frame(t.result()))

                if save_task.done():
                    settle(save_task)
                else:
                    save_task.add_done_callback(settle)
        finally:
            if not saving and not committed:
                images.delete_videos(runtime.settings, chat.id, stored)
            if not saving:
                lease.release()

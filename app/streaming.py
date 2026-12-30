"""Streaming a reply to the client as server-sent events, illustrating it, and saving the finished turn."""

import asyncio
import json
import sqlite3
from collections.abc import AsyncIterator

from fastapi.concurrency import run_in_threadpool
from openai import OpenAIError

import images
import storage
from app import providers, runtime, threads, video_chat
from app.brainstorm import idea_of
from app.directives import DirectiveFilter
from app.illustration import Illustrator
from app.logs import log
from app.story import OPENER, context_info, scan_directives, strip_directives, tidy, unclosed_reason
from models import Brainstorm, Chat, FailedImage, FailedVideo, ImageData, ImageRef, Message, ProposedImage, ProposedVideo, Source, Usage, VideoRef

EMPTY_REPLY = "The model returned no answer. Try again or rephrase."
MAX_ILLUSTRATIONS = 3
MAX_PER_REPLY = f"at most {MAX_ILLUSTRATIONS} pictures per reply"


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


async def stream_reply(
    chat: Chat,
    content: str,
    stream,
    sources: list[Source],
    notes: list[str],
    uploads: list[ImageData] = (),
    query: str | None = None,
    window: int | None = None,
    illustrate: Illustrator | None = None,
    video_worker: video_chat.ChatVideoWorker | None = None,
    *,
    lease: storage.Lease,
    rev: int | None = None,
    trial_call: storage.TrialCall | None = None,
    key: str | None = None,
    report: StopReport | None = None,
    upload_refs: list[ImageRef] = (),
    uploaded_videos: list[VideoRef] | tuple[VideoRef, ...] = (),
) -> AsyncIterator[str]:
    parts: list[str] = []
    received = False  # any delta, reasoning included: the provider has already spent tokens on it
    usage: Usage | None = None
    reasoning = False
    finish_reason = None
    finished = False
    saving = False  # the final save runs in a worker thread that outlives a cancelled job and then releases the lease
    committed = False
    chunks = None
    slots: list[tuple[int, int, asyncio.Task | None]] = []  # (start, end, image task) of each directive, in text order
    tasks: list[asyncio.Task] = []
    ready: list[str] = []  # frames written by image tasks, flushed by this generator
    stored: list[ImageRef] = []
    scanned = 0
    brainstorming = False
    hidden = DirectiveFilter()  # used only when illustrate is off
    hidden_video = video_chat.VideoDirectiveFilter()  # used only when video is off
    fetch: asyncio.Future | None = None

    def dropped(prompt: str, why: str) -> None:
        log.warning("Illustration dropped (%s) for prompt %r", why, prompt[:200])
        ready.append(sse("illustration_failed", {"prompt": prompt[:200], "status": None, "detail": why}))

    async def make_image(directive: str) -> ImageRef | FailedImage | ProposedImage | None:
        try:
            prompt, sources = illustrate.resolve_sources(directive)
            edit_of = sources[0] if sources else None
            if illustrate.confirm:
                data = await run_in_threadpool(illustrate.propose, prompt, edit_of, sources)
            else:
                data = await run_in_threadpool(illustrate.generate, prompt, edit_of, False, sources)
        except LookupError as e:
            data = illustrate.missing(directive, str(e))
        if data is None or isinstance(data, ProposedImage):
            return data
        if isinstance(data, FailedImage):
            if illustrate.profile.image_only or data.status in (401, 402, 403, 410, 422, 429, 503):
                ready.append(sse("illustration_failed", data.model_dump()))
                return data
            ready.append(sse("illustration_failed", data.model_dump(include={"prompt", "status", "detail"})))
            return None
        sent_size = illustrate.profile.image_size if (illustrate.profile.image_provider == "modelark" or providers.is_venice(illustrate.profile)) else None
        ref = images.save_images(runtime.settings, chat.id, [data])[0].model_copy(
            update={"prompt": prompt, "model": illustrate.profile.image_model, "size": sent_size, "edit_of": edit_of, "edit_sources": sources})
        stored.append(ref)
        ready.append(sse("image", ref.model_dump()))
        return ref

    def start_images(final: bool = False) -> None:
        # A directive split across chunks starts once its `]]` arrives; one still open is looked at again with the next chunk.
        nonlocal scanned, brainstorming
        text = "".join(parts)
        events, pending = scan_directives(text, scanned, final)
        scanned = pending if pending is not None else (events[-1][1] if events else scanned)
        for start, end, prompt in events:
            idea = idea_of(prompt) if prompt and illustrate.start_brainstorm else None
            if brainstorming:
                pass
            elif idea is not None:
                brainstorming = True
                task = asyncio.ensure_future(run_in_threadpool(illustrate.start_brainstorm, *illustrate.picture_to_improve(idea)))
                tasks.append(task)
                slots.append((start, end, task))
                continue
            elif prompt is None:
                dropped(text[start + len(OPENER) : end].strip(), unclosed_reason(text, start, finish_reason == "length"))
            elif not prompt or len(tasks) >= MAX_ILLUSTRATIONS:
                # Removed on purpose, so the client is told instead of left with a skeleton that never fills.
                dropped(prompt, "the picture description was empty" if not prompt else MAX_PER_REPLY)
            else:
                task = asyncio.ensure_future(make_image(prompt))
                tasks.append(task)
                slots.append((start, end, task))
                continue
            slots.append((start, end, None))

    save_task: asyncio.Future | None = None

    def done_frame(saved: Chat) -> str:
        # Extra keys are additive: the chat fields stay where the existing frontend reads them.
        return sse(
            "done",
            saved.model_dump(mode="json")
            | {
                "usage": usage.model_dump() if usage else None,
                "context": context_info(saved, window).model_dump(),
            }
            | ({"trial": {"remaining": trial_call.remaining}} if trial_call else {}),
        )

    def flush() -> list[str]:
        out = list(ready)
        ready.clear()
        return out

    try:
        chunks = iter(stream)  # inside the try: a stream that cannot start must still release the lease
        if sources or notes or query:
            yield sse(
                "sources",
                {"sources": [{"url": s.url, "title": s.title} for s in sources], "notes": notes, "query": query},
            )
        while True:
            # The OpenAI stream is blocking, so each read runs off the event loop; images that finish meanwhile go out at once.
            fetch = asyncio.ensure_future(run_in_threadpool(next, chunks, None))
            while not fetch.done():
                for frame in flush():
                    yield frame
                await asyncio.wait({fetch, *(t for t in tasks if not t.done())}, return_when=asyncio.FIRST_COMPLETED)
            chunk = fetch.result()
            if chunk is None:
                break
            reported = getattr(getattr(chunk, "usage", None), "prompt_tokens", None)
            if isinstance(reported, int) and not isinstance(reported, bool):
                usage = Usage(prompt_tokens=reported)
            delta = chunk.choices[0].delta if chunk.choices else None
            text = getattr(delta, "content", None)
            if chunk.choices and getattr(chunk.choices[0], "finish_reason", None):
                finish_reason = chunk.choices[0].finish_reason
            if any(getattr(delta, f, None) for f in ("reasoning_content", "reasoning", "thinking")):
                reasoning = True
            if text or reasoning:
                received = True
            # Ephemeral: shown live by the client, never added to `parts` or saved.
            thought = next(
                (v for f in ("reasoning_content", "reasoning", "thinking") if isinstance(v := getattr(delta, f, None), str) and v),
                None,
            )
            for frame in flush():
                yield frame
            if thought:
                yield sse("reasoning", {"text": thought})
            if text:
                parts.append(text)
                if illustrate:
                    start_images()
                shown = text if illustrate else hidden.feed(text)
                if not video_worker and shown:
                    shown = hidden_video.feed(shown)
                if shown:
                    yield sse("delta", {"text": shown})
        tail = hidden.finish()
        if not video_worker:
            tail = hidden_video.feed(tail) + hidden_video.finish()
        if tail:
            yield sse("delta", {"text": tail})
        raw = "".join(parts)
        if not raw.strip():
            # Nothing to show, typically reasoning that used up max_tokens. Not saved, so no blank turn and no dangling question.
            finished = True
            log.warning("Empty reply for chat %s (finish_reason=%s, reasoning_seen=%s)", chat.id, finish_reason, reasoning)
            if trial_call:
                trial_call.refund()
            yield sse("error", {"detail": EMPTY_REPLY})
            return
        if illustrate:
            start_images(final=True)  # an opener still waiting for its `]]` will not get one
        # Saved only after success so a failed request leaves no dangling question.
        while True:
            for frame in flush():
                yield frame
            running = [t for t in tasks if not t.done()]
            if not running:
                break
            await asyncio.wait(running, return_when=asyncio.FIRST_COMPLETED)
        reply_images: list[ImageRef] = []
        failures: list[FailedImage] = []
        proposals: list[ProposedImage] = []
        storm: Brainstorm | None = None
        if illustrate:
            storm = next((t.result() for t in tasks if isinstance(t.result(), Brainstorm)), None)
            out, last = [], 0
            for start, end, task in slots:
                ref = task.result() if task else None
                if storm and isinstance(ref, ProposedImage):
                    ref = None
                out += [raw[last:start], f"[[img:{ref.id}]]" if ref else ""]
                if isinstance(ref, FailedImage):
                    failures.append(ref)
                elif isinstance(ref, ProposedImage):
                    proposals.append(ref)
                elif isinstance(ref, ImageRef):
                    reply_images.append(ref)
                last = end
            out.append(raw[last:])
            reply = tidy("".join(out)) if slots else raw
        else:
            reply = strip_directives(raw)
            if reply != raw:
                # The user chose no pictures, so this is for the log only, not a frame per directive.
                log.warning("Removed picture directives from a reply in chat %s: illustrations were off for this message", chat.id)
        reply_videos: list[VideoRef] = []
        video_failures: list[FailedVideo] = []
        video_proposals: list[ProposedVideo] = []
        if video_worker:
            reply, reply_videos, video_proposals, video_failures = await threads.run_stoppable(video_worker.resolve_reply, reply)
        else:
            reply = video_chat.strip_video_directives(reply)
        for frame in flush():
            yield frame
        finished = True  # whatever happens next, the partial-save fallback below must not run twice

        def save_and_release() -> Chat:
            # Released only once the commit is visible, so the next send never builds its history from a chat missing this turn.
            try:
                usage_owner = illustrate or video_worker
                note = usage_owner.usage.note(usage_owner.profile.image_budget) if usage_owner else None
                saved = append_turn(chat, lease, content, reply, sources, uploads, query, usage, reply_images, rev, failures, note, proposals, storm,
                                    reply_videos, video_failures, video_proposals, upload_refs=upload_refs, uploaded_videos=uploaded_videos)
                if note and usage_owner:
                    usage_owner.usage.notified = usage_owner.profile.image_budget
                return saved
            finally:
                lease.release()

        saving = True
        # Shielded: a cancel during the save must not orphan the worker thread's outcome, which the job still reports.
        save_task = asyncio.ensure_future(run_in_threadpool(save_and_release))
        try:
            saved = await asyncio.shield(save_task)
        except (storage.ChatNotFound, storage.LeaseLost, sqlite3.Error) as e:
            yield save_failure(e)
            return
        committed = True
        yield done_frame(saved)
    except OpenAIError as e:
        finished = True
        if trial_call and not received:
            trial_call.refund()
        yield sse("error", {"detail": providers.client_error(e, key)})
    except BaseException:
        # A bug, or the job was cancelled (Stop): the partial save is in the finally. Given back only when nothing had arrived.
        if trial_call and not received:
            trial_call.refund()
        raise
    finally:
        # Plain synchronous calls only: this block also runs on cancellation, where an await would be cut short.
        try:
            if fetch is not None:
                fetch.cancel()
            if illustrate:
                illustrate.cancelled.set()
            if video_worker:
                video_worker.cancelled.set()
            for task in tasks:
                task.cancel()
            stream.close()
            # Reached unfinished when the job is cancelled: keep what was written, without directives or images.
            if not finished:
                last = sse("error", {"detail": "The reply was stopped before anything was written."})
                if illustrate and illustrate.profile.image_only:
                    last = sse("error", {"detail": "Stopped before the picture was ready. It may still be billed if it was already being drawn."})
                elif "".join(parts).strip():
                    if "[[image:" in "".join(parts):
                        log.warning("Illustrations dropped from a stopped reply in chat %s", chat.id)
                    try:
                        partial_text = video_chat.strip_video_directives(strip_directives("".join(parts)))
                        saved = append_turn(
                            chat, lease, content, partial_text, sources, uploads, query, usage, rev=rev,
                            upload_refs=upload_refs, uploaded_videos=uploaded_videos,
                        )
                        last = done_frame(saved)
                    except (storage.ChatNotFound, storage.LeaseLost) as e:
                        last = save_failure(e)  # deleted or taken over meanwhile: the partial reply goes with it
                if report:
                    report.set(last)
            elif saving and not committed and report and save_task is not None:
                # Cancelled while the save thread runs: it finishes on its own, and its outcome closes the stream.
                def settle(t: asyncio.Future) -> None:
                    report.set(save_failure(t.exception()) if t.exception() else done_frame(t.result()))

                if save_task.done():
                    settle(save_task)
                else:
                    save_task.add_done_callback(settle)
        finally:
            # Once the save thread runs, append_turn removes the files itself if it fails.
            if not saving and not committed:
                images.delete_images(runtime.settings, chat.id, stored)
                if video_worker and video_worker.stored:
                    images.delete_videos(runtime.settings, chat.id, video_worker.stored)
            if not saving:
                lease.release()



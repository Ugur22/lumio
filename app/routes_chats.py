"""Chat routes: CRUD, images, story/behavior/model/summary settings, context size, and sending a message."""

import asyncio
import re
import uuid
import weakref
from functools import partial
from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request
from fastapi import Path as PathParam
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import Response, StreamingResponse
from openai import OpenAIError

import images
import profile_store
import secret_store
import storage
import web
from app import auth, brainstorm, illustration, jobs, providers, runtime, story, streaming, video, video_chat, video_stream
from models import (
    MAX_SUMMARY_CHARS,
    BehaviorUpdate,
    Chat,
    ChatModelUpdate,
    ChatSummary,
    ContextInfo,
    ImageRef,
    NewMessage,
    RenameChat,
    StoryUpdate,
    SummaryProposal,
    SummaryUpdate,
    UserView,
    VideoRef,
)

# These models get the system prompt whole, so the provider can cache it, and only the newest messages after it.
RECENT_ONLY_MODELS = {"arlen-1"}
RECENT_ONLY_COUNT = 4

# Origin == Host on a server (the cookie's SameSite=Lax is the first line of defence); reads are exempt.
router = APIRouter(dependencies=[Depends(auth.require_same_origin)])
# Every chat route is scoped to the caller: another user's chat answers 404 exactly like a missing one.
CurrentUser = Annotated[UserView, Depends(auth.current_user)]

# Hex-only ids keep user input from ever becoming a path outside data_dir.
ChatId = Annotated[str, PathParam(pattern=r"^[0-9a-f]{32}$")]

def load_chat(chat_id: str, user: UserView) -> Chat:
    try:
        return runtime.db.get_chat(chat_id, owner=user.id)
    except storage.ChatNotFound:
        raise HTTPException(404, "Chat not found")


def chat_gone() -> HTTPException:
    return HTTPException(404, "Chat not found")


def acquire_chat(chat_id: str, user: UserView) -> storage.Lease:
    try:
        return runtime.db.acquire(chat_id, owner=user.id)
    except storage.ChatNotFound:
        raise chat_gone()
    except storage.ChatBusy:
        raise HTTPException(409, "A reply is already being generated in this chat")


@router.get("/api/chats", response_model=list[ChatSummary])
def list_chats(user: CurrentUser):
    return runtime.db.list_chats(owner=user.id)


@router.post("/api/chats", response_model=Chat, status_code=201)
def create_chat(user: CurrentUser):
    cap = providers.TRIAL_MAX_CHATS if providers.trial_active(user) else None
    try:
        return runtime.db.create_chat(providers.user_store(user).active, owner=user.id, max_chats=cap)
    except storage.ChatLimit:
        raise HTTPException(403, f"The free trial is limited to {providers.TRIAL_MAX_CHATS} chats.")


@router.get("/api/chats/{chat_id}", response_model=Chat)
def get_chat(chat_id: ChatId, user: CurrentUser):
    return load_chat(chat_id, user)


@router.patch("/api/chats/{chat_id}", response_model=Chat)
def rename_chat(chat_id: ChatId, body: RenameChat, user: CurrentUser):
    try:
        return runtime.db.rename(chat_id, body.title, owner=user.id)
    except storage.ChatNotFound:
        raise chat_gone()


@router.delete("/api/chats/{chat_id}", status_code=204)
def delete_chat(chat_id: ChatId, user: CurrentUser):
    try:
        runtime.db.delete_chat(chat_id, owner=user.id)
    except storage.ChatNotFound:
        raise chat_gone()
    # After the commit: a reply still streaming into this chat finds it gone and removes its own files.
    illustration.forget(chat_id)
    images.delete_chat_images(runtime.settings, chat_id)


def session_id(request: Request) -> str:
    return auth.session_token_hash(request) if runtime.settings.deployed else "local"


SessionId = Annotated[str, Depends(session_id)]


@router.put("/api/chats/{chat_id}/story", response_model=Chat)
def update_story(chat_id: ChatId, body: StoryUpdate, user: CurrentUser):
    try:
        return runtime.db.update_story(chat_id, body.bible, body.lore, owner=user.id)
    except storage.ChatNotFound:
        raise chat_gone()


@router.put("/api/chats/{chat_id}/behavior", response_model=Chat)
def update_behavior(chat_id: ChatId, body: BehaviorUpdate, user: CurrentUser):
    load_chat(chat_id, user)
    if body.profile_id is not None:
        providers.find_profile(providers.user_store(user), body.profile_id)
    values = body.model_dump(exclude={"profile_id"})
    try:
        return runtime.db.update_behavior(chat_id, values, "profile_id" in body.model_fields_set, body.profile_id, owner=user.id)
    except storage.ChatNotFound:
        raise chat_gone()


@router.put("/api/chats/{chat_id}/model", response_model=Chat)
def update_chat_model(chat_id: ChatId, body: ChatModelUpdate, user: CurrentUser):
    chat = load_chat(chat_id, user)
    # Pin the provider the model was picked on, so a later change of default can't send it elsewhere.
    pin = providers.profile_for(chat, user).id if body.model and chat.profile_id is None else None
    try:
        return runtime.db.update_model(chat_id, body.model, body.context_window, pin, owner=user.id)
    except storage.ChatNotFound:
        raise chat_gone()


@router.post("/api/chats/{chat_id}/summarize", response_model=SummaryProposal)
def summarize_chat(chat_id: ChatId, user: CurrentUser):
    """Proposes a summary without saving: the author edits it, then PUTs it to /summary."""
    chat = load_chat(chat_id, user)
    upto = len(chat.messages) - story.SUMMARY_KEEP
    if upto <= chat.summary_upto:
        raise HTTPException(409, "Not enough new messages to summarize yet")
    profile = providers.profile_for(chat, user)
    if providers.is_trial(profile):
        raise HTTPException(403, "Summaries are not available during the free trial.")
    providers.require_chat_model(profile, "summarize it")
    client = providers.get_client(profile, user)
    transcript = "\n\n".join(
        f"{m.role}: {web.clip(m.content.strip(), story.SUMMARY_MESSAGE_CHARS)}" for m in chat.messages[chat.summary_upto : upto]
    )
    previous = f"Previous summary:\n{chat.summary.strip()}\n\n" if chat.summary.strip() else ""
    try:
        res = client.chat.completions.create(
            model=profile.model,
            messages=[
                {"role": "system", "content": story.SUMMARY_PROMPT},
                {"role": "user", "content": f"{previous}New material:\n{transcript}"},
            ],
            stream=False,
        )
        text = (res.choices[0].message.content or "").strip()
    except OpenAIError as e:
        raise HTTPException(502, providers.client_error(e, providers.profile_key(profile, user)))
    if not text:
        raise HTTPException(502, "The model returned an empty summary")
    return SummaryProposal(summary=text[:MAX_SUMMARY_CHARS], summary_upto=upto)


@router.put("/api/chats/{chat_id}/summary", response_model=Chat)
def update_summary(chat_id: ChatId, body: SummaryUpdate, user: CurrentUser):
    try:
        return runtime.db.update_summary(chat_id, body.summary, body.summary_upto, owner=user.id)
    except storage.ChatNotFound:
        raise chat_gone()
    except storage.InvalidUpdate as e:
        raise HTTPException(422, str(e))


@router.get("/api/chats/{chat_id}/context", response_model=ContextInfo)
def get_context(chat_id: ChatId, user: CurrentUser):
    chat = load_chat(chat_id, user)
    return story.context_info(chat, providers.profile_window(chat, user))


def sse_headers(job: jobs.Job) -> dict[str, str]:
    return {"Cache-Control": "no-cache", "X-Accel-Buffering": "no", "X-Job-Id": job.id}


class _PrepareCancelled(Exception):
    pass


@router.post("/api/chats/{chat_id}/messages")
async def send_message(chat_id: ChatId, body: NewMessage, user: CurrentUser, session: SessionId):
    """Starts the reply as a job and streams its events. The job outlives this request: see app/jobs.py."""

    async def begin() -> jobs.Job:
        report = streaming.StopReport()
        try:
            reply = await run_in_threadpool(prepare_reply, chat_id, body, user, report, session)
        except _PrepareCancelled:
            return jobs.stopped(chat_id, user.id)
        # No await between here and the job owning the lease and the trial call.
        return jobs.start(chat_id, user.id, reply, report)

    # Shielded: if the client goes away while the reply is being prepared, begin() still finishes and the job runs on,
    # instead of leaving a held lease and a spent trial call behind with nobody to release them.
    job = await asyncio.shield(asyncio.ensure_future(begin()))
    return StreamingResponse(job.follow(-1), media_type="text/event-stream", headers=sse_headers(job))


@router.get("/api/chats/{chat_id}/messages/stream", response_model=None)
def resume_stream(
    chat_id: ChatId,
    user: CurrentUser,
    after: Annotated[int | None, Query(ge=-1)] = None,
    job: Annotated[str | None, Query(max_length=64)] = None,
    last_event_id: Annotated[str | None, Header()] = None,
):
    """Replays the events after `Last-Event-ID` (or `?after=`) and follows the reply live.

    204 when no reply is buffered, or when `?job=` names a reply that is no longer the chat's current one (the cursor is stale)."""
    load_chat(chat_id, user)
    current = jobs.find(chat_id, user.id)
    if current is None or (job is not None and job != current.id):
        return Response(status_code=204)
    if last_event_id is not None:
        if not re.fullmatch(r"-?[0-9]{1,12}", last_event_id.strip()):
            raise HTTPException(422, "Last-Event-ID must be an event number")
        after = max(int(last_event_id), -1)
    return StreamingResponse(current.follow(after if after is not None else -1), media_type="text/event-stream", headers=sse_headers(current))


@router.post("/api/chats/{chat_id}/messages/cancel", status_code=204)
async def cancel_reply(chat_id: ChatId, user: CurrentUser):
    """The only way to stop a reply: the text so far is saved. Does nothing when no reply is running."""
    await run_in_threadpool(load_chat, chat_id, user)
    jobs.cancel_preparing(chat_id, user.id)
    if job := jobs.find(chat_id, user.id):
        job.cancel()


def _resolve_uploaded_videos(chat_id: str, video_ids: list[str], user: UserView) -> list[VideoRef]:
    refs: list[VideoRef] = []
    for vid_id in dict.fromkeys(video_ids):
        ref = runtime.db.find_video(chat_id, vid_id, owner=user.id) or images.find_uploaded_video(runtime.settings, chat_id, vid_id)
        if ref is None or not images.video_path(runtime.settings, chat_id, ref).is_file():
            raise HTTPException(404, "An attached reference video is no longer available. Upload it again.")
        refs.append(ref)
    return refs


def prepare_reply(chat_id: str, body: NewMessage, user: UserView, report: streaming.StopReport | None = None, session: str = "local"):
    """Everything up to the first byte of the model's answer. Returns the reply's frame generator, which owns the lease and the trial call from here on."""
    # Taken before the chat is read, so the history sent is the one the previous reply left behind.
    lease = acquire_chat(chat_id, user)
    cancelled = jobs.mark_preparing(chat_id, user.id)
    call = None
    try:
        chat, rev = runtime.db.get_chat_rev(chat_id, owner=user.id)
        profile = providers.profile_for(chat, user)
        trial = providers.is_trial(profile)
        if trial:
            system, history = providers.trial_prompt(chat, body)
        if profile.video_only and not trial:
            if (body.images or body.videos) and not video.supports_video_references(profile):
                raise HTTPException(422, f"{profile.name} makes videos from text only.")
            vp = video.video_provider(profile)
            key = video.video_key(profile, user)
            if not key:
                raise HTTPException(409, f"Add your {video.provider_name(vp)} API key in Providers.")
            base_url = video.video_base_url(profile, user)
            prompt = video.clean_prompt(body.content)
            uploaded_videos = _resolve_uploaded_videos(chat_id, body.videos, user) if body.videos else []
            upload_image_refs = [ImageRef(id=uuid.uuid4().hex, media_type=i.media_type) for i in body.images]
            pending_image_urls = [f"data:{i.media_type};base64,{i.data}" for i in body.images]
            usage = illustration.session(chat_id, session)
            usage.require_room(profile.image_budget)
            reply = video_stream.stream_reply(
                chat,
                body.content,
                prompt,
                profile,
                key,
                usage,
                confirm=body.confirm_images and profile.image_confirm,
                lease=lease,
                rev=rev,
                report=report,
                base_url=base_url,
                uploaded_videos=uploaded_videos,
                uploads=body.images,
                upload_refs=upload_image_refs,
                pending_image_urls=pending_image_urls,
            )
            weakref.finalize(reply, jobs.clear_preparing, chat_id, cancelled)
            weakref.finalize(reply, lease.release)
            return reply
        if body.images and not illustration.accepts_uploads(profile):
            raise HTTPException(422, f"{profile.name} can't read images. Switch to a vision-capable provider.")
        illustrate = (body.illustrate or profile.image_only) and not trial
        if illustrate and not profile.image_model:
            raise HTTPException(422, f"{profile.name} has no image model. Set one in Providers.")
        want_video = body.video and not trial and not profile.image_only
        if want_video and not video.enabled(profile):
            raise HTTPException(422, f"{profile.name} has no video provider. Enable video generation in Providers.")
        if body.videos and not (want_video and video.supports_video_references(profile)):
            raise HTTPException(422, "Reference videos require ModelArk Seedance with Video enabled.")
        uploaded_videos = _resolve_uploaded_videos(chat_id, body.videos, user) if body.videos else []
        client = providers.get_client(profile, user)
        key = providers.profile_key(profile, user)
        edits = illustrate and illustration.can_edit(profile)
        uploaded = [f"data:{i.media_type};base64,{i.data}" for i in body.images]
        upload_refs = [ImageRef(id=uuid.uuid4().hex, media_type=i.media_type) for i in body.images]
        pending_sources = dict(zip((ref.id for ref in upload_refs), uploaded))
        all_pictures = story.pictures(chat, upload_refs) if (edits or want_video) else []
        sources, notes, query = [], [], None
        worker = None
        video_worker = None
        brief = runtime.db.get_visuals(chat_id, owner=user.id) if (illustrate or want_video) else None
        if illustrate:
            worker = illustration.Illustrator.for_chat(client, profile, key, user, brief, chat_id, session)
            worker.confirm = body.confirm_images and profile.image_confirm
            worker.pictures = all_pictures if edits else []
            worker.pending_sources = pending_sources if (edits or (profile.image_only and upload_refs)) else {}
            worker.default_sources = [ref.id for ref in upload_refs] if (profile.image_only and upload_refs) else []
            if body.brainstorm and not profile.image_only and not worker.usage.full(profile.image_budget):
                worker.start_brainstorm = partial(brainstorm.start, client, profile.model, chat, body.content)
        if want_video:
            video_worker = video_chat.ChatVideoWorker.for_chat(
                profile, user, brief, chat_id, session, confirm=body.confirm_images and profile.image_confirm,
                pictures=all_pictures, pending_sources=pending_sources,
                default_source_videos=[ref.id for ref in uploaded_videos],
            )

        if trial:
            # Every 422 above is behind us, so a refused request has taken nothing; from here the call is paid for.
            call = providers.reserve_trial(user)
            messages = [{"role": "system", "content": system}, *history, {"role": "user", "content": body.content}]
            sampling = providers.trial_sampling(chat)
        elif profile.image_only:
            worker.usage.require_room(profile.image_budget)
            stream = illustration.DirectReply(body.content)
        else:
            # Gathered before the model call; the pages are plain prompt text, so any provider works.
            tavily_key = secret_store.get_key(profile_store.tavily_account(user)) if body.web else None
            if tavily_key and body.content.strip():
                query = web.rewrite_query(client, profile.model, story.recent_for(chat), body.content)
            sources, notes = web.gather(body.content, body.web, tavily_key, query)
            brainstorms = bool(worker and worker.start_brainstorm)
            listed = story.picture_list(chat, upload_refs) if (edits or want_video) else ""
            history = providers.drop_blank_replies(
                story.history_for(chat, profile.vision, illustrate, edits, brainstorms, image_budget=max(story.MAX_REQUEST_IMAGES - len(uploaded), 0))
            )
            user_text = story.with_pictures(web.with_context(body.content, sources, notes), listed)
            message = story.content_for(user_text, uploaded, profile.vision)
            history.append({"role": "user", "content": message})
            system = story.system_for(chat, body.content, illustrate, on_request=profile.image_on_request, edits=edits, brainstorm=brainstorms, pending=upload_refs)
            system = video_chat.with_video_system(system, chat, want_video, pending=upload_refs)
            messages = [{"role": "system", "content": system}, *history]
            if profile.model in RECENT_ONLY_MODELS:
                messages = [messages[0], *messages[1:][-RECENT_ONLY_COUNT:]]
            sampling = providers.sampling_params(chat)
        if not profile.image_only:
            if cancelled.is_set():
                raise _PrepareCancelled()
            try:
                stream = providers.open_stream(client, profile, messages, sampling)
            except OpenAIError as e:
                raise HTTPException(502, providers.client_error(e, key))
            if cancelled.is_set():
                stream.close()
                raise _PrepareCancelled()
    except storage.ChatNotFound:
        jobs.clear_preparing(chat_id, cancelled)
        lease.release()
        if call:
            call.refund()
        raise chat_gone()
    except BaseException:
        jobs.clear_preparing(chat_id, cancelled)
        lease.release()
        if call:
            call.refund()  # nothing reached the model's reply, so the call is not spent
        raise

    reply = streaming.stream_reply(
        chat,
        body.content,
        stream,
        sources,
        notes,
        body.images,
        query,
        providers.window_for(chat, profile),
        worker,
        video_worker,
        lease=lease,
        rev=rev,
        trial_call=call,
        key=key,
        report=report,
        upload_refs=upload_refs,
        uploaded_videos=uploaded_videos,
    )
    # Backstop for a generator that is dropped without ever starting (its own finally never runs); release is idempotent.
    weakref.finalize(reply, jobs.clear_preparing, chat_id, cancelled)
    weakref.finalize(reply, lease.release)
    return reply

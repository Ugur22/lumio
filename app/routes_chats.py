"""Chat routes: CRUD, images, story/behavior/model/summary settings, context size, and sending a message."""

import asyncio
import re
from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request
from fastapi import Path as PathParam
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import Response, StreamingResponse
from openai import OpenAIError

import images
import storage
import web
from app import auth, illustration, jobs, providers, runtime, story, streaming
from app.chat_prepare import RECENT_ONLY_COUNT, RECENT_ONLY_MODELS, _PrepareCancelled, prepare_reply  # noqa: F401
from models import (
    MAX_SUMMARY_CHARS,
    ArchiveChat,
    BehaviorUpdate,
    Chat,
    ChatModelUpdate,
    ChatSummary,
    ContextInfo,
    NewMessage,
    PinChat,
    RenameChat,
    StoryUpdate,
    SummaryProposal,
    SummaryUpdate,
    UserView,
)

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
def list_chats(user: CurrentUser, archived: bool = False):
    return runtime.db.list_chats(owner=user.id, archived=archived)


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


@router.put("/api/chats/{chat_id}/pin", response_model=Chat)
def pin_chat(chat_id: ChatId, body: PinChat, user: CurrentUser):
    try:
        return runtime.db.set_pinned(chat_id, body.pinned, owner=user.id)
    except storage.ChatNotFound:
        raise chat_gone()
    except storage.InvalidUpdate as e:
        raise HTTPException(409, str(e))


@router.put("/api/chats/{chat_id}/archive", response_model=Chat)
def archive_chat(chat_id: ChatId, body: ArchiveChat, user: CurrentUser):
    try:
        return runtime.db.set_archived(chat_id, body.archived, owner=user.id)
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
    pinned = runtime.db.get_chat_characters(chat_id, owner=user.id)
    return story.context_info(chat, providers.profile_window(chat, user), active_characters=pinned)


def sse_headers(job: jobs.Job) -> dict[str, str]:
    return {"Cache-Control": "no-cache", "X-Accel-Buffering": "no", "X-Job-Id": job.id}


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

"""Prepares an LLM / illustration / video reply up to the first streamed byte."""

import uuid
import weakref
from functools import partial

from fastapi import HTTPException
from openai import OpenAIError

import profile_store
import secret_store
import storage
import web
from app import brainstorm, illustration, jobs, providers, runtime, story, streaming, video, video_chat, video_prepare
from models import ImageRef, NewMessage, UserView

# These models get the system prompt whole, so the provider can cache it, and only the newest messages after it.
RECENT_ONLY_MODELS = {"arlen-1"}
RECENT_ONLY_COUNT = 4


class _PrepareCancelled(Exception):
    pass


def prepare_reply(
    chat_id: str,
    body: NewMessage,
    user: UserView,
    report: streaming.StopReport | None = None,
    session: str = "local",
):
    """Everything up to the first byte of the model's answer. Returns the reply's frame generator, which owns the lease and the trial call from here on."""
    from app.routes_chats import acquire_chat, chat_gone

    # Taken before the chat is read, so the history sent is the one the previous reply left behind.
    lease = acquire_chat(chat_id, user)
    cancelled = jobs.mark_preparing(chat_id, user.id)
    call = None
    try:
        chat, rev = runtime.db.get_chat_rev(chat_id, owner=user.id)
        if chat.archived:
            raise HTTPException(409, "Restore this chat before sending a message.")
        profile = providers.profile_for(chat, user)
        trial = providers.is_trial(profile)
        if trial:
            system, history = providers.trial_prompt(chat, body)
        if profile.video_only and not trial:
            reply = video_prepare.video_only_reply(chat, body, user, profile, report, session, lease=lease, rev=rev)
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
            raise HTTPException(422, "Reference videos require ModelArk Seedance or BeatAPI with Video enabled.")
        uploaded_videos = video_prepare.resolve_uploaded_videos(chat_id, body.videos, user) if body.videos else []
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
        pinned_chars = runtime.db.get_chat_characters(chat_id, owner=user.id) if not trial else []
        picked_chars = runtime.db.get_characters_by_ids(body.character_ids, owner=user.id) if (not trial and body.character_ids) else []
        active_chars = list({c.id: c for c in [*pinned_chars, *picked_chars]}.values())
        if illustrate:
            worker = illustration.Illustrator.for_chat(client, profile, key, user, brief, chat_id, session)
            worker.confirm = body.confirm_images and profile.image_confirm
            worker.pictures = all_pictures if edits else []
            worker.pending_sources = pending_sources if (edits or (profile.image_only and upload_refs)) else {}
            worker.default_sources = [ref.id for ref in upload_refs] if (profile.image_only and upload_refs) else []
            worker.pinned_characters = pinned_chars
            worker.picked_characters = picked_chars
            if body.brainstorm and not profile.image_only and not worker.usage.full(profile.image_budget):
                worker.start_brainstorm = partial(brainstorm.start, client, profile.model, chat, body.content)
        if want_video:
            video_worker = video_chat.ChatVideoWorker.for_chat(
                profile,
                user,
                brief,
                chat_id,
                session,
                confirm=body.confirm_images and profile.image_confirm,
                pictures=all_pictures,
                pending_sources=pending_sources,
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
                story.history_for(
                    chat,
                    profile.vision,
                    illustrate,
                    edits,
                    brainstorms,
                    image_budget=max(story.MAX_REQUEST_IMAGES - len(uploaded), 0),
                )
            )
            user_text = story.with_pictures(web.with_context(body.content, sources, notes), listed)
            message = story.content_for(user_text, uploaded, profile.vision)
            history.append({"role": "user", "content": message})
            system = story.system_for(
                chat,
                body.content,
                illustrate,
                on_request=profile.image_on_request,
                edits=edits,
                brainstorm=brainstorms,
                pending=upload_refs,
                active_characters=active_chars,
            )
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

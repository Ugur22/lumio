"""Video generation routes: confirm/generate, skip, redo proposal, and serve stored MP4s."""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from fastapi import Path as PathParam
from fastapi.responses import FileResponse

import images
import storage
from app import auth, illustration, providers, runtime, scene, story, video, video_chat
from app.routes_chats import ChatId, CurrentUser, SessionId, load_chat
from app.routes_visuals import OWN_WORDS, chat_edit
from models import AcceptVideo, Chat, Profile, ProposedVideo, RedoVideoRequest, UserView, VideoRef, utcnow
from openai import OpenAIError

router = APIRouter(dependencies=[Depends(auth.require_same_origin)])

VideoId = Annotated[str, PathParam(pattern=r"^[0-9a-f]{32}$")]


def _find_proposal(chat: Chat, video_id: str) -> tuple[int, ProposedVideo]:
    match = next(((i, p) for i, m in enumerate(chat.messages) for p in m.proposed_videos if p.id == video_id), None)
    if not match:
        raise HTTPException(404, "This video is no longer waiting. Reload the chat.")
    return match


def _video_profile(chat: Chat, user: UserView) -> tuple[Profile, str, str]:
    profile = providers.profile_for(chat, user)
    if not video.enabled(profile) or providers.is_trial(profile):
        raise HTTPException(409, f"{profile.name} does not generate videos. Enable video generation or choose a video provider in Providers.")
    vp = video.video_provider(profile)
    key = video.video_key(profile, user)
    if not key:
        raise HTTPException(409, f"Add your {video.provider_name(vp)} API key in Providers.")
    base_url = video.video_base_url(profile, user)
    return profile, key, base_url


@router.post("/api/chats/{chat_id}/videos/{video_id}/generate")
def generate_video(chat_id: ChatId, video_id: VideoId, body: AcceptVideo, user: CurrentUser, session: SessionId) -> Chat:
    """Generates a proposed video at the accepted price and parameters. Leaves the card in place on failure."""
    with chat_edit(chat_id, user) as lease:
        chat = load_chat(chat_id, user)
        seq, offer = _find_proposal(chat, video_id)
        profile, key, base_url = _video_profile(chat, user)
        vp = video.video_provider(profile)
        model = body.model or offer.model
        resolution = body.resolution or offer.resolution
        ratio = body.ratio or offer.ratio
        duration = body.duration if body.duration is not None else offer.duration
        audio = body.audio if body.audio is not None else offer.audio
        video.validate_params(model, resolution, ratio, duration, provider=vp)
        expected = video.price(model, resolution, duration)
        if body.price != expected:
            updated = offer.model_copy(
                update={"model": model, "resolution": resolution, "ratio": ratio, "duration": duration, "audio": audio, "price": expected}
            )
            runtime.db.replace_video_placeholder(lease, seq, video_id, updated)
            raise HTTPException(409, "The video price changed. Check the card and generate again.")
        prompt = offer.prompt if body.prompt is None else video.clean_prompt(body.prompt)
        source_url = None
        if offer.source_image:
            src_ref = runtime.db.find_image(chat_id, offer.source_image, owner=user.id)
            source_url = images.data_url(runtime.settings, chat_id, src_ref) if src_ref else None
            if source_url is None:
                raise HTTPException(410, "The picture to animate is no longer stored. Generate a new video instead.")
        usage = illustration.session(chat_id, session)
        if not usage.wait_for_slot(profile.image_budget):
            raise HTTPException(409, illustration.BUDGET_REACHED)
        try:
            try:
                raw = video.generate_video(
                    key, model, prompt, resolution, ratio, duration, audio,
                    source_image_url=source_url, provider=vp, base_url=base_url,
                )
            except video.VideoError as err:
                status = err.status if err.status in (401, 402, 403, 504) else 502
                raise HTTPException(status, f"Video generation failed{f' ({err.status})' if err.status else ''}: {err.detail}")
            if raw is None:
                raise HTTPException(502, "Video generation did not complete.")
            usage.charge(expected, generated=True)
        finally:
            usage.release()
        ref: VideoRef = images.save_video(runtime.settings, lease.chat_id, raw).model_copy(
            update={
                "prompt": prompt,
                "model": model,
                "resolution": resolution,
                "ratio": ratio,
                "duration": duration,
                "audio": audio,
                "source_image": offer.source_image,
                "created": utcnow(),
            }
        )
        try:
            note = usage.note(profile.image_budget)
            saved = runtime.db.replace_video_placeholder(lease, seq, video_id, ref, note)
        except BaseException:
            images.delete_videos(runtime.settings, lease.chat_id, [ref])
            raise
        if note:
            usage.notified = profile.image_budget
        return saved


@router.delete("/api/chats/{chat_id}/videos/{video_id}/proposal")
def skip_video(chat_id: ChatId, video_id: VideoId, user: CurrentUser) -> Chat:
    with chat_edit(chat_id, user) as lease:
        seq, _ = _find_proposal(load_chat(chat_id, user), video_id)
        return runtime.db.replace_video_placeholder(lease, seq, video_id, None, remove=True)


def _write_video_description(profile: Profile, user: UserView, text: str, source_prompt: str | None = None) -> str | None:
    writer = scene.writer_for(profile, user)
    try:
        return video_chat.write_video_brief(providers.get_client(writer, user), writer.model, text, source_prompt=source_prompt)
    except scene.SceneDeclined as e:
        raise HTTPException(422, str(e))
    except OpenAIError as e:
        reason = providers.client_error(e, providers.profile_key(writer, user))
        raise HTTPException(502, f"{writer.name} could not write the video description: {reason}")


@router.post("/api/chats/{chat_id}/videos/propose")
def propose_video(chat_id: ChatId, body: RedoVideoRequest, user: CurrentUser, session: SessionId) -> Chat:
    """Adds a priced video proposal to an assistant reply: redo with prompt, 'Video this scene', or 'Animate' an image."""
    with chat_edit(chat_id, user) as lease:
        chat = load_chat(chat_id, user)
        if body.seq >= len(chat.messages) or chat.messages[body.seq].role != "assistant":
            raise HTTPException(404, "This reply is no longer in the chat. Reload it.")
        profile, _, _ = _video_profile(chat, user)
        illustration.session(chat_id, session).require_room(profile.image_budget)
        source_ref = None
        if body.source_image:
            source_ref = next((ref for ref in story.pictures(chat) if ref.id == body.source_image), None)
            if source_ref is None:
                raise HTTPException(404, "The picture to animate is no longer in this chat.")
        prompt, note = story.prompt_line(body.prompt or ""), None
        if not prompt:
            if profile.video_only:
                raise HTTPException(422, "Describe the video first.")
            source_prompt = (source_ref.prompt or "the uploaded photo") if source_ref else None
            prompt = _write_video_description(profile, user, scene.scene_text(chat, body.seq), source_prompt=source_prompt) or ""
            if not prompt:
                prompt = (f"Subtle cinematic motion bringing this scene to life: {source_prompt}" if source_prompt else scene.own_words(chat, body.seq))
                note = OWN_WORDS
        if not prompt:
            raise HTTPException(422, "There is nothing to turn into a video in this reply.")
        offer = video.proposal(profile, video.clean_prompt(prompt), source_image=body.source_image, note=note)
        return runtime.db.add_video_proposal(lease, body.seq, offer)


@router.get("/api/chats/{chat_id}/videos/{video_id}")
def get_video(chat_id: ChatId, video_id: VideoId, user: CurrentUser):
    try:
        ref = runtime.db.find_video(chat_id, video_id, owner=user.id)
    except storage.ChatNotFound:
        raise HTTPException(404, "Chat not found")
    if ref is None:
        raise HTTPException(404, "Video not found")
    path = images.video_path(runtime.settings, chat_id, ref)
    if not path.exists():
        raise HTTPException(410, "This video has expired")
    return FileResponse(path, media_type=ref.media_type, headers={"Cache-Control": "private, max-age=3600"})

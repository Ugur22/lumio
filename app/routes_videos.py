"""Video generation routes: upload references, confirm/generate, skip, redo proposal, and serve stored videos."""

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi import Path as PathParam
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse
from openai import OpenAIError

import images
import storage
from app import auth, illustration, providers, runtime, scene, story, video, video_chat, video_files
from app.routes_chats import ChatId, CurrentUser, SessionId, load_chat
from app.routes_visuals import OWN_WORDS, chat_edit, delete_media
from models import (
    MAX_UPLOADED_VIDEO_BYTES,
    VIDEO_EXTENSIONS,
    AcceptVideo,
    Chat,
    Profile,
    ProposedVideo,
    RedoVideoRequest,
    UploadedVideo,
    UserView,
    VideoMediaType,
    VideoRef,
    utcnow,
)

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


@router.post("/api/chats/{chat_id}/videos/upload", response_model=UploadedVideo, status_code=201)
async def upload_video(chat_id: ChatId, request: Request, user: CurrentUser) -> UploadedVideo:
    """Stores an uploaded MP4 or MOV reference video for this chat."""
    chat = await run_in_threadpool(load_chat, chat_id, user)
    profile = await run_in_threadpool(providers.profile_for, chat, user)
    if providers.is_trial(profile) or not video.supports_video_references(profile):
        raise HTTPException(409, "Reference videos are only supported with ModelArk Seedance or BeatAPI.")
    content_type = (request.headers.get("content-type") or "").split(";", 1)[0].strip().lower()
    if content_type not in VIDEO_EXTENSIONS:
        raise HTTPException(422, "Upload an MP4 or MOV video.")
    content_length = request.headers.get("content-length")
    if content_length and content_length.isdigit() and int(content_length) > MAX_UPLOADED_VIDEO_BYTES:
        raise HTTPException(413, f"Video is larger than {MAX_UPLOADED_VIDEO_BYTES // (1024 * 1024)} MB.")
    buf = bytearray()
    async for chunk in request.stream():
        if not chunk:
            continue
        buf.extend(chunk)
        if len(buf) > MAX_UPLOADED_VIDEO_BYTES:
            raise HTTPException(413, f"Video is larger than {MAX_UPLOADED_VIDEO_BYTES // (1024 * 1024)} MB.")
    if not buf:
        raise HTTPException(422, "Upload an MP4 or MOV video.")
    if not video_files.sniff_video(buf):
        raise HTTPException(422, "The uploaded file is not a valid MP4 or MOV video.")
    safe_name = video_files.sanitize_filename(request.headers.get("x-filename"))
    media_type: VideoMediaType = content_type  # type: ignore[assignment]
    ref = await run_in_threadpool(images.save_video, runtime.settings, chat_id, buf, media_type, safe_name)
    return UploadedVideo(id=ref.id, media_type=ref.media_type, filename=safe_name, bytes=len(buf))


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
        prompt = offer.prompt if body.prompt is None else video.clean_prompt(body.prompt)
        img_ids = list(dict.fromkeys([*([offer.source_image] if offer.source_image else []), *offer.source_images]))
        source_image_urls: list[str] = []
        if img_ids:
            if len(img_ids) > 1 and not video.supports_video_references(profile):
                raise HTTPException(409, "Multiple reference images are only supported with ModelArk Seedance or BeatAPI.")
            for img_id in img_ids:
                src_ref = runtime.db.find_image(chat_id, img_id, owner=user.id)
                url = images.data_url(runtime.settings, chat_id, src_ref) if src_ref else None
                if url is None:
                    raise HTTPException(410, "The picture to animate is no longer stored. Generate a new video instead.")
                source_image_urls.append(url)
        source_videos: list[tuple[bytes, VideoMediaType, str | None]] = []
        if offer.source_videos:
            if not video.supports_video_references(profile):
                raise HTTPException(409, "Reference videos are only supported with ModelArk Seedance or BeatAPI.")
            for vid_id in offer.source_videos:
                vref = runtime.db.find_video(chat_id, vid_id, owner=user.id) or images.find_uploaded_video(runtime.settings, chat_id, vid_id)
                raw_vid = images.read_video(runtime.settings, chat_id, vref) if vref else None
                if vref is None or raw_vid is None:
                    raise HTTPException(410, "A reference video is no longer stored. Upload it again.")
                source_videos.append((raw_vid, vref.media_type, vref.filename))
        footage = video.reference_seconds(chat_id, offer.source_videos)
        expected = video.price(model, resolution, duration, provider=vp, reference_seconds=footage)
        if body.price != expected:
            updated = offer.model_copy(
                update={"provider": vp, "model": model, "resolution": resolution, "ratio": ratio, "duration": duration, "audio": audio,
                        "price": expected, "reference_seconds": footage}
            )
            runtime.db.replace_video_placeholder(lease, seq, video_id, updated)
            raise HTTPException(409, "The video price changed. Check the card and generate again.")
        usage = illustration.session(chat_id, session)
        if not usage.wait_for_slot(profile.image_budget):
            raise HTTPException(409, illustration.BUDGET_REACHED)
        try:
            try:
                raw = video.generate_video(
                    key, model, prompt, resolution, ratio, duration, audio,
                    source_image_urls=source_image_urls, source_videos=source_videos, provider=vp, base_url=base_url,
                )
            except video.VideoError as err:
                status = err.status if err.status in (401, 402, 403, 409, 504) else 502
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
                "source_images": img_ids,
                "source_videos": offer.source_videos,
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
        img_ids = list(dict.fromkeys([*([body.source_image] if body.source_image else []), *body.source_images]))
        if (body.source_videos or len(img_ids) > 1) and not video.supports_video_references(profile):
            raise HTTPException(409, "Reference videos and multiple reference images are only supported with ModelArk Seedance or BeatAPI.")
        source_ref = None
        if img_ids:
            by_id = {ref.id: ref for ref in story.pictures(chat)}
            for img_id in img_ids:
                if img_id not in by_id:
                    raise HTTPException(404, "The picture to animate is no longer in this chat.")
            source_ref = by_id[img_ids[0]]
        if body.source_videos:
            known_videos = {v.id for m in chat.messages for v in m.videos}
            for vid_id in dict.fromkeys(body.source_videos):
                if vid_id not in known_videos and images.find_uploaded_video(runtime.settings, chat_id, vid_id) is None:
                    raise HTTPException(404, "A reference video is no longer in this chat.")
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
        offer = video.proposal(
            profile, video.clean_prompt(prompt), source_images=img_ids, note=note, source_videos=body.source_videos, chat_id=chat_id,
        )
        return runtime.db.add_video_proposal(lease, body.seq, offer)


@router.delete("/api/chats/{chat_id}/videos/{video_id}")
def delete_video(chat_id: ChatId, video_id: VideoId, user: CurrentUser) -> Chat:
    return delete_media(chat_id, "video", video_id, user)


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

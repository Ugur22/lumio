"""Everything a video message needs checked and gathered before its reply starts streaming."""

import uuid
from collections.abc import AsyncIterator

from fastapi import HTTPException

import images
import storage
from app import illustration, runtime, streaming, video, video_stream
from models import Chat, ImageRef, NewMessage, Profile, UserView, VideoRef


def resolve_uploaded_videos(chat_id: str, video_ids: list[str], user: UserView) -> list[VideoRef]:
    refs: list[VideoRef] = []
    for vid_id in dict.fromkeys(video_ids):
        ref = runtime.db.find_video(chat_id, vid_id, owner=user.id) or images.find_uploaded_video(runtime.settings, chat_id, vid_id)
        if ref is None or not images.video_path(runtime.settings, chat_id, ref).is_file():
            raise HTTPException(404, "An attached reference video is no longer available. Upload it again.")
        refs.append(ref)
    return refs


def video_only_reply(
    chat: Chat,
    body: NewMessage,
    user: UserView,
    profile: Profile,
    report: streaming.StopReport | None,
    session: str,
    *,
    lease: storage.Lease,
    rev: int,
) -> AsyncIterator[str]:
    if (body.images or body.videos) and not video.supports_video_references(profile):
        raise HTTPException(422, f"{profile.name} makes videos from text only.")
    vp = video.video_provider(profile)
    key = video.video_key(profile, user)
    if not key:
        raise HTTPException(409, f"Add your {video.provider_name(vp)} API key in Providers.")
    base_url = video.video_base_url(profile, user)
    prompt = video.clean_prompt(body.content)
    uploaded_videos = resolve_uploaded_videos(chat.id, body.videos, user) if body.videos else []
    upload_image_refs = [ImageRef(id=uuid.uuid4().hex, media_type=i.media_type) for i in body.images]
    pending_image_urls = [f"data:{i.media_type};base64,{i.data}" for i in body.images]
    usage = illustration.session(chat.id, session)
    usage.require_room(profile.image_budget)
    return video_stream.stream_reply(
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

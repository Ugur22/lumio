"""Voice input: turns a short recording into text with the caller's own OpenAI key. The audio is never written to disk."""

from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from openai import OpenAIError

import profile_store
from app import auth, providers, runtime
from app.routes_chats import CurrentUser
from models import Profile, Transcript, UserView

router = APIRouter(dependencies=[Depends(auth.require_same_origin)])

OPENAI_HOST = "api.openai.com"
MODEL = "gpt-transcribe"
MAX_AUDIO_BYTES = 10 * 1024 * 1024
# OpenAI tells the format from the file name. Chrome and Firefox record WebM or Ogg, Safari MP4, the Expo app M4A.
EXTENSIONS = {
    "audio/webm": "webm",
    "audio/ogg": "ogg",
    "audio/mp4": "mp4",
    "audio/m4a": "m4a",
    "audio/x-m4a": "m4a",
    "audio/mpeg": "mp3",
    "audio/wav": "wav",
}


def voice_profile(user: UserView) -> Profile:
    """The caller's first OpenAI profile with a key, whichever provider the chat uses. The trial's key is never used."""
    for profile in profile_store.load_store(runtime.settings, user).profiles:
        if profile.video_only or not profile.needs_key or urlsplit(profile.base_url).hostname != OPENAI_HOST:
            continue
        if profile_store.resolve_key(runtime.settings, user, profile)[0]:
            return profile
    raise HTTPException(409, "Voice input needs an OpenAI provider with a key. Add one in Providers.")


def write_down(user: UserView, audio: bytes, media_type: str) -> str:
    profile = voice_profile(user)
    client = providers.get_client(profile, user)
    try:
        result = client.audio.transcriptions.create(model=MODEL, file=(f"voice.{EXTENSIONS[media_type]}", audio, media_type))
    except OpenAIError as e:
        raise HTTPException(502, f"{profile.name} could not write that down: {providers.client_error(e, providers.profile_key(profile, user))}")
    return result.text.strip()


@router.post("/api/transcribe")
async def transcribe(request: Request, user: CurrentUser) -> Transcript:
    """Takes the recording as the raw request body, with its audio type as Content-Type. Silence gives an empty text."""
    media_type = (request.headers.get("content-type") or "").split(";", 1)[0].strip().lower()
    if media_type not in EXTENSIONS:
        raise HTTPException(422, "That audio format is not supported.")
    audio = bytearray()
    async for chunk in request.stream():
        audio.extend(chunk)
        if len(audio) > MAX_AUDIO_BYTES:
            raise HTTPException(413, f"The recording is larger than {MAX_AUDIO_BYTES // (1024 * 1024)} MB.")
    if not audio:
        raise HTTPException(422, "The recording is empty.")
    return Transcript(text=await run_in_threadpool(write_down, user, bytes(audio), media_type))

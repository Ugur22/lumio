"""Chat-driven video directives ([[video: ...]]), scene-to-video writer, and image animation."""

import json
import re
import threading
import uuid
from dataclasses import dataclass, field
from typing import Literal

from fastapi import HTTPException
from openai import OpenAI
from pydantic import BaseModel, ConfigDict, ValidationError

import images
from app import illustration, runtime, scene, story, video
from app.image_usage import SessionUsage
from app.logs import log
from models import (
    MAX_PICTURE_CHARS,
    Chat,
    FailedVideo,
    ImageRef,
    Profile,
    ProposedVideo,
    UserView,
    VideoMediaType,
    VideoProvider,
    VideoRef,
    VisualBrief,
    utcnow,
)

VIDEO_OPENER = "[[video:"
MAX_VIDEOS_PER_REPLY = 2
_PARTIAL = tuple(VIDEO_OPENER[:n] for n in range(len(VIDEO_OPENER) - 1, 0, -1))
_ANIMATE = re.compile(r"animate\s*(?:#\s*(\d{1,6})\b[\s:;,.–—-]*|(\d{1,6})\s*:\s*)(.*)", re.I | re.S)

VIDEO_NOTE = (
    "You can also make real videos. Talking is the default: chat and develop ideas normally, and create a video only "
    "when the user asks for one (such as 'make a video', 'generate a clip', 'turn this into a video', or 'animate'). "
    "When they ask for a video, put a line of the form [[video: <cinematic description>]] alone on its own line, with at "
    "most a sentence or two around it. The video model sees only that line, not the conversation, so describe subjects, "
    "setting, camera movement, action over time, lighting, mood, and any sound or dialogue in one concrete paragraph under "
    "4,000 characters, always closed with ]]."
)
ANIMATE_NOTE = (
    "To animate an existing picture from the <pictures_in_chat> list, write [[video: animate #N: <motion, camera movement, and sound>]] "
    "instead, with N from the list."
)
NO_VIDEO_NOTE = (
    "No videos are made for this reply: do not write [[video: ...]] lines or any video marker, even though earlier turns may have had them."
)

VIDEO_WRITER_PROMPT = """You write the prompt a video model will generate a short clip from. It sees only your words, never the conversation.

Describe the single most recent moment as a short cinematic video clip. Fill every field of the JSON object:
verdict: "ok", "minor" or "real_person", as the last rule says
subject: who or what is in the shot, with concrete visual details
motion: how subjects move and what happens over the clip
camera: shot distance, angle, and camera movement (e.g. "slow tracking shot", "handheld close-up")
setting: place, time of day, weather, lighting, atmosphere
audio: ambient sounds, effects, or brief spoken dialogue (or "none")
style: cinematic look and mood

Rules:
- State what is seen and heard as concrete fact. Never write maybe, perhaps, or "or".
- Short concrete phrases; no narration, thoughts, or disclaimers.
- A scene with nudity or sex may only show fictional adults. If anyone in it is a minor, set verdict to "minor"; if anyone is a real, identifiable person, set it to "real_person". In every other case verdict is "ok".

Answer with the JSON object only."""

ANIMATE_WRITER_PROMPT = """You write a short animation prompt for a video model that already receives the starting picture as its first frame.

Describe only how the picture comes to life over a few seconds: natural subject motion, subtle environmental movement, camera motion, and matching ambient sound or dialogue. Fill every field of the JSON object:
verdict: "ok", "minor" or "real_person"
subject: brief reference to the subject moving in frame
motion: natural actions and subtle environmental movement
camera: gentle camera movement (e.g. "slow dolly in", "subtle handheld drift")
setting: lighting shifts or atmosphere in motion
audio: matching ambient sound, effects, or brief dialogue (or "none")
style: motion pacing and mood

Answer with the JSON object only."""


class VideoBrief(BaseModel):
    model_config = ConfigDict(extra="forbid")

    verdict: Literal["ok", "minor", "real_person"]
    subject: str
    motion: str
    camera: str
    setting: str
    audio: str
    style: str

    def prompt(self) -> str:
        pieces = []
        for name, raw in self.model_dump(exclude={"verdict"}).items():
            if value := scene.clean(raw):
                if name == "audio" and scene._NEGATION.match(value):
                    continue
                pieces.append(f"Audio: {value}" if name == "audio" else value)
        return ". ".join(pieces)


VIDEO_RESPONSE_FORMAT = {
    "type": "json_schema",
    "json_schema": {"name": "video_brief", "strict": True, "schema": VideoBrief.model_json_schema()},
}


def write_video_brief(client: OpenAI, model: str, text: str, source_prompt: str | None = None) -> str | None:
    instructions = ANIMATE_WRITER_PROMPT if source_prompt is not None else VIDEO_WRITER_PROMPT
    payload = f"Starting picture: {source_prompt}\n\nRecent conversation:\n{text}" if source_prompt is not None else text
    answer = scene.ask_json(client, model, instructions, payload, VIDEO_RESPONSE_FORMAT, max_tokens=500)
    try:
        fields = json.loads(answer)
        verdict = fields.pop("verdict", None) or ""
        if verdict not in ("ok", "") or (not verdict and not any(str(v).strip() for v in fields.values())):
            raise scene.SceneDeclined(verdict)
        brief = VideoBrief.model_validate(fields | {"verdict": "ok"})
    except (ValueError, ValidationError):
        log.warning("The scene writer %s gave no usable video description", model)
        return None
    return brief.prompt() or None


def scan_video_directives(text: str, pos: int = 0, final: bool = True) -> tuple[list[tuple[int, int, str | None]], int | None]:
    events: list[tuple[int, int, str | None]] = []
    while (start := text.find(VIDEO_OPENER, pos)) >= 0:
        lo, hard = start + len(VIDEO_OPENER), start + story.MAX_DIRECTIVE_CHARS
        close = text.find("]]", lo, hard)
        stop = close if close >= 0 else hard
        blank, second = text.find("\n\n", lo, stop), text.find(VIDEO_OPENER, lo, stop)
        if close >= 0 and blank < 0 and second < 0:
            events.append((start, close + 2, " ".join(text[lo:close].split())))
            pos = close + 2
            continue
        if close < 0 and blank < 0 and second < 0 and len(text) < hard and not final:
            return events, start
        eol = text.find("\n", start)
        cut = min(len(text) if eol < 0 else eol, hard, second if second >= 0 else hard)
        events.append((start, cut, None))
        pos = cut
    return events, None


def strip_video_directives(text: str) -> str:
    if VIDEO_OPENER not in text:
        return text
    events, _ = scan_video_directives(text)
    out, last = [], 0
    for start, end, _prompt in events:
        out.append(text[last:start])
        last = end
    return story.tidy("".join(out) + text[last:]).rstrip()


def has_video_markers(chat: Chat) -> bool:
    return any(m.role == "assistant" and (m.videos or m.proposed_videos or "[[vid:" in m.content or VIDEO_OPENER in m.content) for m in chat.messages)


def system_note(chat: Chat, want_video: bool, pictures_listed: bool) -> str:
    if want_video:
        parts = [VIDEO_NOTE]
        if pictures_listed:
            parts.append(ANIMATE_NOTE)
        return " ".join(parts)
    return NO_VIDEO_NOTE if has_video_markers(chat) else ""


def with_video_system(
    system: str,
    chat: Chat,
    want_video: bool,
    *,
    pending: list[ImageRef] | tuple[ImageRef, ...] = (),
) -> str:
    has_pictures = bool(story.pictures(chat, pending)) if want_video else False
    note = system_note(chat, want_video, has_pictures)
    return f"{system}\n\n{note}" if note else system


class VideoDirectiveFilter:
    """Strips [[video: ...]] directives while streaming when Video is off."""

    def __init__(self) -> None:
        self.held = ""

    def feed(self, text: str) -> str:
        buf = self.held + text
        events, pending = scan_video_directives(buf, final=False)
        out, last = [], 0
        for start, end, _ in events:
            out.append(buf[last:start])
            last = end
        if pending is not None:
            out.append(buf[last:pending])
            self.held = buf[pending:]
            return "".join(out)
        rest = buf[last:]
        keep = next((len(p) for p in _PARTIAL if rest.endswith(p)), 0)
        out.append(rest[: len(rest) - keep])
        self.held = rest[len(rest) - keep :]
        return "".join(out)

    def finish(self) -> str:
        held, self.held = self.held, ""
        return strip_video_directives(held) if held.startswith(VIDEO_OPENER) else held


@dataclass
class ChatVideoWorker:
    profile: Profile
    key: str
    provider: VideoProvider
    base_url: str
    owner: str
    brief: VisualBrief
    usage: SessionUsage
    chat_id: str
    confirm: bool = True
    pictures: list[ImageRef] = field(default_factory=list)
    pending_sources: dict[str, str] = field(default_factory=dict)
    default_source_videos: list[str] = field(default_factory=list)
    cancelled: threading.Event = field(default_factory=threading.Event)
    stored: list[VideoRef] = field(default_factory=list)

    @classmethod
    def for_chat(
        cls, profile: Profile, user: UserView, brief: VisualBrief, chat_id: str, session_id: str,
        *, confirm: bool, pictures: list[ImageRef], pending_sources: dict[str, str] | None = None,
        default_source_videos: list[str] | tuple[str, ...] = (),
    ) -> "ChatVideoWorker":
        vp = video.video_provider(profile)
        key = video.video_key(profile, user)
        if not key:
            raise HTTPException(409, f"Add your {video.provider_name(vp)} API key under Videos in Providers.")
        base_url = video.video_base_url(profile, user)
        return cls(
            profile, key, vp, base_url, user.id, brief, illustration.session(chat_id, session_id), chat_id,
            confirm=confirm, pictures=pictures, pending_sources=dict(pending_sources or {}),
            default_source_videos=list(dict.fromkeys(default_source_videos)),
        )

    def _parse_animate(self, directive: str) -> tuple[str, str | None]:
        match = _ANIMATE.fullmatch(directive)
        if not match:
            return directive, None
        number = int(match[1] or match[2])
        if not (1 <= number <= len(self.pictures)):
            raise LookupError(f"There is no picture #{number} in this chat to animate.")
        motion = match[3].strip()
        if not motion:
            raise LookupError(f"How picture #{number} should move was not described.")
        return motion, self.pictures[number - 1].id

    def resolve_reply(self, raw: str) -> tuple[str, list[VideoRef], list[ProposedVideo], list[FailedVideo]]:
        if VIDEO_OPENER not in raw:
            return raw, [], [], []
        events, _ = scan_video_directives(raw)
        if not events:
            return raw, [], [], []
        out: list[str] = []
        videos: list[VideoRef] = []
        proposals: list[ProposedVideo] = []
        failures: list[FailedVideo] = []
        last = 0
        made = 0
        for start, end, directive in events:
            out.append(raw[last:start])
            last = end
            if not directive or made >= MAX_VIDEOS_PER_REPLY:
                continue
            made += 1
            try:
                prompt, source_image = self._parse_animate(directive)
            except LookupError as err:
                fail = FailedVideo(id=uuid.uuid4().hex, profile_id=self.profile.id, prompt=directive, status=410, detail=str(err))
                failures.append(fail)
                out.append(f"[[vid:{fail.id}]]")
                continue
            composed = prompt[:MAX_PICTURE_CHARS] if source_image else illustration.compose_prompt(prompt, self.brief, MAX_PICTURE_CHARS)
            source_videos = [] if source_image else list(self.default_source_videos)
            if self.confirm:
                if self.usage.full(self.profile.image_budget, extra=len(proposals)):
                    continue
                offer = video.proposal(self.profile, composed, source_image=source_image, source_videos=source_videos)
                proposals.append(offer)
                out.append(f"[[vid:{offer.id}]]")
                continue
            source_url = None
            if source_image:
                source_url = self.pending_sources.get(source_image)
                if source_url is None:
                    ref = runtime.db.find_image(self.chat_id, source_image, owner=self.owner)
                    source_url = images.data_url(runtime.settings, self.chat_id, ref) if ref else None
                if source_url is None:
                    fail = FailedVideo(id=uuid.uuid4().hex, profile_id=self.profile.id, prompt=prompt, status=410,
                                       detail="The picture to animate is no longer stored.")
                    failures.append(fail)
                    out.append(f"[[vid:{fail.id}]]")
                    continue
            source_payloads: list[tuple[bytes, VideoMediaType, str | None]] = []
            missing_video = False
            for vid_id in source_videos:
                vref = runtime.db.find_video(self.chat_id, vid_id, owner=self.owner) or images.find_uploaded_video(
                    runtime.settings, self.chat_id, vid_id,
                )
                raw_ref = images.read_video(runtime.settings, self.chat_id, vref) if vref else None
                if vref is None or raw_ref is None:
                    missing_video = True
                    break
                source_payloads.append((raw_ref, vref.media_type, vref.filename))
            if missing_video:
                fail = FailedVideo(id=uuid.uuid4().hex, profile_id=self.profile.id, prompt=composed, status=410,
                                   detail="A reference video is no longer stored.")
                failures.append(fail)
                out.append(f"[[vid:{fail.id}]]")
                continue
            if not self.usage.wait_for_slot(self.profile.image_budget):
                continue
            offer = video.proposal(self.profile, composed, source_image=source_image, source_videos=source_videos)
            try:
                raw_bytes = video.generate_video(
                    self.key, offer.model, composed, offer.resolution, offer.ratio, offer.duration, offer.audio,
                    cancelled=self.cancelled, source_image_url=source_url, source_videos=source_payloads,
                    provider=self.provider, base_url=self.base_url,
                )
            except video.VideoError as err:
                fail = FailedVideo(id=uuid.uuid4().hex, profile_id=self.profile.id, prompt=composed, status=err.status, detail=err.detail)
                failures.append(fail)
                out.append(f"[[vid:{fail.id}]]")
            else:
                if raw_bytes is not None:
                    vref = images.save_video(runtime.settings, self.chat_id, raw_bytes).model_copy(
                        update={
                            "prompt": composed, "model": offer.model, "resolution": offer.resolution, "ratio": offer.ratio,
                            "duration": offer.duration, "audio": offer.audio, "source_image": source_image,
                            "source_videos": offer.source_videos, "created": utcnow(),
                        }
                    )
                    self.stored.append(vref)
                    self.usage.charge(offer.price, generated=True)
                    videos.append(vref)
                    out.append(f"[[vid:{vref.id}]]")
            finally:
                self.usage.release()
        out.append(raw[last:])
        return story.tidy("".join(out)), videos, proposals, failures

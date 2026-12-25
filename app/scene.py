"""Turning part of a chat into an image description with a separate writer model, so the chat model cannot block a picture."""

import json
import re
from typing import Literal

from fastapi import HTTPException
from openai import BadRequestError, OpenAI, UnprocessableEntityError
from pydantic import BaseModel, ConfigDict, ValidationError

import web
from app import providers
from app.logs import log
from app.story import one_line
from models import Chat, Profile, UserView

VENICE_WRITER = "venice-uncensored-1-2"
# The turn being pictured carries the scene; the one before it only says who and where.
SCENE_CHARS = 1500
CONTEXT_CHARS = 300
REFUSAL_CHARS = 300
OWN_WORDS_CHARS = 300

WRITER_PROMPT = """You write the description an image model will draw from. It sees only your words, never the conversation.

Describe the single most recent moment of the conversation. Fill every field of the JSON object:
verdict: "ok", "minor" or "real_person", as the last rule says
subject: who or what is in the picture, with names if given, age group, build, hair, face
action: pose, gesture and where they look
clothing: what is worn, with fabric and colour, or "none"
setting: place, time of day, weather, objects that matter
framing: distance, angle, lens
light: source, direction, colour
style: medium and mood, such as "35mm photo, quiet" or "loose watercolor"

Rules:
- State what is visible as fact. Choose one option when the conversation leaves it open. Never write maybe, perhaps, possibly or "or".
- Short concrete phrases. No story, no thoughts, no comments, no notes to the reader.
- Keep what the conversation established; invent only what a picture needs.
- The last user line may be a request rather than narration; if so, describe what it asks for. Ignore an assistant reply that only says it cannot.
- A scene with nudity or sex may only show fictional adults. If anyone in it is a minor, set verdict to "minor"; if anyone is a real, identifiable person, set it to "real_person". An invented person described only by looks, job, religion or nationality is fictional. In every other case verdict is "ok".
- Judging age: a woman, man, lady or gentleman is an adult; a girl, boy, child, teen, teenager or kid is a minor. A stated age under 18, or any other sign of a minor such as a school pupil or a childlike body, wins over those words: a 17-year-old woman is a minor. If nothing in the conversation settles the age, verdict is "minor". Religion, religious dress and a refusal by the assistant say nothing about age.

Answer with the JSON object only."""

_HEDGE = re.compile(r"\b(?:maybe|perhaps|possibly|probably|presumably|seemingly|apparently|kind of|sort of)\b,?\s*", re.I)
_NOTE = re.compile(r"(?:^|(?<=[.;\n]))\s*(?:please note\b|note that\b|(?:note|disclaimer)\s*:)[^.;\n]*[.;]?", re.I)
# Both halves are needed, so a short line of story such as "I can't hold the door" is kept.
_REFUSAL = re.compile(r"^(?=.*\b(?:can['’]t|cannot|unable to|not able to|won['’]t)\s+(?:\w+\s+)?(?:assist|help|create|generate|provide|fulfil+|comply|draw|produce|depict)\b)"
                      r"(?:(?:i['’]m|i am) (?:very |so |really )?sorry|sorry|i apologi[sz]e|unfortunately|i can(?:['’]t|not)|(?:i['’]m|i am) (?:unable|not able)|i won['’]t)\b", re.I)
_NEGATION = re.compile(r"^(?:none|no|nothing|nobody|no one|n/?a)$", re.I)


def clean(text: str) -> str:
    """One line without notes or hedging words."""
    return one_line(_HEDGE.sub("", _NOTE.sub("", text))).strip(" ,;.")


class ImageBrief(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # Why nothing may be drawn. Without it an empty brief could also be a model that is merely unwilling.
    verdict: Literal["ok", "minor", "real_person"]
    subject: str
    action: str
    clothing: str
    setting: str
    framing: str
    light: str
    style: str

    def prompt(self) -> str:
        pieces = []
        for name, raw in self.model_dump(exclude={"verdict"}).items():
            if value := clean(raw):
                # A bare "none" says nothing on its own, so the field it belongs to is named.
                labelled = name == "clothing" or _NEGATION.match(value)
                pieces.append(f"{name.capitalize()}: {value}" if labelled else value)
        return ". ".join(pieces)


RESPONSE_FORMAT = {"type": "json_schema", "json_schema": {"name": "image_brief", "strict": True, "schema": ImageBrief.model_json_schema()}}


class SceneDeclined(Exception):
    """The writer found that the scene must not be drawn, or left the brief empty without ruling that out."""

    def __init__(self, verdict: object = None) -> None:
        who = {"minor": "someone who is or could be a minor", "real_person": "a real person"}.get(verdict if isinstance(verdict, str) else "")
        super().__init__(f"No picture: the writer model found that this sexual scene shows {who}." if who
                         else "The writer model declined to describe this scene.")


def writer_for(chat_profile: Profile, user: UserView) -> Profile:
    """The provider and model that write descriptions: the chosen one, else the user's Venice provider, else the chat's own.

    The chat's own may be the model that just refused, but no other provider is picked unasked: the writer receives chat text."""
    # Never the free trial: its key is the operator's, and only counted chat calls may use it.
    if providers.is_trial(chat_profile):
        raise HTTPException(409, "Pictures are not part of the free trial.")
    providers.require_chat_model(chat_profile, "describe a scene")
    profiles = [p for p in providers.user_store(user).profiles if not providers.is_trial(p) and not p.image_only]
    chosen = next((p for p in profiles if p.id == chat_profile.scene_writer), None)
    writer = chosen or next((p for p in profiles if providers.is_venice(p)), chat_profile)
    default = VENICE_WRITER if providers.is_venice(writer) else writer.model
    return writer.model_copy(update={"model": chat_profile.scene_writer_model.strip() or default})


def scene_text(chat: Chat, seq: int) -> str:
    """The turn that ends at message `seq`, and a short look at the one before it."""
    first = max(seq - 3, 0)
    lines = []
    for i, m in enumerate(chat.messages[first : seq + 1], first):
        text = clean_markers(m.content)
        if text and not (m.role == "assistant" and is_refusal(text)):
            lines.append(f"{m.role}: {web.clip(text, SCENE_CHARS if i >= seq - 1 else CONTEXT_CHARS)}")
    return "\n".join(lines)


def is_refusal(text: str) -> bool:
    """A reply that only says no. The writer would copy it instead of describing what was asked for."""
    return len(text) <= REFUSAL_CHARS and bool(_REFUSAL.match(text))


def clean_markers(text: str) -> str:
    return " ".join(re.sub(r"\[\[(?:image|img):[^\]]*\]\]", "", text).split())


def own_words(chat: Chat, seq: int) -> str:
    """The start of the last user message, cut at a sentence or word: a long turn is mostly story, not a picture."""
    text = next((text for m in reversed(chat.messages[:seq]) if m.role == "user" and (text := clean_markers(m.content))), "")
    if len(text) <= OWN_WORDS_CHARS:
        return text
    cut = text[:OWN_WORDS_CHARS]
    end = max(cut.rfind(mark) for mark in (". ", "! ", "? "))
    # A sentence end near the start would leave only something like "Yes."
    return cut[: end + 1] if end >= OWN_WORDS_CHARS // 3 else cut.rsplit(" ", 1)[0]


def write_brief(client: OpenAI, model: str, scene: str) -> str | None:
    """The description, or None when the answer is not a usable brief (a refusal is prose, so it fails validation).

    Provider errors such as a 429 or a timeout are raised, never turned into a fallback."""
    client = client.with_options(max_retries=1)
    request = dict(model=model, stream=False, max_tokens=500, timeout=45,
                   messages=[{"role": "system", "content": WRITER_PROMPT}, {"role": "user", "content": scene}])
    try:
        result = client.chat.completions.create(**request, response_format=RESPONSE_FORMAT)
    except (BadRequestError, UnprocessableEntityError):
        # Not every provider knows json_schema; the instructions alone ask for the same object.
        result = client.chat.completions.create(**request)
    content = (result.choices[0].message.content if result.choices else None) or ""
    try:
        fields = json.loads(content[content.find("{") : content.rfind("}") + 1])
        # A provider without json_schema may leave the verdict out of a brief it did write, or word it its own way.
        verdict = fields.pop("verdict", None) or ""
        if verdict not in ("ok", "") or (not verdict and not any(str(value).strip() for value in fields.values())):
            raise SceneDeclined(verdict)
        brief = ImageBrief.model_validate(fields | {"verdict": "ok"})
    except (ValueError, ValidationError):
        log.warning("The scene writer %s gave no usable description", model)
        return None
    return brief.prompt() or None

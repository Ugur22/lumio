"""Visual briefs, image catalog prices and the session spend guard."""

import hashlib
import itertools
import json
import math
import re
import threading
import time
import uuid
from dataclasses import dataclass, field
from types import SimpleNamespace

import httpx2
from fastapi import HTTPException
from markdown_it import MarkdownIt
from openai import OpenAI, OpenAIError

import images
import profile_store
import secret_store
from app import providers, runtime, story
from app.logs import log
from models import FailedImage, ImageData, ImageRef, Profile, ProposedImage, UserView, VisualBrief, Visuals

MODELARK_URL = "https://ark.ap-southeast.bytepluses.com/api/v3"
MODELARK_MODEL = "dola-seedream-5-5-261028"
MODELARK_SIZES = {"1024x1024", "1536x1024", "1024x1536", "1792x1024", "1024x1792"}
PROMPT_LIMIT = 1500
EDIT_UNSUPPORTED = "Only Seedream through ModelArk can change an existing picture. Choose ModelArk under Illustrations in Providers."
# Forgiving about what follows the number, because a missed match would be drawn, and billed, as a new picture. Without "#" only
# the colon counts: "edit 3-story house" is a description.
_EDIT = re.compile(r"edit\s*(?:#\s*(\d{1,6})\b[\s:;,.–—-]*|(\d{1,6})\s*:\s*)(.*)", re.I | re.S)
BUDGET_REACHED = "Illustration budget reached. Raise it in Visuals to continue."
# Kept for the directive however long the cast and style are.
DIRECTIVE_MIN = 600
_markdown = MarkdownIt().enable("strikethrough")


def fit(lines: list[str], room: int) -> list[str]:
    """Shortens the longest lines until all of them, each with its line break, fit in `room` characters."""
    room -= len(lines)
    sizes = {}
    for done, i in enumerate(sorted(range(len(lines)), key=lambda i: len(lines[i]))):
        sizes[i] = min(len(lines[i]), max(room, 0) // (len(lines) - done))
        room -= sizes[i]
    return [line[: sizes[i]] for i, line in enumerate(lines)]


def compose_prompt(directive: str, brief: VisualBrief) -> str:
    pieces = []
    for token in _markdown.parse(directive):
        if token.type in ("fence", "code_block"):
            pieces.append(token.content)
        if token.type == "inline":
            pieces.append("".join(
                " " if t.type in ("softbreak", "hardbreak") else t.content
                for t in token.children if t.type in ("text", "code_inline", "image", "softbreak", "hardbreak")
            ))
    text = " ".join(" ".join(pieces).split())
    look = []
    for name, appearance in brief.cast.items():
        if appearance.strip() and story.lore_matches(name, text):
            look.append(f"{name}: {appearance.strip()}")
    if brief.style.strip():
        look.append(f"Style: {brief.style.strip()}")
    full = len("\n".join([text, *look]))
    # Cast and style keep a character the same from picture to picture, so a long directive gives way to them.
    look = fit(look, PROMPT_LIMIT - min(len(text), DIRECTIVE_MIN))
    text = text[: PROMPT_LIMIT - sum(len(line) + 1 for line in look)]
    if full > PROMPT_LIMIT:
        log.debug("Illustration prompt truncated, dropped %d characters", full - PROMPT_LIMIT)
    return "\n".join([text, *look])


def supports_edits(profile: Profile) -> bool:
    """Whether the image provider can change an existing picture."""
    return profile.image_provider == "modelark"


def require_edits(profile: Profile) -> None:
    if not supports_edits(profile):
        raise HTTPException(409, EDIT_UNSUPPORTED)


def can_edit(profile: Profile) -> bool:
    """Whether the chat model may ask to change earlier pictures. An images-only provider has no chat model to ask."""
    return supports_edits(profile) and not profile.image_only


def pin_image_only(profile: Profile) -> None:
    """Fixes everything about an images-only provider that is not the user's to choose, so no edit can turn it into a chat
    provider or send its key to another host."""
    profile.base_url, profile.model = MODELARK_URL, MODELARK_MODEL
    profile.image_provider, profile.image_model = "modelark", MODELARK_MODEL
    profile.needs_key, profile.vision, profile.context_window = True, False, None
    profile.image_key_profile = ""


class DirectReply:
    """Stands in for the chat model's stream when there is no chat model: one chunk that asks for the user's own picture.
    Going through the normal reply keeps prices, budget, saving and older clients working the same way."""

    def __init__(self, content: str) -> None:
        prompt = story.one_line(content)
        if not prompt:
            raise HTTPException(422, "Describe the picture first.")
        # The space keeps a description that itself ends in "]" from closing the directive one character early.
        self.text = f"{story.OPENER} {prompt} ]]"
        if (over := len(self.text) - story.MAX_DIRECTIVE_CHARS) > 0:
            raise HTTPException(422, f"This description is {over} characters too long for one picture. Shorten it and send it again.")

    def __iter__(self):
        yield SimpleNamespace(choices=[SimpleNamespace(delta=SimpleNamespace(content=self.text), finish_reason="stop")])

    def close(self) -> None:
        pass


_catalogs: dict[tuple[str, str, bytes], tuple[float, dict]] = {}
_cache_lock = threading.Lock()


def modelark_key(profile: Profile, user: UserView, mine: list[Profile] | None = None) -> str | None:
    """`mine` is the caller's own stored providers, for a caller that has already loaded them."""
    if profile.image_only:  # ModelArk is the provider itself, so its key is the provider's own
        return providers.profile_key(profile, user)
    if profile.image_key_profile:
        # Looked up in the caller's own store, so an id can never borrow another user's key.
        if mine is None:
            mine = profile_store.load_store(runtime.settings, user).profiles
        shared = next((p for p in mine if p.id == profile.image_key_profile and p.image_only), None)
        return providers.profile_key(shared, user) if shared else None
    return secret_store.get_key(profile_store.modelark_account(user, profile.id))


def _get_models(url: str, key: str | None, direct: bool) -> list:
    headers = {"Authorization": f"Bearer {key}"} if key else {}
    params = {} if direct else {"type": "image"}
    response = httpx2.get(f"{url}/models", params=params, headers=headers, timeout=5, follow_redirects=False)
    if direct and response.status_code == 401:
        raise HTTPException(422, "ModelArk rejected the API key. Check your BytePlus key.")
    response.raise_for_status()
    return response.json()["data"]


def catalog(profile: Profile, key: str | None) -> dict | None:
    url = MODELARK_URL if profile.image_provider == "modelark" else profile.base_url
    cache_key = (profile.image_provider, url, hashlib.sha256((key or "").encode()).digest())
    with _cache_lock:
        cached = _catalogs.get(cache_key)
        if cached and time.monotonic() < cached[0]:
            return cached[1]
    providers.ensure_public_url(url)
    try:
        data = _get_models(url, key, profile.image_provider == "modelark")
        if not isinstance(data, list) or not all(isinstance(m, dict) and isinstance(m.get("id"), str) for m in data):
            return None
        models = {m["id"]: m.get("model_spec") for m in data}
    except (httpx2.HTTPError, httpx2.InvalidURL, ValueError, KeyError, TypeError, OSError):
        return None
    with _cache_lock:
        if len(_catalogs) >= 128:
            _catalogs.pop(next(iter(_catalogs)))
        _catalogs[cache_key] = time.monotonic() + 600, models
    return models


def price(profile: Profile, key: str | None, edit: bool = False) -> float | None:
    if profile.image_provider == "modelark":
        if profile.image_model != MODELARK_MODEL or profile.image_size not in MODELARK_SIZES:
            return None
        # All supported fixed sizes fall within the first Seedream 5.5 output tier; a picture sent along to be changed adds $0.008.
        return 0.028 if edit else 0.02
    try:
        spec = (catalog(profile, key) or {}).get(profile.image_model)
        pricing = spec["pricing"]
        size = profile.image_size
        tier = "2K" if "1792" in size else "1.5K" if "1536" in size else "1K"
        tiers = pricing.get("resolutions", {})
        if tier == "1.5K" and tier not in tiers:
            tier = "2K"
        rate = tiers.get(size, tiers.get(tier, pricing.get(size, pricing.get("generation"))))
        usd = float(rate["usd"] if isinstance(rate, dict) else rate)
        return usd if math.isfinite(usd) and usd >= 0 else None
    except (HTTPException, KeyError, AttributeError, TypeError, ValueError, OverflowError):
        return None


def image_failure(error: Exception, profile: Profile, key: str | None, prompt: str) -> FailedImage:
    status, detail = providers.provider_error_parts(error, key, 2000)
    try:
        body = json.loads(error.response.text)
    except (ValueError, AttributeError, TypeError):
        body = getattr(error, "body", None)
    fields = body if isinstance(body, dict) else {}
    for part in ("error", "details"):
        if isinstance(fields.get(part), dict):
            fields = fields | fields[part]

    def clean(name, limit):
        value = fields.get(name)
        return providers.redact(value.strip(), key)[:limit] if isinstance(value, str) and value.strip() else None

    reason = providers.readable_reason(detail)[:200]
    if profile.image_provider == "modelark":
        reason = {401: "Check the ModelArk API key in Providers.",
                  402: "Out of ModelArk credits.",
                  403: "Check access to Seedream 5.5 in ModelArk."}.get(status, reason)
    elif status == 401 and "PRO_ONLY_MODEL" in detail:
        reason = "This model needs a paid plan."
    elif status == 402:
        reason = "Out of credits."
    elif status == 403:
        reason = "The key is IP-restricted. Add the deployed server’s egress IP to the API key’s IP allowlist (ipAllowlist)."
    elif status == 422:
        reason = clean("message", 200) or clean("error", 200) or "The provider rejected the image prompt."
    failure = FailedImage(id=uuid.uuid4().hex, profile_id=profile.id, image_provider=profile.image_provider,
                          prompt=prompt, status=status, detail=reason)
    if status == 422 and profile.image_provider == "profile":
        failure.retryable = fields.get("retryable") is True
        failure.suggested_prompt = clean("suggested_prompt", PROMPT_LIMIT)
        failure.recommended_model = clean("recommended_model", 120)
        if isinstance(fields.get("credits_refunded"), bool):
            failure.credits_refunded = fields["credits_refunded"]
    return failure


def proposal(profile: Profile, key: str | None, prompt: str, suggested: bool = False, edit_of: str | None = None) -> ProposedImage:
    return ProposedImage(id=uuid.uuid4().hex, profile_id=profile.id, image_provider=profile.image_provider, prompt=prompt,
                         model=profile.image_model, size=profile.image_size, price=price(profile, key, bool(edit_of)), suggested=suggested,
                         edit_of=edit_of)


@dataclass
class SessionUsage:
    count: int = 0
    pending: int = 0
    spent: float | None = 0
    notified: int = 0
    changed: threading.Condition = field(default_factory=threading.Condition)

    def view(self, brief: VisualBrief) -> Visuals:
        with self.changed:
            return Visuals(**brief.model_dump(), images_generated=self.count, estimated_spend=self.spent)

    def reserve(self, limit: int) -> bool:
        with self.changed:
            # A pending image can still fail, freeing a slot for another directive from the same reply.
            while self.count < limit <= self.count + self.pending:
                self.changed.wait()
            if limit and self.count >= limit:
                return False
            self.pending += 1
            return True

    def release(self) -> None:
        with self.changed:
            self.pending -= 1
            self.changed.notify_all()

    def charge(self, cost: float | None, generated: bool) -> None:
        with self.changed:
            self.count += int(generated)
            self.spent = None if cost is None or self.spent is None else round(self.spent + cost, 8)

    def full(self, limit: int, extra: int = 0) -> bool:
        with self.changed:
            return bool(limit) and self.count + extra >= limit

    def note(self, limit: int) -> str | None:
        with self.changed:
            if limit and self.count >= limit and self.notified != limit:
                return f"Illustration budget reached ({limit}). Raise it in Visuals to continue."
        return None


_sessions: dict[tuple[str, str], SessionUsage] = {}


def session(chat_id: str, session_id: str) -> SessionUsage:
    return _sessions.setdefault((chat_id, session_id), SessionUsage())


def forget(chat_id: str) -> None:
    for key in list(_sessions):
        if key[0] == chat_id:
            _sessions.pop(key, None)


@dataclass
class Illustrator:
    client: OpenAI
    profile: Profile
    key: str | None
    owner: str
    brief: VisualBrief
    usage: SessionUsage
    cancelled: threading.Event = field(default_factory=threading.Event)
    # Quote each picture and wait for the user instead of generating it.
    confirm: bool = False
    offered: itertools.count = field(default_factory=itertools.count)
    chat_id: str = ""
    # The chat's pictures the chat model may ask to change, in the order it was told; empty when it may not.
    pictures: list[ImageRef] = field(default_factory=list)

    @classmethod
    def for_chat(cls, client: OpenAI, profile: Profile, key: str | None, user: UserView, brief: VisualBrief, chat_id: str, session_id: str):
        if profile.image_provider == "modelark":
            key = modelark_key(profile, user)
            if not key:
                raise HTTPException(409, "Add your ModelArk API key under Illustrations in Providers.")
            client = providers.client_for(MODELARK_URL, key)
        return cls(client, profile, key, user.id, brief, session(chat_id, session_id), chat_id=chat_id)

    def resolve(self, directive: str) -> tuple[str, str | None]:
        """The prompt of a directive and the id of the picture it changes. LookupError when there is no such picture."""
        match = _EDIT.fullmatch(directive) if can_edit(self.profile) else None
        if not match:
            return directive, None
        number = int(match[1] or match[2])
        if not 1 <= number <= len(self.pictures):
            raise LookupError(f"There is no picture #{number} in this chat to change.")
        if not match[3].strip():
            raise LookupError(f"What to change about picture #{number} was not described.")
        return match[3].strip(), self.pictures[number - 1].id

    def missing(self, prompt: str, why: str) -> FailedImage:
        return FailedImage(id=uuid.uuid4().hex, profile_id=self.profile.id, image_provider=self.profile.image_provider, prompt=prompt,
                           status=410, detail=why)

    def propose(self, directive: str, edit_of: str | None = None) -> ProposedImage | None:
        # Offers of this reply count too, so its total never covers more pictures than the budget allows.
        if self.usage.full(self.profile.image_budget, extra=next(self.offered)):
            return None
        return proposal(self.profile, self.key, directive, edit_of=edit_of)

    def generate(self, directive: str, edit_of: str | None = None, suggested: bool = False) -> ImageData | FailedImage | None:
        # The picture being changed already has the cast and style; repeating them would invite other changes.
        prompt = directive if suggested or edit_of else compose_prompt(directive, self.brief)
        source = None
        if edit_of:
            ref = runtime.db.find_image(self.chat_id, edit_of, owner=self.owner)
            source = images.data_url(runtime.settings, self.chat_id, ref) if ref else None
            if source is None:
                return self.missing(directive, "The picture to change is no longer stored. Ask for a new one instead.")
        cost = price(self.profile, self.key, bool(edit_of))
        if not self.usage.reserve(self.profile.image_budget):
            return None
        try:
            for attempt in range(2):
                # Stop cancels the asyncio task but cannot interrupt a worker already in an SDK call or backoff.
                if self.cancelled.is_set():
                    return None
                try:
                    data = providers.generate_image(self.client, self.profile, prompt, self.owner, source)
                except (OpenAIError, ValueError, TypeError, IndexError, AttributeError) as error:
                    failure = image_failure(error, self.profile, self.key, directive)
                    if failure.credits_refunded is False:
                        self.usage.charge(cost, generated=False)
                    if not attempt and (failure.retryable or failure.status in (429, 503)):
                        if failure.status in (429, 503):
                            time.sleep(2)
                        continue
                    if suggested or failure.status == 422:
                        log.warning("Illustration failed (%s)", failure.status)
                    else:
                        log.warning("Illustration failed (%s: %s) for prompt %r", failure.status, failure.detail, directive[:200])
                    return failure
                self.usage.charge(cost, generated=True)
                return data
        finally:
            self.usage.release()

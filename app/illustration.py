"""Visual briefs, image catalog prices and the session spend guard."""

import hashlib
import itertools
import json
import math
import threading
import time
import uuid
from dataclasses import dataclass, field

import httpx2
from fastapi import HTTPException
from markdown_it import MarkdownIt
from openai import OpenAI, OpenAIError

import profile_store
import secret_store
from app import providers, story
from app.logs import log
from models import FailedImage, ImageData, Profile, ProposedImage, UserView, VisualBrief, Visuals

MODELARK_URL = "https://ark.ap-southeast.bytepluses.com/api/v3"
MODELARK_MODEL = "dola-seedream-5-5-261028"
MODELARK_SIZES = {"1024x1024", "1536x1024", "1024x1536", "1792x1024", "1024x1792"}
PROMPT_LIMIT = 1500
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


_catalogs: dict[tuple[str, str, bytes], tuple[float, dict]] = {}
_cache_lock = threading.Lock()


def modelark_key(profile: Profile, user: UserView) -> str | None:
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


def price(profile: Profile, key: str | None) -> float | None:
    if profile.image_provider == "modelark":
        # All supported fixed sizes fall within the first Seedream 5.5 output tier.
        return 0.02 if profile.image_model == MODELARK_MODEL and profile.image_size in MODELARK_SIZES else None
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


def proposal(profile: Profile, key: str | None, prompt: str, suggested: bool = False) -> ProposedImage:
    return ProposedImage(id=uuid.uuid4().hex, profile_id=profile.id, image_provider=profile.image_provider, prompt=prompt,
                         model=profile.image_model, size=profile.image_size, price=price(profile, key), suggested=suggested)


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

    @classmethod
    def for_chat(cls, client: OpenAI, profile: Profile, key: str | None, user: UserView, brief: VisualBrief, usage: SessionUsage):
        if profile.image_provider == "modelark":
            key = modelark_key(profile, user)
            if not key:
                raise HTTPException(409, "Add your ModelArk API key under Illustrations in Providers.")
            client = providers.client_for(MODELARK_URL, key)
        return cls(client, profile, key, user.id, brief, usage)

    def propose(self, directive: str) -> ProposedImage | None:
        # Offers of this reply count too, so its total never covers more pictures than the budget allows.
        if self.usage.full(self.profile.image_budget, extra=next(self.offered)):
            return None
        return proposal(self.profile, self.key, directive)

    def generate(self, directive: str, suggested: bool = False) -> ImageData | FailedImage | None:
        prompt = directive if suggested else compose_prompt(directive, self.brief)
        if not self.usage.reserve(self.profile.image_budget):
            return None
        try:
            for attempt in range(2):
                # Stop cancels the asyncio task but cannot interrupt a worker already in an SDK call or backoff.
                if self.cancelled.is_set():
                    return None
                try:
                    data = providers.generate_image(self.client, self.profile, prompt, self.owner)
                except (OpenAIError, ValueError, TypeError, IndexError, AttributeError) as error:
                    failure = image_failure(error, self.profile, self.key, directive)
                    if failure.credits_refunded is False:
                        self.usage.charge(price(self.profile, self.key), generated=False)
                    if not attempt and (failure.retryable or failure.status in (429, 503)):
                        if failure.status in (429, 503):
                            time.sleep(2)
                        continue
                    if suggested or failure.status == 422:
                        log.warning("Illustration failed (%s)", failure.status)
                    else:
                        log.warning("Illustration failed (%s: %s) for prompt %r", failure.status, failure.detail, directive[:200])
                    return failure
                self.usage.charge(price(self.profile, self.key), generated=True)
                return data
        finally:
            self.usage.release()

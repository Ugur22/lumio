"""Visual briefs, image catalog prices and the session spend guard."""

import hashlib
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

from app import providers, story
from app.logs import log
from models import FailedImage, ImageData, Profile, VisualBrief, Visuals

PROMPT_LIMIT = 1500
_markdown = MarkdownIt().enable("strikethrough")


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
    lines = [text]
    for name, appearance in brief.cast.items():
        if appearance.strip() and story.lore_matches(name, text):
            lines.append(f"{name}: {appearance.strip()}")
    if brief.style.strip():
        lines.append(f"Style: {brief.style.strip()}")
    prompt = "\n".join(lines)
    if len(prompt) > PROMPT_LIMIT:
        log.debug("Illustration prompt truncated, dropped %d characters", len(prompt) - PROMPT_LIMIT)
    return prompt[:PROMPT_LIMIT]


_catalogs: dict[tuple[str, bytes], tuple[float, dict]] = {}
_cache_lock = threading.Lock()


def _get_models(url: str, key: str | None) -> list:
    headers = {"Authorization": f"Bearer {key}"} if key else {}
    response = httpx2.get(f"{url}/models", params={"type": "image"}, headers=headers, timeout=5, follow_redirects=False)
    response.raise_for_status()
    return response.json()["data"]


def catalog(profile: Profile, key: str | None) -> dict | None:
    url = profile.base_url
    cache_key = (url, hashlib.sha256((key or "").encode()).digest())
    with _cache_lock:
        cached = _catalogs.get(cache_key)
        if cached and time.monotonic() < cached[0]:
            return cached[1]
    providers.ensure_public_url(url)
    try:
        data = _get_models(url, key)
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
    if status == 401 and "PRO_ONLY_MODEL" in detail:
        reason = "This model needs a paid plan."
    elif status == 402:
        reason = "Out of credits."
    elif status == 403:
        reason = "The key is IP-restricted. Add the deployed server’s egress IP to the API key’s IP allowlist (ipAllowlist)."
    elif status == 422:
        reason = clean("message", 200) or clean("error", 200) or "The provider rejected the image prompt."
    failure = FailedImage(id=uuid.uuid4().hex, profile_id=profile.id, prompt=prompt, status=status, detail=reason)
    if status == 422:
        failure.retryable = fields.get("retryable") is True
        failure.suggested_prompt = clean("suggested_prompt", PROMPT_LIMIT)
        failure.recommended_model = clean("recommended_model", 120)
        if isinstance(fields.get("credits_refunded"), bool):
            failure.credits_refunded = fields["credits_refunded"]
    return failure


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

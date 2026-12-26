import hashlib
import itertools
import json
import math
import re
import threading
import time
import uuid
from collections.abc import Callable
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
from app.image_usage import BUDGET_REACHED as BUDGET_REACHED
from app.image_usage import SessionUsage, session
from app.image_usage import forget as forget
from app.logs import log
from models import MAX_EDIT_SOURCES, MAX_PICTURE_CHARS, Brainstorm, FailedImage, ImageData, ImageRef, Profile, ProposedImage, SizeOffer, UserView, VisualBrief

MODELARK_URL = "https://ark.ap-southeast.bytepluses.com/api/v3"
MODELARK_MODEL = "dola-seedream-5-5-261028"
VENICE_SIZES = {"auto", "256x256", "512x512", "1024x1024", "1536x1024", "1024x1536", "1792x1024", "1024x1792"}
CARD_SIZES = ("1792x1024", "1536x1024", "1024x1024", "1024x1536", "1024x1792")
# Seedream 5.5 official 1.5K (Tier 1, <= 2.60 MP, $0.02) and 2K (Tier 2, <= 4.62 MP, $0.035) sizes, widest to tallest.
MODELARK_STANDARD_SIZES = ("2688x896", "2352x1008", "2048x1152", "1872x1248", "1536x1536", "1248x1872", "1152x2048")
MODELARK_HD_SIZES = ("3456x1152", "3136x1344", "2816x1584", "2496x1664", "2048x2048", "1664x2496", "1584x2816")
MODELARK_LEGACY_UPGRADE = {
    "1792x1024": "2048x1152",
    "1536x1024": "1872x1248",
    "1024x1024": "1536x1536",
    "1024x1536": "1248x1872",
    "1024x1792": "1152x2048",
}
MODELARK_CARD_SIZES = (*MODELARK_STANDARD_SIZES, *MODELARK_HD_SIZES)
MODELARK_SIZES = {*MODELARK_LEGACY_UPGRADE, *MODELARK_CARD_SIZES}
MODELARK_TIER1_MAX_PIXELS = 2_601_123  # floor(1536**2 * 1.05**2)
PROMPT_LIMIT = MAX_PICTURE_CHARS
EDIT_UNSUPPORTED = "Only Seedream through ModelArk can change an existing picture. Choose ModelArk under Illustrations in Providers."
_SEP = r"(?:\s*,\s*(?:and\s+)?|\s+(?:and|\+|&)\s+|\s*[+&]\s*)"
_HASH_NUMBERS = rf"(#\s*\d{{1,6}}(?:(?:{_SEP}|\s+)#\s*\d{{1,6}})*)\b[\s:;,.–—-]*"
_BARE_NUMBERS_WITH_COLON = rf"(\d{{1,6}}(?:{_SEP}\d{{1,6}})*)\s*:\s*"
_EDIT = re.compile(rf"edit\s*(?:{_HASH_NUMBERS}|{_BARE_NUMBERS_WITH_COLON})(.*)", re.I | re.S)
_DIGITS = re.compile(r"\d{1,6}")
ROOM_KEPT_FOR_DIRECTIVE = 600
_markdown = MarkdownIt().enable("strikethrough")


def fit(lines: list[str], room: int) -> list[str]:
    room -= len(lines)
    sizes = {}
    for done, i in enumerate(sorted(range(len(lines)), key=lambda i: len(lines[i]))):
        sizes[i] = min(len(lines[i]), max(room, 0) // (len(lines) - done))
        room -= sizes[i]
    return [line[: sizes[i]] for i, line in enumerate(lines)]


def compose_prompt(directive: str, brief: VisualBrief, limit: int = PROMPT_LIMIT) -> str:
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
    look = fit(look, limit - min(len(text), ROOM_KEPT_FOR_DIRECTIVE))
    text = text[: limit - sum(len(line) + 1 for line in look)]
    if full > limit:
        log.debug("Illustration prompt truncated, dropped %d characters", full - limit)
    return "\n".join([text, *look])


def supports_edits(profile: Profile) -> bool:
    return profile.image_provider == "modelark"


def require_edits(profile: Profile) -> None:
    if not supports_edits(profile):
        raise HTTPException(409, EDIT_UNSUPPORTED)


def can_edit(profile: Profile) -> bool:
    return supports_edits(profile) and not profile.image_only


def accepts_uploads(profile: Profile) -> bool:
    return profile.vision or (profile.image_only and supports_edits(profile))


def source_ids(edit_of: str | None = None, edit_sources: list[str] | tuple[str, ...] = ()) -> list[str]:
    ids = list(edit_sources)
    if edit_of and edit_of not in ids:
        ids.insert(0, edit_of)
    return list(dict.fromkeys(ids))


def pin_image_only(profile: Profile) -> None:
    profile.base_url, profile.model = MODELARK_URL, MODELARK_MODEL
    profile.image_provider, profile.image_model = "modelark", MODELARK_MODEL
    profile.needs_key, profile.vision, profile.context_window = True, False, None
    profile.image_key_profile = ""
    profile.video_only, profile.video_provider, profile.video_model, profile.video_key_profile, profile.video_workspace = False, "none", None, "", ""


class DirectReply:
    def __init__(self, content: str) -> None:
        prompt = story.prompt_line(content)
        if not prompt:
            raise HTTPException(422, "Describe the picture first.")
        close_apart_from_prompt = " ]]"
        self.text = f"{story.OPENER} {prompt}{close_apart_from_prompt}"
        if (over := len(self.text) - story.MAX_DIRECTIVE_CHARS) > 0:
            raise HTTPException(422, f"This description is {over} characters too long for one picture. Shorten it and send it again.")

    def __iter__(self):
        yield SimpleNamespace(choices=[SimpleNamespace(delta=SimpleNamespace(content=self.text), finish_reason="stop")])

    def close(self) -> None:
        pass


_catalogs: dict[tuple[str, str, bytes], tuple[float, dict]] = {}
_cache_lock = threading.Lock()


def modelark_key(profile: Profile, user: UserView, mine: list[Profile] | None = None) -> str | None:
    if profile.image_only:
        return providers.profile_key(profile, user)
    if profile.image_key_profile:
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


def price(profile: Profile, key: str | None, edit: bool | int = False) -> float | None:
    if profile.image_provider == "modelark":
        if profile.image_model != MODELARK_MODEL or profile.image_size not in MODELARK_SIZES:
            return None
        w, h = (int(part) for part in profile.image_size.split("x"))
        # Tier 1 (<= 2.60 MP, 1.5K) is $0.02; Tier 2 (<= 4.62 MP, 2K) is $0.035; each input reference image adds $0.008.
        base = 0.02 if w * h <= MODELARK_TIER1_MAX_PIXELS else 0.035
        return round(base + 0.008 * int(edit), 4)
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


def prompt_limit(profile: Profile, key: str | None) -> int:
    """Venice publishes a limit per image model and refuses a longer prompt."""
    if profile.image_provider == "modelark":
        return PROMPT_LIMIT
    try:
        limit = int((catalog(profile, key) or {})[profile.image_model]["constraints"]["promptCharacterLimit"])
    except (HTTPException, KeyError, TypeError, ValueError, OverflowError):
        return PROMPT_LIMIT
    return min(limit, PROMPT_LIMIT) if limit > 0 else PROMPT_LIMIT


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


def size_offers(profile: Profile, key: str | None, edit: bool | int) -> list[SizeOffer]:
    """The shapes to choose from with their prices; none for a provider that is never sent a size."""
    if profile.image_provider != "modelark" and not providers.is_venice(profile):
        return []
    own = profile.image_size
    base = MODELARK_CARD_SIZES if profile.image_provider == "modelark" else CARD_SIZES
    sizes = [own if size == "1024x1024" and own in ("256x256", "512x512") else size for size in base]
    if own == "auto":
        sizes.insert(0, own)
    return [SizeOffer(size=size, price=price(profile.model_copy(update={"image_size": size}), key, edit)) for size in sizes]


def proposal(profile: Profile, key: str | None, prompt: str, suggested: bool = False, edit_of: str | None = None,
             edit_sources: list[str] | tuple[str, ...] = ()) -> ProposedImage:
    limit = prompt_limit(profile, key)
    size = MODELARK_LEGACY_UPGRADE.get(profile.image_size, profile.image_size) if profile.image_provider == "modelark" else profile.image_size
    priced = profile.model_copy(update={"image_size": size}) if size != profile.image_size else profile
    sources = source_ids(edit_of, edit_sources)
    primary = sources[0] if sources else None
    return ProposedImage(id=uuid.uuid4().hex, profile_id=profile.id, image_provider=profile.image_provider, prompt=prompt[:limit], max_chars=limit,
                         model=profile.image_model, size=size, price=price(priced, key, len(sources)), suggested=suggested,
                         edit_of=primary, edit_sources=sources, sizes=size_offers(priced, key, len(sources)))


@dataclass
class Illustrator:
    client: OpenAI
    profile: Profile
    key: str | None
    owner: str
    brief: VisualBrief
    usage: SessionUsage
    cancelled: threading.Event = field(default_factory=threading.Event)
    confirm: bool = False
    offered: itertools.count = field(default_factory=itertools.count)
    chat_id: str = ""
    pictures: list[ImageRef] = field(default_factory=list)
    pending_sources: dict[str, str] = field(default_factory=dict)
    default_sources: list[str] = field(default_factory=list)
    start_brainstorm: Callable[..., Brainstorm] | None = None

    @classmethod
    def for_chat(cls, client: OpenAI, profile: Profile, key: str | None, user: UserView, brief: VisualBrief, chat_id: str, session_id: str):
        if profile.image_provider == "modelark":
            key = modelark_key(profile, user)
            if not key:
                raise HTTPException(409, "Add your ModelArk API key under Illustrations in Providers.")
            client = providers.client_for(MODELARK_URL, key)
        return cls(client, profile, key, user.id, brief, session(chat_id, session_id), chat_id=chat_id)

    def edit_request(self, text: str) -> tuple[list[int], str, list[str | None]] | None:
        match = _EDIT.fullmatch(text)
        if not match:
            return None
        numbers = list(dict.fromkeys(int(n) for n in _DIGITS.findall(match[1] or match[2])))
        ids = [self.pictures[n - 1].id if 1 <= n <= len(self.pictures) else None for n in numbers]
        return numbers, match[3].strip(), ids

    def resolve_sources(self, directive: str) -> tuple[str, list[str]]:
        if self.default_sources:
            return directive, list(self.default_sources)
        edit = self.edit_request(directive) if can_edit(self.profile) else None
        if not edit:
            return directive, []
        numbers, change, picture_ids = edit
        for number, picture_id in zip(numbers, picture_ids):
            if not picture_id:
                raise LookupError(f"There is no picture #{number} in this chat to change.")
        if len(picture_ids) > MAX_EDIT_SOURCES:
            raise LookupError(f"At most {MAX_EDIT_SOURCES} reference pictures can be used at once.")
        if not change:
            if len(numbers) == 1:
                raise LookupError(f"What to change about picture #{numbers[0]} was not described.")
            raise LookupError("What to make with those reference pictures was not described.")
        return change, [pid for pid in picture_ids if pid]

    def resolve(self, directive: str) -> tuple[str, str | None]:
        prompt, sources = self.resolve_sources(directive)
        return prompt, (sources[0] if sources else None)

    def picture_to_improve(self, idea: str) -> tuple[str, str | None, list[str]]:
        edit = self.edit_request(idea)
        if not edit:
            return idea, None, []
        _, change, picture_ids = edit
        valid = [pid for pid in picture_ids if pid] if can_edit(self.profile) and all(picture_ids) else []
        valid = valid[:MAX_EDIT_SOURCES]
        return change, (valid[0] if valid else None), valid

    def missing(self, prompt: str, why: str) -> FailedImage:
        return FailedImage(id=uuid.uuid4().hex, profile_id=self.profile.id, image_provider=self.profile.image_provider, prompt=prompt,
                           status=410, detail=why)

    def propose(self, directive: str, edit_of: str | None = None, edit_sources: list[str] | tuple[str, ...] = ()) -> ProposedImage | None:
        if self.usage.full(self.profile.image_budget, extra=next(self.offered)):
            return None
        return proposal(self.profile, self.key, directive, edit_of=edit_of, edit_sources=edit_sources)

    def generate(self, directive: str, edit_of: str | None = None, suggested: bool = False,
                 edit_sources: list[str] | tuple[str, ...] = ()) -> ImageData | FailedImage | None:
        # The picture being changed already has the cast and style; repeating them would invite other changes.
        limit = prompt_limit(self.profile, self.key)
        ids = source_ids(edit_of, edit_sources)
        prompt = directive[:limit] if suggested or ids else compose_prompt(directive, self.brief, limit)
        sources: list[str] = []
        for sid in ids:
            source = self.pending_sources.get(sid)
            if source is None:
                ref = runtime.db.find_image(self.chat_id, sid, owner=self.owner)
                source = images.data_url(runtime.settings, self.chat_id, ref) if ref else None
            if source is None:
                return self.missing(directive, "The picture to change is no longer stored. Ask for a new one instead.")
            sources.append(source)
        cost = price(self.profile, self.key, len(ids))
        if not self.usage.wait_for_slot(self.profile.image_budget):
            return None
        try:
            for attempt in range(2):
                # Stop cancels the asyncio task but cannot interrupt a worker already in an SDK call or backoff.
                if self.cancelled.is_set():
                    return None
                try:
                    data = providers.generate_image(self.client, self.profile, prompt, self.owner, sources or None)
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
                    elif failure.status is None:
                        log.warning("Illustration failed (%s: %s) for prompt %r", type(error).__name__, failure.detail, directive[:200])
                    else:
                        log.warning("Illustration failed (%s: %s) for prompt %r", failure.status, failure.detail, directive[:200])
                    return failure
                self.usage.charge(cost, generated=True)
                return data
        finally:
            self.usage.release()

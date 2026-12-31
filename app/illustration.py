import hashlib
import itertools
import math
import threading
import time
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from types import SimpleNamespace

import httpx2
from fastapi import HTTPException
from openai import OpenAI, OpenAIError

import images
from app import characters, image_beatapi, providers, runtime, story
from app.beatapi import BEATAPI_URL
from app.image_pricing import (  # noqa: F401
    CARD_SIZES,
    MODELARK_CARD_SIZES,
    MODELARK_HD_SIZES,
    MODELARK_LEGACY_UPGRADE,
    MODELARK_MODEL,
    MODELARK_SIZES,
    MODELARK_STANDARD_SIZES,
    MODELARK_TIER1_MAX_PIXELS,
    MODELARK_URL,
    PROMPT_LIMIT,
    REFERENCE_PROVIDERS,
    VENICE_SIZES,
    _get_models,
    beatapi_failure,
    image_failure,
    modelark_key,
)
from app.image_prompt import DIGITS, EDIT
from app.image_prompt import ROOM_KEPT_FOR_DIRECTIVE as ROOM_KEPT_FOR_DIRECTIVE
from app.image_prompt import compose_prompt as compose_prompt
from app.image_usage import BUDGET_REACHED as BUDGET_REACHED
from app.image_usage import SessionUsage, session
from app.image_usage import forget as forget
from app.logs import log
from models import MAX_EDIT_SOURCES, Brainstorm, Character, FailedImage, ImageData, ImageRef, Profile, ProposedImage, SizeOffer, UserView, VisualBrief

_catalogs: dict[tuple[str, str, bytes], tuple[float, dict]] = {}
_cache_lock = threading.Lock()

EDIT_UNSUPPORTED = "Only Seedream through ModelArk or BeatAPI can change an existing picture. Choose one under Illustrations in Providers."


def supports_edits(profile: Profile) -> bool:
    return profile.image_provider in REFERENCE_PROVIDERS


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
    if profile.image_provider == "beatapi":
        profile.image_model = profile.image_model or image_beatapi.DEFAULT_MODEL
        profile.base_url, profile.model = BEATAPI_URL, profile.image_model
    else:
        profile.base_url, profile.model = MODELARK_URL, MODELARK_MODEL
        profile.image_provider, profile.image_model = "modelark", MODELARK_MODEL
        profile.image_key_profile = ""
    profile.needs_key, profile.vision, profile.context_window = True, False, None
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


def sent_size(profile: Profile) -> str | None:
    """The size to record with a picture; None for a provider that is never sent one."""
    return profile.image_size if profile.image_provider in REFERENCE_PROVIDERS or providers.is_venice(profile) else None


def chat_client(profile: Profile, user: UserView) -> tuple[OpenAI | None, str | None]:
    """The client and key for the profile's chat model. An images-only BeatAPI profile has neither a chat model nor, when
    it borrows a key, one of its own."""
    if profile.image_only and profile.image_provider == "beatapi":
        return None, None
    return providers.get_client(profile, user), providers.profile_key(profile, user)


def catalog(profile: Profile, key: str | None) -> dict | None:
    if profile.image_provider == "beatapi":  # its key must never reach the chat provider's URL
        return None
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
    if profile.image_provider == "beatapi":
        return image_beatapi.price(profile.image_model, profile.image_size, int(edit))
    if profile.image_provider == "modelark":
        if profile.image_model != MODELARK_MODEL or profile.image_size not in MODELARK_SIZES:
            return None
        w, h = (int(part) for part in profile.image_size.split("x"))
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
    if profile.image_provider in REFERENCE_PROVIDERS:
        return PROMPT_LIMIT
    try:
        limit = int((catalog(profile, key) or {})[profile.image_model]["constraints"]["promptCharacterLimit"])
    except (HTTPException, KeyError, TypeError, ValueError, OverflowError):
        return PROMPT_LIMIT
    return min(limit, PROMPT_LIMIT) if limit > 0 else PROMPT_LIMIT


def size_offers(profile: Profile, key: str | None, edit: bool | int) -> list[SizeOffer]:
    """The shapes to choose from with their prices; none for a provider that is never sent a size."""
    if profile.image_provider not in REFERENCE_PROVIDERS and not providers.is_venice(profile):
        return []
    own = profile.image_size
    base = {"modelark": MODELARK_CARD_SIZES, "beatapi": image_beatapi.sizes(profile.image_model)}.get(profile.image_provider, CARD_SIZES)
    sizes = [own if size == "1024x1024" and own in ("256x256", "512x512") else size for size in base]
    if own == "auto":
        sizes.insert(0, own)
    return [SizeOffer(size=size, price=price(profile.model_copy(update={"image_size": size}), key, edit)) for size in sizes]


def proposal(
    profile: Profile,
    key: str | None,
    prompt: str,
    suggested: bool = False,
    edit_of: str | None = None,
    edit_sources: list[str] | tuple[str, ...] = (),
    chars: list[Character] = (),
) -> ProposedImage:
    limit = prompt_limit(profile, key)
    size = MODELARK_LEGACY_UPGRADE.get(profile.image_size, profile.image_size) if profile.image_provider == "modelark" else profile.image_size
    priced = profile.model_copy(update={"image_size": size}) if size != profile.image_size else profile
    sources = source_ids(edit_of, edit_sources)
    primary = sources[0] if sources else None
    char_list = list(chars)
    char_refs = characters.reference_image_count(char_list, priced, existing_sources=len(sources))
    total_refs = len(sources) + char_refs
    return ProposedImage(
        id=uuid.uuid4().hex,
        profile_id=profile.id,
        image_provider=profile.image_provider,
        prompt=prompt[:limit],
        max_chars=limit,
        model=profile.image_model,
        size=size,
        price=price(priced, key, total_refs),
        reference_fee=image_beatapi.reference_fee(profile.image_model) if profile.image_provider == "beatapi" else None,
        suggested=suggested,
        edit_of=primary,
        edit_sources=sources,
        character_ids=[c.id for c in char_list],
        character_names=[c.name for c in char_list],
        character_ref_count=char_refs,
        sizes=size_offers(priced, key, total_refs),
    )


@dataclass
class Illustrator:
    client: OpenAI | None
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
    pinned_characters: list[Character] = field(default_factory=list)
    picked_characters: list[Character] = field(default_factory=list)
    start_brainstorm: Callable[..., Brainstorm] | None = None

    @classmethod
    def for_chat(cls, client: OpenAI | None, profile: Profile, key: str | None, user: UserView, brief: VisualBrief, chat_id: str, session_id: str):
        if profile.image_provider == "modelark":
            key = modelark_key(profile, user)
            if not key:
                raise HTTPException(409, "Add your ModelArk API key under Illustrations in Providers.")
            client = providers.client_for(MODELARK_URL, key)
        elif profile.image_provider == "beatapi":
            client, key = None, image_beatapi.api_key(profile, user)
            if not key:
                raise HTTPException(409, "Add your BeatAPI API key under Illustrations in Providers.")
        return cls(client, profile, key, user.id, brief, session(chat_id, session_id), chat_id=chat_id)

    def edit_request(self, text: str) -> tuple[list[int], str, list[str | None]] | None:
        match = EDIT.fullmatch(text)
        if not match:
            return None
        numbers = list(dict.fromkeys(int(n) for n in DIGITS.findall(match[1] or match[2])))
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

    def select_characters(self, directive: str, is_edit: bool = False) -> list[Character]:
        return characters.select_for_directive(
            directive,
            self.pinned_characters,
            self.picked_characters,
            image_only=self.profile.image_only,
            is_edit=is_edit,
        )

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
        ids = source_ids(edit_of, edit_sources)
        selected = self.select_characters(directive, is_edit=bool(ids))
        return proposal(self.profile, self.key, directive, edit_of=edit_of, edit_sources=ids, chars=selected)

    def generate(
        self,
        directive: str,
        edit_of: str | None = None,
        suggested: bool = False,
        edit_sources: list[str] | tuple[str, ...] = (),
        active_characters: list[Character] | None = None,
    ) -> ImageData | FailedImage | None:
        limit = prompt_limit(self.profile, self.key)
        ids = source_ids(edit_of, edit_sources)
        selected = self.select_characters(directive, is_edit=bool(ids)) if active_characters is None else list(active_characters)
        sources: list[str] = []
        for sid in ids:
            source = self.pending_sources.get(sid)
            if source is None:
                ref = runtime.db.find_image(self.chat_id, sid, owner=self.owner)
                source = images.data_url(runtime.settings, self.chat_id, ref) if ref else None
            if source is None:
                return self.missing(directive, "The picture to change is no longer stored. Ask for a new one instead.")
            sources.append(source)
        char_lines: list[str] = []
        if selected and not suggested:
            if supports_edits(self.profile):
                char_urls, bindings = characters.collect_reference_images(
                    selected,
                    start_index=len(sources) + 1,
                    max_refs=MAX_EDIT_SOURCES - len(sources),
                )
                sources.extend(char_urls)
                char_lines = characters.character_lines(bindings)
            else:
                char_lines = [f"{c.name}: {c.appearance.strip()}" for c in selected if c.appearance.strip()]
        if suggested:
            prompt = directive[:limit]
        elif ids:
            # Editing an existing picture keeps its style; prepend character bindings if characters were added too.
            prompt = "\n".join([*char_lines, directive])[:limit] if char_lines else directive[:limit]
        else:
            # New scene: lead with identity-lock reference lines so Seedream locks onto the face first,
            # while still applying chat style and cast.
            selected_names = {c.name.lower() for c in selected}
            dedup_brief = VisualBrief(
                style=self.brief.style,
                cast={k: v for k, v in self.brief.cast.items() if k.lower() not in selected_names},
            )
            if supports_edits(self.profile) and char_lines:
                prompt = compose_prompt(directive, dedup_brief, limit, prefix_lines=char_lines)
            else:
                prompt = compose_prompt(directive, dedup_brief, limit, extra_lines=char_lines)
        cost = price(self.profile, self.key, len(sources))
        if not self.usage.wait_for_slot(self.profile.image_budget):
            return None
        try:
            for attempt in range(2):
                # Stop cancels the asyncio task but cannot interrupt a worker already in an SDK call or backoff.
                if self.cancelled.is_set():
                    return None
                try:
                    if self.profile.image_provider == "beatapi":
                        data = image_beatapi.generate(self.key or "", self.profile, prompt, sources, self.cancelled)
                        if data is None:
                            return None
                    else:
                        data = providers.generate_image(self.client, self.profile, prompt, self.owner, sources or None)
                except (image_beatapi.BeatImageError, OpenAIError, ValueError, TypeError, IndexError, AttributeError) as error:
                    beat = isinstance(error, image_beatapi.BeatImageError)
                    failure = beatapi_failure(error, self.profile, directive) if beat else image_failure(error, self.profile, self.key, directive)
                    # A BeatAPI task that ran out of time is most likely still billed, so it counts as spent.
                    if failure.credits_refunded is False or (beat and failure.status == 504):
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

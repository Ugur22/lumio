"""BeatAPI Seedream 5.5 pictures: models, sizes, prices and generation. Uploads and tasks are in `beatapi.py`."""

import base64
import threading
import time
from dataclasses import dataclass

import httpx2
from fastapi import HTTPException

import profile_store
import secret_store
from app import beatapi, downloads, providers, runtime
from app.logs import log
from models import ImageData, Profile, UserView

TASKS_PATH = "/v1/images/tasks"
POLL_INTERVAL = 2.0
# 9 in 10 tasks finish within 3 minutes, and a started task is billed even if nobody waits for it.
POLL_TIMEOUT = 900.0
# A 3K picture is up to 28 MB before compression.
MAX_GENERATED_BYTES = 40 * 1024 * 1024
RATIOS = ("21:9", "16:9", "3:2", "4:3", "1:1", "3:4", "2:3", "9:16", "auto")


@dataclass(frozen=True)
class Seedream:
    label: str
    prices: dict[str, float]  # USD per picture by resolution; its keys are the resolutions the model accepts
    reference_fee: float  # USD per reference picture


# The one place with BeatAPI picture prices (list prices, checked 2026-12-31); the app gets them with every price card.
MODELS: dict[str, Seedream] = {
    "seedream-5.5": Seedream("Seedream 5.5", {"1K": 0.0149, "1.5K": 0.0149, "2K": 0.0264}, 0.0057),
    "seedream-5.5-beta": Seedream("Seedream 5.5 Beta", {"1K": 0.017, "1.5K": 0.025, "2K": 0.025, "3K": 0.06}, 0.0),
}
DEFAULT_MODEL = "seedream-5.5"
DEFAULT_SIZE = "1.5K 1:1"


class BeatImageError(Exception):
    def __init__(self, detail: str, status: int | None = None, billed: bool = False) -> None:
        super().__init__(detail)
        self.detail = detail
        self.status = status
        # The picture was made and paid for, but could not be fetched.
        self.billed = billed


def sizes(model: str | None) -> list[str]:
    """BeatAPI takes a resolution and a ratio instead of pixels, so a size here is both: "2K 16:9"."""
    spec = MODELS.get(model or "")
    return [f"{resolution} {ratio}" for resolution in spec.prices for ratio in RATIOS] if spec else []


def reference_fee(model: str | None) -> float | None:
    spec = MODELS.get(model or "")
    return spec.reference_fee if spec else None


def price(model: str | None, size: str, references: int = 0) -> float | None:
    if size not in sizes(model):
        return None
    spec = MODELS[model or ""]
    return round(spec.prices[size.split()[0]] + spec.reference_fee * references, 4)


def lends_key(profile: Profile) -> bool:
    if profile.video_only:
        return profile.video_provider == "beatapi" and not profile.video_key_profile
    return profile.image_only and profile.image_provider == "beatapi" and not profile.image_key_profile


def api_key(profile: Profile, user: UserView, mine: list[Profile] | None = None) -> str | None:
    if profile.image_key_profile:
        if mine is None:
            mine = profile_store.load_store(runtime.settings, user).profiles
        shared = next((p for p in mine if p.id == profile.image_key_profile and p.id != profile.id and lends_key(p)), None)
        return providers.profile_key(shared, user) if shared else None
    if profile.image_only:
        return providers.profile_key(profile, user)
    return secret_store.get_key(profile_store.beatapi_account(user, profile.id))


def validate(profile: Profile) -> None:
    """Checks the model and size, replacing a size from another provider."""
    if profile.image_model not in MODELS:
        raise HTTPException(422, [{"loc": ["body", "image_model"], "msg": "Image model must be Seedream 5.5 or Seedream 5.5 Beta for BeatAPI."}])
    if " " not in profile.image_size:  # pixels, left over from another provider or the default
        profile.image_size = DEFAULT_SIZE
    if profile.image_size not in sizes(profile.image_model):
        spec = MODELS[profile.image_model]
        raise HTTPException(422, f"{spec.label} on BeatAPI supports {', '.join(spec.prices)}, each in {', '.join(RATIOS)}.")


def _download(url: str, key: str) -> ImageData:
    """Retries a download that failed in passing; the last error keeps the link, because the picture is already billed."""
    for attempt in range(3):
        try:
            raw = downloads.fetch(url, MAX_GENERATED_BYTES, BeatImageError, "image")
            media_type = providers.sniff_media_type(raw[:12])
            if media_type is None:
                raise BeatImageError("BeatAPI returned an unsupported image format.", status=502)
            return ImageData.model_construct(media_type=media_type, data=base64.b64encode(raw).decode())
        except (httpx2.HTTPError, HTTPException, BeatImageError) as e:
            detail = e.detail if isinstance(e, BeatImageError) else "The connection to BeatAPI's file server failed."
            log.warning("BeatAPI image download failed (attempt %s): %s", attempt + 1, type(e).__name__)
        if attempt < 2:
            time.sleep(POLL_INTERVAL)
    raise BeatImageError(
        f"{detail} The picture is finished and billed; download it within 72 hours: {providers.redact(url, key)}", status=502, billed=True)


def generate(key: str, profile: Profile, prompt: str, sources: list[str], cancelled: threading.Event | None = None) -> ImageData | None:
    """Uploads the references, creates one task and waits for it; None when cancelled."""
    model = profile.image_model or ""
    if profile.image_size not in sizes(model):
        raise BeatImageError("This size is not available for the BeatAPI image model. Check it in Providers.", status=409)
    label = MODELS[model].label
    resolution, ratio = profile.image_size.split()
    try:
        hosted: list[str] = []
        for source in sources:
            url = beatapi.upload_data_url(
                key, source, error_cls=BeatImageError, cancelled=cancelled, unreadable="A reference picture could not be read.")
            if url is None:
                return None
            hosted.append(url)
        if cancelled and cancelled.is_set():
            return None
        body = {"model": model, "prompt": prompt, "resolution": resolution, "aspect_ratio": ratio} | ({"images": hosted} if hosted else {})
        task_id = beatapi.created_task_id(beatapi.post_task(key, TASKS_PATH, body, "image"), key, label, BeatImageError, "image")
        output_url = beatapi.poll_task(
            key, task_id, label, BeatImageError, kind="image", cancelled=cancelled, poll_interval=POLL_INTERVAL, poll_timeout=POLL_TIMEOUT)
        return _download(output_url, key) if output_url else None
    except HTTPException as e:
        raise BeatImageError(str(e.detail), status=e.status_code) from None
    except BeatImageError:
        raise
    except (httpx2.HTTPError, ValueError, TypeError, KeyError, OSError) as e:
        detail = providers.redact(" ".join(str(e).split()), key)[:200] or "Could not reach BeatAPI."
        raise BeatImageError(detail, status=502) from None

"""Video models per provider: names, supported parameters, price estimates and validation."""

from fastapi import HTTPException

from models import (
    HAPPYWAN_MODEL,
    HAPPYWAN_PRIME_MODEL,
    SEEDANCE_25_FLASH_MODEL,
    SEEDANCE_25_MODEL,
    SEEDANCE_FLASH_MODEL,
    SEEDANCE_PRO_MODEL,
    WAN3_MODEL,
    WAN3_PRIME_MODEL,
    VideoModel,
    VideoProvider,
    VideoRatio,
    VideoResolution,
)

SEEDANCE_MODELS: tuple[VideoModel, ...] = (SEEDANCE_FLASH_MODEL, SEEDANCE_PRO_MODEL, SEEDANCE_25_FLASH_MODEL, SEEDANCE_25_MODEL)
ALIBABA_MODELS: tuple[VideoModel, ...] = (HAPPYWAN_MODEL, HAPPYWAN_PRIME_MODEL, WAN3_MODEL, WAN3_PRIME_MODEL)
BEATAPI_MODELS: tuple[VideoModel, ...] = (*ALIBABA_MODELS, *SEEDANCE_MODELS)
ALL_VIDEO_MODELS: tuple[VideoModel, ...] = (*SEEDANCE_MODELS, *ALIBABA_MODELS)
MODELS_FOR_PROVIDER: dict[str, tuple[VideoModel, ...]] = {
    "modelark": SEEDANCE_MODELS,
    "alibaba": ALIBABA_MODELS,
    "beatapi": BEATAPI_MODELS,
}
DEFAULT_MODEL_FOR: dict[str, VideoModel] = {
    "modelark": SEEDANCE_FLASH_MODEL,
    "alibaba": HAPPYWAN_MODEL,
    "beatapi": HAPPYWAN_MODEL,
}
RESOLUTIONS_FOR: dict[str, tuple[VideoResolution, ...]] = {
    SEEDANCE_FLASH_MODEL: ("480p", "720p", "1080p"),
    SEEDANCE_PRO_MODEL: ("720p", "1080p"),
    SEEDANCE_25_FLASH_MODEL: ("480p", "720p"),
    SEEDANCE_25_MODEL: ("480p", "720p", "1080p"),
    HAPPYWAN_MODEL: ("480p", "720p", "1080p"),
    HAPPYWAN_PRIME_MODEL: ("480p", "720p", "1080p"),
    WAN3_MODEL: ("480p", "720p", "1080p"),
    WAN3_PRIME_MODEL: ("480p", "720p", "1080p"),
}
DURATION_BOUNDS_FOR: dict[str, tuple[int, int]] = {
    SEEDANCE_FLASH_MODEL: (4, 30),
    SEEDANCE_PRO_MODEL: (4, 30),
    SEEDANCE_25_FLASH_MODEL: (4, 30),
    SEEDANCE_25_MODEL: (4, 30),
    HAPPYWAN_MODEL: (2, 45),
    HAPPYWAN_PRIME_MODEL: (2, 45),
    WAN3_MODEL: (2, 30),
    WAN3_PRIME_MODEL: (2, 30),
}
VIDEO_RATIOS: tuple[VideoRatio, ...] = ("16:9", "9:16", "1:1", "4:3", "3:4", "21:9")
MIN_DURATION, MAX_DURATION = 4, 30
BEATAPI_DURATION_BOUNDS_FOR: dict[str, tuple[int, int]] = DURATION_BOUNDS_FOR | {
    HAPPYWAN_MODEL: (4, 45),
    HAPPYWAN_PRIME_MODEL: (4, 45),
    WAN3_PRIME_MODEL: (4, 30),
}
# BeatAPI's Wan 3.0 has its own, smaller set of inputs than Alibaba's: no 21:9, no sound switch, and pictures or clips but not both.
BEATAPI_WAN_MODELS: tuple[VideoModel, ...] = (WAN3_MODEL, WAN3_PRIME_MODEL)

# Conservative USD/second estimates for online video inference.
_RATES_PER_SEC: dict[tuple[str, str], float] = {
    (SEEDANCE_FLASH_MODEL, "480p"): 0.04,
    (SEEDANCE_FLASH_MODEL, "720p"): 0.09,
    (SEEDANCE_FLASH_MODEL, "1080p"): 0.20,
    (SEEDANCE_PRO_MODEL, "720p"): 0.244,
    (SEEDANCE_PRO_MODEL, "1080p"): 0.602,
    (SEEDANCE_25_FLASH_MODEL, "480p"): 0.068,
    (SEEDANCE_25_FLASH_MODEL, "720p"): 0.152,
    (SEEDANCE_25_MODEL, "480p"): 0.103,
    (SEEDANCE_25_MODEL, "720p"): 0.231,
    (SEEDANCE_25_MODEL, "1080p"): 0.569,
    (HAPPYWAN_MODEL, "480p"): 0.05,
    (HAPPYWAN_MODEL, "720p"): 0.10,
    (HAPPYWAN_MODEL, "1080p"): 0.20,
    (HAPPYWAN_PRIME_MODEL, "480p"): 0.07,
    (HAPPYWAN_PRIME_MODEL, "720p"): 0.14,
    (HAPPYWAN_PRIME_MODEL, "1080p"): 0.28,
    (WAN3_MODEL, "480p"): 0.05,
    (WAN3_MODEL, "720p"): 0.10,
    (WAN3_MODEL, "1080p"): 0.20,
    (WAN3_PRIME_MODEL, "480p"): 0.068,
    (WAN3_PRIME_MODEL, "720p"): 0.14,
    (WAN3_PRIME_MODEL, "1080p"): 0.28,
}

# BeatAPI's list rates per output second, at 16:9 and rounded up. Seedance is billed by frame size, so its other shapes
# differ by a few percent.
_BEATAPI_RATES_PER_SEC: dict[tuple[str, str], float] = {
    (HAPPYWAN_MODEL, "480p"): 0.0353,
    (HAPPYWAN_MODEL, "720p"): 0.0706,
    (HAPPYWAN_MODEL, "1080p"): 0.1412,
    (HAPPYWAN_PRIME_MODEL, "480p"): 0.0529,
    (HAPPYWAN_PRIME_MODEL, "720p"): 0.1059,
    (HAPPYWAN_PRIME_MODEL, "1080p"): 0.2118,
    (WAN3_MODEL, "480p"): 0.0365,
    (WAN3_MODEL, "720p"): 0.073,
    (WAN3_MODEL, "1080p"): 0.146,
    (WAN3_PRIME_MODEL, "480p"): 0.0544,
    (WAN3_PRIME_MODEL, "720p"): 0.112,
    (WAN3_PRIME_MODEL, "1080p"): 0.224,
    (SEEDANCE_FLASH_MODEL, "480p"): 0.0394,
    (SEEDANCE_FLASH_MODEL, "720p"): 0.0817,
    (SEEDANCE_FLASH_MODEL, "1080p"): 0.1642,
    (SEEDANCE_PRO_MODEL, "720p"): 0.1963,
    (SEEDANCE_PRO_MODEL, "1080p"): 0.4847,
    (SEEDANCE_25_FLASH_MODEL, "480p"): 0.0598,
    (SEEDANCE_25_FLASH_MODEL, "720p"): 0.1285,
    (SEEDANCE_25_MODEL, "480p"): 0.0969,
    (SEEDANCE_25_MODEL, "720p"): 0.1955,
    (SEEDANCE_25_MODEL, "1080p"): 0.4837,
}
# With reference footage, Seedance moves the whole request, output and footage alike, to a lower rate.
_BEATAPI_SEEDANCE_CLIP_RATES: dict[tuple[str, str], float] = {
    (SEEDANCE_FLASH_MODEL, "480p"): 0.0242,
    (SEEDANCE_FLASH_MODEL, "720p"): 0.0486,
    (SEEDANCE_FLASH_MODEL, "1080p"): 0.0975,
    (SEEDANCE_PRO_MODEL, "720p"): 0.1179,
    (SEEDANCE_PRO_MODEL, "1080p"): 0.2885,
    (SEEDANCE_25_FLASH_MODEL, "480p"): 0.0363,
    (SEEDANCE_25_FLASH_MODEL, "720p"): 0.078,
    (SEEDANCE_25_MODEL, "480p"): 0.058,
    (SEEDANCE_25_MODEL, "720p"): 0.117,
    (SEEDANCE_25_MODEL, "1080p"): 0.2882,
}
_BEATAPI_CLIP_OUTPUT_RATES = _BEATAPI_RATES_PER_SEC | _BEATAPI_SEEDANCE_CLIP_RATES
# Reference footage is billed on top, for its full length, at the output rate; only HappyWan Prime has a lower one.
_BEATAPI_REFERENCE_RATES_PER_SEC: dict[tuple[str, str], float] = _BEATAPI_CLIP_OUTPUT_RATES | {
    (HAPPYWAN_PRIME_MODEL, "480p"): 0.0357,
    (HAPPYWAN_PRIME_MODEL, "720p"): 0.0715,
    (HAPPYWAN_PRIME_MODEL, "1080p"): 0.1429,
}
# BeatAPI's price list bills Wan 3.0 Prime footage per second, but its docs say "1.5 times the output price". Until a real
# charge settles it, footage costs at least this share of the output, so the shown price is the higher of the two.
_BEATAPI_REFERENCE_MIN_SHARE: dict[str, float] = {WAN3_PRIME_MODEL: 0.5}


def model_name(model: str) -> str:
    return {
        SEEDANCE_FLASH_MODEL: "Seedance 2.6 Flash",
        SEEDANCE_PRO_MODEL: "Seedance 2.6",
        SEEDANCE_25_FLASH_MODEL: "Seedance 2.5 Flash",
        SEEDANCE_25_MODEL: "Seedance 2.5",
        HAPPYWAN_MODEL: "HappyWan",
        HAPPYWAN_PRIME_MODEL: "HappyWan Prime",
        WAN3_MODEL: "Wan 3.0",
        WAN3_PRIME_MODEL: "Wan 3.0 Prime",
    }.get(model, model)


def provider_name(provider: VideoProvider) -> str:
    return {"alibaba": "Alibaba Cloud", "beatapi": "BeatAPI"}.get(provider, "ModelArk")


def duration_bounds(model: str, provider: VideoProvider | None = None) -> tuple[int, int]:
    if provider == "beatapi":
        return BEATAPI_DURATION_BOUNDS_FOR.get(model, (MIN_DURATION, MAX_DURATION))
    return DURATION_BOUNDS_FOR.get(model, (MIN_DURATION, MAX_DURATION))


def video_ratios(model: str, provider: VideoProvider | None = None) -> tuple[VideoRatio, ...]:
    if provider == "beatapi" and model in BEATAPI_WAN_MODELS:
        return tuple(r for r in VIDEO_RATIOS if r != "21:9")
    return VIDEO_RATIOS


def supported_ratio(model: str, ratio: VideoRatio, provider: VideoProvider | None = None) -> VideoRatio:
    return ratio if ratio in video_ratios(model, provider) else "16:9"


def price(
    model: str, resolution: str, duration: int, provider: VideoProvider | None = None, reference_seconds: int | None = 0,
) -> float | None:
    """None when it is unknown, which includes BeatAPI reference footage of unknown length (`reference_seconds` None)."""
    rates = _BEATAPI_RATES_PER_SEC if provider == "beatapi" else _RATES_PER_SEC
    rate = rates.get((model, resolution))
    lo, hi = duration_bounds(model, provider)
    if rate is None or not (lo <= duration <= hi):
        return None
    if provider != "beatapi":
        return round(rate * duration, 4)
    if reference_seconds is None:
        return None
    if not reference_seconds:
        return round(rate * duration, 4)
    output = _BEATAPI_CLIP_OUTPUT_RATES[(model, resolution)] * duration
    footage = _BEATAPI_REFERENCE_RATES_PER_SEC[(model, resolution)] * reference_seconds
    return round(output + max(footage, output * _BEATAPI_REFERENCE_MIN_SHARE.get(model, 0)), 4)


def validate_params(model: str, resolution: str, ratio: str, duration: int, *, provider: VideoProvider | None = None) -> None:
    valid_models = MODELS_FOR_PROVIDER[provider] if provider in MODELS_FOR_PROVIDER else ALL_VIDEO_MODELS
    if model not in valid_models:
        if provider == "alibaba":
            raise HTTPException(422, "Choose a supported HappyWan or Wan 3.0 model.")
        if provider == "beatapi":
            raise HTTPException(422, "Choose a supported BeatAPI video model.")
        if provider == "modelark":
            raise HTTPException(422, "Choose a supported Seedance 2.6 or 2.5 model.")
        raise HTTPException(422, "Choose a supported video model.")
    allowed = RESOLUTIONS_FOR[model]
    if resolution not in allowed:
        raise HTTPException(422, f"{model_name(model)} supports {', '.join(allowed)}.")
    if ratio not in VIDEO_RATIOS:
        raise HTTPException(422, "Choose a supported video aspect ratio.")
    if ratio not in video_ratios(model, provider):
        raise HTTPException(422, f"{model_name(model)} does not support {ratio} on {provider_name(provider or 'none')}.")
    lo, hi = duration_bounds(model, provider)
    if not (lo <= duration <= hi):
        raise HTTPException(422, f"{model_name(model)} duration must be between {lo} and {hi} seconds.")

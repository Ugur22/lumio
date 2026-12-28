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
BEATAPI_MODELS: tuple[VideoModel, ...] = (HAPPYWAN_MODEL, HAPPYWAN_PRIME_MODEL)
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
BEATAPI_DURATION_BOUNDS = (4, 45)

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

# BeatAPI's list rates for output seconds.
_BEATAPI_RATES_PER_SEC: dict[tuple[str, str], float] = {
    (HAPPYWAN_MODEL, "480p"): 0.0353,
    (HAPPYWAN_MODEL, "720p"): 0.0706,
    (HAPPYWAN_MODEL, "1080p"): 0.1412,
    (HAPPYWAN_PRIME_MODEL, "480p"): 0.0529,
    (HAPPYWAN_PRIME_MODEL, "720p"): 0.1059,
    (HAPPYWAN_PRIME_MODEL, "1080p"): 0.2118,
}
# Reference footage is billed on top, for its full length. HappyWan charges its output rate, Prime a lower one.
_BEATAPI_REFERENCE_RATES_PER_SEC: dict[tuple[str, str], float] = _BEATAPI_RATES_PER_SEC | {
    (HAPPYWAN_PRIME_MODEL, "480p"): 0.0357,
    (HAPPYWAN_PRIME_MODEL, "720p"): 0.0715,
    (HAPPYWAN_PRIME_MODEL, "1080p"): 0.1429,
}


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
        return BEATAPI_DURATION_BOUNDS
    return DURATION_BOUNDS_FOR.get(model, (MIN_DURATION, MAX_DURATION))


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
    return round(rate * duration + _BEATAPI_REFERENCE_RATES_PER_SEC[(model, resolution)] * reference_seconds, 4)


def validate_params(model: str, resolution: str, ratio: str, duration: int, *, provider: VideoProvider | None = None) -> None:
    valid_models = MODELS_FOR_PROVIDER[provider] if provider in MODELS_FOR_PROVIDER else ALL_VIDEO_MODELS
    if model not in valid_models:
        if provider == "alibaba":
            raise HTTPException(422, "Choose a supported HappyWan or Wan 3.0 model.")
        if provider == "beatapi":
            raise HTTPException(422, "Choose a supported BeatAPI HappyWan model.")
        if provider == "modelark":
            raise HTTPException(422, "Choose a supported Seedance 2.6 or 2.5 model.")
        raise HTTPException(422, "Choose a supported video model.")
    allowed = RESOLUTIONS_FOR[model]
    if resolution not in allowed:
        raise HTTPException(422, f"{model_name(model)} supports {', '.join(allowed)}.")
    if ratio not in VIDEO_RATIOS:
        raise HTTPException(422, "Choose a supported video aspect ratio.")
    lo, hi = duration_bounds(model, provider)
    if not (lo <= duration <= hi):
        raise HTTPException(422, f"{model_name(model)} duration must be between {lo} and {hi} seconds.")

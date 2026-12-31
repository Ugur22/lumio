"""The video part of saving and showing a chat profile: which provider keys it has, and its video settings."""

from fastapi import HTTPException

import profile_store
import secret_store
from app import illustration, image_beatapi, video, video_alibaba
from models import Profile, UserView


def configured_flags(profile: Profile, user: UserView, mine: list[Profile]) -> dict[str, bool]:
    """The `*_configured` fields of a chat or image profile."""

    def attached(provider: str) -> bool:
        return profile.video_provider == provider and bool(video.video_key(profile, user, mine))

    beat_images = profile.image_provider == "beatapi" and image_beatapi.api_key(profile, user, mine)
    ark = illustration.modelark_key(profile, user, mine) or attached("modelark")
    return {
        "modelark_configured": bool(ark),
        "alibaba_configured": bool(secret_store.get_key(profile_store.alibaba_account(user, profile.id)) or attached("alibaba")),
        "beatapi_configured": bool(beat_images or secret_store.get_key(profile_store.beatapi_account(user, profile.id)) or attached("beatapi")),
    }


def apply_settings(profile: Profile, user: UserView, mine: list[Profile], new_keys: dict[str, str | None]) -> str | None:
    """Normalises and validates a chat profile's video settings in place; returns a warning to show, if any."""
    vp = profile.video_provider
    if vp not in video.MODELS_FOR_PROVIDER:
        profile.video_key_profile = ""
        profile.video_workspace = ""
        return None
    if profile.video_model not in video.MODELS_FOR_PROVIDER[vp]:
        profile.video_model = video.DEFAULT_MODEL_FOR[vp]
    if profile.video_resolution not in video.RESOLUTIONS_FOR[profile.video_model]:
        profile.video_resolution = "720p"
    profile.video_ratio = video.supported_ratio(profile.video_model, profile.video_ratio, vp)
    lo, hi = video.duration_bounds(profile.video_model, vp)
    profile.video_duration = min(hi, max(lo, profile.video_duration))
    new_key = new_keys.get(vp)
    if new_key:
        profile.video_key_profile = ""
    if vp != "alibaba":
        profile.video_workspace = ""
    elif profile.video_workspace.strip():
        profile.video_workspace = video_alibaba.normalize_workspace(profile.video_workspace)
    elif not video._shared_source(profile, user, mine):
        raise HTTPException(422, "Enter your Alibaba Cloud Frankfurt workspace ID under Videos.")
    video.validate_params(profile.video_model, profile.video_resolution, profile.video_ratio, profile.video_duration, provider=vp)
    key = new_key or video.video_key(profile, user, mine)
    if not key:
        raise HTTPException(422, f"Enter your {video.provider_name(vp)} API key under Videos.")
    return video.verify_modelark_key(key, profile.video_model) if vp == "modelark" else None

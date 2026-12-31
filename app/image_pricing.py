import json
import uuid

import httpx2
from fastapi import HTTPException

import profile_store
import secret_store
from app import image_beatapi, providers, runtime
from models import MAX_PICTURE_CHARS, FailedImage, Profile, UserView

MODELARK_URL = "https://ark.ap-southeast.bytepluses.com/api/v3"
MODELARK_MODEL = "dola-seedream-5-5-261028"
VENICE_SIZES = {"auto", "256x256", "512x512", "1024x1024", "1536x1024", "1024x1536", "1792x1024", "1024x1792"}
CARD_SIZES = ("1792x1024", "1536x1024", "1024x1024", "1024x1536", "1024x1792")
# Seedream 5.5 sizes by BytePlus price tier, widest to tallest: 1.5K (<= 2.60 MP), 2K (<= 4.62 MP) and 3K (<= 8.29 MP).
MODELARK_STANDARD_SIZES = ("2688x896", "2352x1008", "2048x1152", "1872x1248", "1536x1536", "1248x1872", "1152x2048")
MODELARK_HD_SIZES = ("3456x1152", "3136x1344", "2816x1584", "2496x1664", "2048x2048", "1664x2496", "1584x2816")
# ModelArk has no 3K preset. The whole tier has one price, so these are close to its limit of 2880x2880 pixels in total.
MODELARK_3K_SIZES = ("4896x1632", "4368x1872", "3840x2160", "3504x2336", "2880x2880", "2336x3504", "2160x3840")
MODELARK_LEGACY_UPGRADE = {
    "1792x1024": "2048x1152",
    "1536x1024": "1872x1248",
    "1024x1024": "1536x1536",
    "1024x1536": "1248x1872",
    "1024x1792": "1152x2048",
}
MODELARK_CARD_SIZES = (*MODELARK_STANDARD_SIZES, *MODELARK_HD_SIZES, *MODELARK_3K_SIZES)
MODELARK_SIZES = {*MODELARK_LEGACY_UPGRADE, *MODELARK_CARD_SIZES}
MODELARK_TIER1_MAX_PIXELS = 2_601_123  # floor(1536**2 * 1.05**2)
MODELARK_TIER2_MAX_PIXELS = 4_624_220  # floor(2048**2 * 1.05**2)
PROMPT_LIMIT = MAX_PICTURE_CHARS
# Providers that take reference pictures: changes to an existing picture, and characters' portraits.
REFERENCE_PROVIDERS = ("modelark", "beatapi")


def modelark_base_price(size: str) -> float:
    """USD per picture without references (list prices, checked 2026-12-31)."""
    width, height = (int(part) for part in size.split("x"))
    pixels = width * height
    return 0.02 if pixels <= MODELARK_TIER1_MAX_PIXELS else 0.035 if pixels <= MODELARK_TIER2_MAX_PIXELS else 0.079


def modelark_key(profile: Profile, user: UserView, mine: list[Profile] | None = None) -> str | None:
    if profile.image_only:
        if profile.image_provider != "modelark":
            return None
        return providers.profile_key(profile, user)
    if profile.image_provider == "modelark" and profile.image_key_profile:
        if mine is None:
            mine = profile_store.load_store(runtime.settings, user).profiles
        shared = next((p for p in mine if p.id == profile.image_key_profile and p.image_only and p.image_provider == "modelark"), None)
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


def beatapi_failure(error: image_beatapi.BeatImageError, profile: Profile, prompt: str) -> FailedImage:
    # BeatAPI answers 400 to a request it will never accept, which every other provider here answers with 422.
    status = 422 if error.status == 400 else error.status
    return FailedImage(id=uuid.uuid4().hex, profile_id=profile.id, image_provider=profile.image_provider, prompt=prompt, status=status,
                       detail=error.detail, credits_refunded=False if error.billed else None)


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

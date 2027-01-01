"""What a new After card starts with: the shape of its Before, and a request to leave the rest of the picture alone."""

import math

from app import illustration
from models import ImageRef, Profile

KEEP_THE_REST = "Keep everything else the same, including the framing."
SAME_RATIO = 0.05  # 1792x1024 is sold as 16:9 but is not exactly that


def change_prompt(change: str, limit: int = illustration.PROMPT_LIMIT) -> str:
    """The image model redraws the whole picture, so what should stay has to be said too."""
    if "keep everything else" in change.lower():
        return change
    change = change[: limit - len(KEEP_THE_REST) - 2].rstrip()
    return f"{change}{'' if change.endswith(('.', '!', '?')) else '.'} {KEEP_THE_REST}"


def _ratio(size: str) -> float | None:
    try:
        width, height = (float(n) for n in size.split()[-1].replace(":", "x").split("x"))
        return math.log(width / height)
    except (ValueError, IndexError, ZeroDivisionError):
        return None


def with_shape_of(profile: Profile, key: str | None, before: ImageRef) -> Profile:
    """The profile set to the Before's size, or to the same shape at the profile's own resolution when the Before came from
    another model. Unchanged when the shape is unknown, as for an uploaded picture."""
    offers = illustration.size_offers(profile, key, 0)
    if not before.size or (ratio := _ratio(before.size)) is None:
        return profile
    if any(o.size == before.size for o in offers):
        return profile.model_copy(update={"image_size": before.size})
    own_price = illustration.price(profile, key)
    resolution = profile.image_size.split()[0]
    same = [(o.price != own_price, o.size.split()[0] != resolution, abs(r - ratio), o.size)
            for o in offers if (r := _ratio(o.size)) is not None and abs(r - ratio) <= SAME_RATIO]
    return profile.model_copy(update={"image_size": min(same)[3]}) if same else profile


def with_offered_size(profile: Profile, key: str | None, size: str) -> Profile:
    """Checks a change's card at the size it was offered in, which need not be the profile's own."""
    offered = any(o.size == size for o in illustration.size_offers(profile, key, 0))
    return profile.model_copy(update={"image_size": size}) if offered else profile

import base64
import binascii
from datetime import datetime, timezone
from typing import Literal

from pydantic import Field, field_validator

from api_model import ApiModel

MAX_IMAGES = 6
# The browser downscales first, so this is a ceiling for misbehaving clients, not a target.
MAX_IMAGE_BYTES = 5 * 1024 * 1024
MediaType = Literal["image/png", "image/jpeg", "image/webp", "image/gif"]
IMAGE_EXTENSIONS: dict[str, str] = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
    "image/gif": "gif",
}


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class ImageData(ApiModel):
    """An image as uploaded by the browser: raw base64 without the `data:` prefix."""

    media_type: MediaType
    data: str = Field(min_length=1, max_length=MAX_IMAGE_BYTES * 4 // 3 + 4)

    @field_validator("data")
    @classmethod
    def _base64(cls, v: str) -> str:
        try:
            raw = base64.b64decode(v, validate=True)
        except (binascii.Error, ValueError):
            raise ValueError("Image data is not valid base64")
        if len(raw) > MAX_IMAGE_BYTES:
            raise ValueError(f"Image is larger than {MAX_IMAGE_BYTES // (1024 * 1024)} MB")
        return v

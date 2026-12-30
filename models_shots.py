from datetime import datetime
from typing import Annotated

from pydantic import Field, StringConstraints

from api_model import ApiModel
from models_media import utcnow
from models_visuals import MAX_PICTURE_CHARS

MAX_SHOTS_PER_USER = 200

ShotName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]
ShotText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_PICTURE_CHARS)]


class Shot(ApiModel):
    """A reusable scene description (pose, framing, light, background), independent of who is in the picture."""

    id: str
    name: str
    text: str
    created: datetime = Field(default_factory=utcnow)
    updated: datetime = Field(default_factory=utcnow)


class ShotCreate(ApiModel):
    name: ShotName
    text: ShotText


class ShotUpdate(ApiModel):
    name: ShotName | None = None
    text: ShotText | None = None

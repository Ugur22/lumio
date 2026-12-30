from datetime import datetime
from typing import Annotated

from pydantic import Field, model_validator

from api_model import ApiModel
from models_media import ImageData, MediaType, utcnow
from models_visuals import CastName, ImageIdStr

MAX_CHARACTER_IMAGES = 4
MAX_CHARACTERS_PER_USER = 200
MAX_CHAT_CHARACTERS = 10
MAX_CHARACTER_APPEARANCE = 5000
MAX_CHARACTER_NOTES = 2000

CharacterIdStr = Annotated[str, Field(pattern=r"^[0-9a-f]{32}$")]


class CharacterImage(ApiModel):
    id: CharacterIdStr
    media_type: MediaType
    created: datetime = Field(default_factory=utcnow)


class Character(ApiModel):
    id: CharacterIdStr
    name: str
    appearance: str = ""
    notes: str = ""
    images: list[CharacterImage] = []
    created: datetime = Field(default_factory=utcnow)
    updated: datetime = Field(default_factory=utcnow)


class CharacterCreate(ApiModel):
    name: CastName
    appearance: str = Field(default="", max_length=MAX_CHARACTER_APPEARANCE)
    notes: str = Field(default="", max_length=MAX_CHARACTER_NOTES)
    images: list[ImageData] = Field(default=[], max_length=MAX_CHARACTER_IMAGES)
    from_chat_id: str | None = Field(default=None, pattern=r"^[0-9a-f]{32}$")
    from_image_ids: list[ImageIdStr] = Field(default=[], max_length=MAX_CHARACTER_IMAGES)

    @model_validator(mode="after")
    def _limits(self) -> "CharacterCreate":
        if self.from_image_ids and not self.from_chat_id:
            raise ValueError("from_chat_id is required when copying images from a chat")
        if len(self.images) + len(self.from_image_ids) > MAX_CHARACTER_IMAGES:
            raise ValueError(f"A character can have at most {MAX_CHARACTER_IMAGES} reference images")
        return self


class CharacterUpdate(ApiModel):
    name: CastName | None = None
    appearance: str | None = Field(default=None, max_length=MAX_CHARACTER_APPEARANCE)
    notes: str | None = Field(default=None, max_length=MAX_CHARACTER_NOTES)


class CharacterImageAdd(ApiModel):
    images: list[ImageData] = Field(default=[], max_length=MAX_CHARACTER_IMAGES)
    from_chat_id: str | None = Field(default=None, pattern=r"^[0-9a-f]{32}$")
    from_image_ids: list[ImageIdStr] = Field(default=[], max_length=MAX_CHARACTER_IMAGES)

    @model_validator(mode="after")
    def _not_empty(self) -> "CharacterImageAdd":
        if self.from_image_ids and not self.from_chat_id:
            raise ValueError("from_chat_id is required when copying images from a chat")
        total = len(self.images) + len(self.from_image_ids)
        if total == 0:
            raise ValueError("Provide at least one image to add")
        if total > MAX_CHARACTER_IMAGES:
            raise ValueError(f"At most {MAX_CHARACTER_IMAGES} images can be added at once")
        return self


class ChatCharactersUpdate(ApiModel):
    character_ids: list[CharacterIdStr] = Field(default=[], max_length=MAX_CHAT_CHARACTERS)

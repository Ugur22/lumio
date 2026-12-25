"""Models of illustrations: the visual brief, provider settings, and pictures proposed or failed. Re-exported by models.py."""

from typing import Annotated, Literal

from pydantic import Field, StringConstraints

from api_model import ApiModel

ImageProvider = Literal["profile", "modelark"]


class FailedImage(ApiModel):
    image_provider: ImageProvider = "profile"
    id: str
    profile_id: str
    prompt: str
    status: int | None
    detail: str
    retryable: bool = False
    suggested_prompt: str | None = None
    recommended_model: str | None = None
    credits_refunded: bool | None = None


class ProposedImage(ApiModel):
    """An illustration waiting for the user to accept its price. Nothing has been sent to the image provider yet."""

    id: str
    profile_id: str
    image_provider: ImageProvider
    prompt: str
    model: str
    size: str
    # USD per image; None when the provider publishes no price. An estimate: free quota is not visible to us.
    price: float | None
    # A provider's replacement prompt is sent as is, without the chat's cast and style.
    suggested: bool = False
    # The picture of this chat that is sent along to be changed; None draws a new one.
    edit_of: str | None = None
    # Asked for with "Picture this scene": the chat model did not write it, so its history leaves it out.
    scene: bool = False
    # Shown on the card, such as why the description is the user's own message.
    note: str | None = None


class AcceptImage(ApiModel):
    # The price on the card the user clicked, so a stale tab cannot accept a newer one unseen.
    price: float | None
    # The description as edited on the card; None keeps the proposed one.
    prompt: str | None = Field(default=None, max_length=1500)


class SceneRequest(ApiModel):
    # Position of the assistant message to picture.
    seq: int = Field(ge=0)
    # Use this description instead of asking the writer, to redo a picture.
    prompt: str | None = Field(default=None, max_length=1500)
    # With `prompt`: change this picture instead of drawing a new one. Left out, a redo follows the picture it repeats.
    edit_of: str | None = Field(default=None, pattern=r"^[0-9a-f]{32}$")


CastName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
Appearance = Annotated[str, Field(max_length=5000)]


class CastUpdate(ApiModel):
    appearance: Appearance


class VisualBrief(ApiModel):
    style: str = Field(default="", max_length=5000)
    cast: dict[CastName, Appearance] = Field(default={}, max_length=200)


class Visuals(VisualBrief):
    images_generated: int
    estimated_spend: float | None


ImageSize = Literal["auto", "256x256", "512x512", "1024x1024", "1536x1024", "1024x1536", "1792x1024", "1024x1792"]
ImageModeration = Literal["low", "auto"]
ImageBudget = Annotated[int, Field(ge=0, strict=True)]


class IllustrationSettings(ApiModel):
    image_provider: ImageProvider = "profile"
    # Retain the original model while direct generation is selected.
    profile_image_model: str | None = Field(default=None, max_length=120)
    image_size: ImageSize = "1024x1024"
    image_moderation: ImageModeration = "low"
    image_budget: ImageBudget = 0
    # Show each picture's price and wait for a click, for clients that can (NewMessage.confirm_images).
    image_confirm: bool = True
    # With Illustrate on, make pictures only when the user asks, instead of at scenic moments of the reply.
    image_on_request: bool = False
    # Id of the images-only provider whose ModelArk key is used; "" means the key saved with this provider.
    image_key_profile: str = Field(default="", max_length=32)
    # Who writes the description for "Picture this scene": a provider id and a model, or "" to choose automatically.
    scene_writer: str = Field(default="", max_length=64)
    scene_writer_model: str = Field(default="", max_length=120)

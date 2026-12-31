from typing import Annotated, Literal

from pydantic import Field, StringConstraints

from api_model import ApiModel

ImageProvider = Literal["profile", "modelark", "beatapi"]
ImageSize = Literal[
    "auto", "256x256", "512x512",
    "1024x1024", "1536x1024", "1024x1536", "1792x1024", "1024x1792",
    "2688x896", "2352x1008", "2048x1152", "1872x1248", "1536x1536", "1248x1872", "1152x2048",
    "3456x1152", "3136x1344", "2816x1584", "2496x1664", "2048x2048", "1664x2496", "1584x2816",
    "4896x1632", "4368x1872", "3840x2160", "3504x2336", "2880x2880", "2336x3504", "2160x3840",
    # BeatAPI takes a resolution and a ratio instead of pixels; not every model has every resolution.
    "1K 21:9", "1K 16:9", "1K 3:2", "1K 4:3", "1K 1:1", "1K 3:4", "1K 2:3", "1K 9:16", "1K auto",
    "1.5K 21:9", "1.5K 16:9", "1.5K 3:2", "1.5K 4:3", "1.5K 1:1", "1.5K 3:4", "1.5K 2:3", "1.5K 9:16", "1.5K auto",
    "2K 21:9", "2K 16:9", "2K 3:2", "2K 4:3", "2K 1:1", "2K 3:4", "2K 2:3", "2K 9:16", "2K auto",
    "3K 21:9", "3K 16:9", "3K 3:2", "3K 4:3", "3K 1:1", "3K 3:4", "3K 2:3", "3K 9:16", "3K auto",
]
MAX_PICTURE_CHARS = 5000
MAX_EDIT_SOURCES = 10
ImageIdStr = Annotated[str, Field(pattern=r"^[0-9a-f]{32}$")]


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


class SizeOffer(ApiModel):
    size: str
    price: float | None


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
    # What each reference picture adds to `price`; None on cards of providers whose fee the app knows itself.
    reference_fee: float | None = None
    suggested: bool = False
    edit_of: str | None = None
    edit_sources: list[str] = []
    character_ids: list[str] = []
    character_names: list[str] = []
    character_ref_count: int = 0
    scene: bool = False
    note: str | None = None
    # What the image model takes, so the card never accepts text that would be cut from a paid picture.
    max_chars: int = MAX_PICTURE_CHARS
    # Sizes the user may pick instead of `size`, each at its own price.
    sizes: list[SizeOffer] = []


class BrainstormOption(ApiModel):
    label: str
    hint: str = ""


class BrainstormStep(ApiModel):
    topic: str
    question: str
    multi: bool = False
    options: list[BrainstormOption]
    answers: list[str] = []


class Brainstorm(ApiModel):
    """Questions that settle a picture before it is described. Its place in the reply is marked like a picture's."""

    id: str
    idea: str = ""
    edit_of: str | None = None
    edit_sources: list[str] = []
    steps: list[BrainstormStep] = []
    # The proposal, picture or failure the answers led to; the brainstorm's own id once the user turned the proposal down.
    offer_id: str | None = None
    description_due: bool = False


class BrainstormAnswer(ApiModel):
    seq: int = Field(ge=0)
    id: str
    step: int | None = Field(default=None, ge=0)
    answers: list[Annotated[str, Field(max_length=300)]] = Field(default=[], max_length=10)
    finish: bool = False
    # Return as soon as the questions are over, so the client can show that the description is being written; calling again
    # without step or finish then writes it.
    stepwise: bool = False


class AcceptImage(ApiModel):
    price: float | None
    prompt: str | None = Field(default=None, max_length=MAX_PICTURE_CHARS)
    # One of the offered sizes; `price` is then the price of that size.
    size: ImageSize | None = None
    # Optional override when the user unticks one or more attached characters on the price card.
    character_ids: list[ImageIdStr] | None = None


class SceneRequest(ApiModel):
    seq: int = Field(ge=0)
    prompt: str | None = Field(default=None, max_length=MAX_PICTURE_CHARS)
    edit_of: str | None = Field(default=None, pattern=r"^[0-9a-f]{32}$")
    edit_sources: list[ImageIdStr] = Field(default=[], max_length=MAX_EDIT_SOURCES)
    character_ids: list[ImageIdStr] | None = None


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


ImageModeration = Literal["low", "auto"]
ImageBudget = Annotated[int, Field(ge=0, strict=True)]


class IllustrationSettings(ApiModel):
    image_provider: ImageProvider = "profile"
    profile_image_model: str | None = Field(default=None, max_length=120)
    image_size: ImageSize = "1024x1024"
    image_moderation: ImageModeration = "low"
    image_budget: ImageBudget = 0
    image_confirm: bool = True
    image_on_request: bool = False
    image_key_profile: str = Field(default="", max_length=32)
    scene_writer: str = Field(default="", max_length=64)
    scene_writer_model: str = Field(default="", max_length=120)


class MediaStats(ApiModel):
    """How many pictures and videos the caller's chats hold a record of, including files that have since expired."""

    images: int
    videos: int

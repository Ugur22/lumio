import base64
import binascii
from datetime import datetime, timezone
from typing import Annotated, Literal
from urllib.parse import urlsplit

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, SecretStr, StringConstraints, field_validator, model_validator

from settings import BASE_DIR as BASE_DIR
from settings import Settings as Settings

LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}

MAX_IMAGES = 4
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


class ApiModel(BaseModel):
    # Responses always carry every field, so the generated TypeScript must not mark defaulted ones optional.
    model_config = ConfigDict(json_schema_serialization_defaults_required=True)


class Source(ApiModel):
    url: str
    title: str = ""
    text: str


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


class ImageRef(ApiModel):
    """A stored image. The bytes live in `images_dir`, so chat files stay small."""

    id: str = Field(pattern=r"^[0-9a-f]{32}$")
    media_type: MediaType
    # What a generated illustration was asked to show: alt text, and its stand-in in history.
    prompt: str | None = None


class TextPart(ApiModel):
    type: Literal["text"] = "text"
    text: str


class ImageUrl(ApiModel):
    url: str


class ImagePart(ApiModel):
    type: Literal["image_url"] = "image_url"
    image_url: ImageUrl


# The OpenAI-compatible `content` array: a discriminated union keeps provider payloads typed.
ContentPart = Annotated[TextPart | ImagePart, Field(discriminator="type")]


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


class AcceptImage(ApiModel):
    # The price on the card the user clicked, so a stale tab cannot accept a newer one unseen.
    price: float | None


class Message(ApiModel):
    role: Literal["user", "assistant"]
    content: str
    created: datetime = Field(default_factory=utcnow)
    images: list[ImageRef] = []
    failed_images: list[FailedImage] = []
    proposed_images: list[ProposedImage] = []
    system_note: str | None = None
    # Web pages the reply was based on; kept on the user message so later turns can reuse them.
    sources: list[Source] = []
    # The search query actually used for this turn (may differ from the text typed).
    query: str | None = None


MAX_BIBLE_CHARS = 20_000
MAX_SUMMARY_CHARS = 20_000
MAX_SYSTEM_PROMPT_CHARS = 10_000
MAX_LORE_ENTRIES = 200
LORE_ID = r"^[0-9a-f]{32}$"


class LoreEntry(ApiModel):
    id: str = Field(pattern=LORE_ID)
    name: str = Field(min_length=1, max_length=80)
    # Any one of these words appearing in recent messages pulls the entry into the prompt.
    keys: list[Annotated[str, Field(min_length=1, max_length=60)]] = Field(default=[], max_length=20)
    content: str = Field(default="", max_length=5000)
    enabled: bool = True


class Usage(ApiModel):
    prompt_tokens: int = Field(ge=0)


class Chat(ApiModel):
    id: str
    title: str = "New chat"
    created: datetime = Field(default_factory=utcnow)
    updated: datetime = Field(default_factory=utcnow)
    messages: list[Message] = []
    # Story context. Defaults keep chat files saved before this existed loadable.
    # The bible's size is capped on StoryUpdate, not here, so an old oversized file still opens.
    bible: str = ""
    lore: list[LoreEntry] = []
    summary: str = ""
    # How many leading messages the summary stands in for; they stay stored but are not sent.
    summary_upto: int = Field(default=0, ge=0)
    # Provider-reported size of the last prompt; cleared when the story or summary changes.
    last_usage: Usage | None = None
    # How the model should behave in this chat. None means "don't send it", so the provider's default applies.
    system_prompt: str = ""
    temperature: float | None = None
    top_p: float | None = None
    frequency_penalty: float | None = None
    max_tokens: int | None = None
    # None follows the global default provider, so chats saved before this existed keep working.
    profile_id: str | None = None
    # Why: the pair overrides the profile's model and window for this chat only, so editing the
    # profile never moves it. Both default to None so chat files saved before this still load.
    model: str | None = Field(default=None, min_length=1, max_length=120)
    context_window: int | None = Field(default=None, ge=1000)


class ChatSummary(ApiModel):
    id: str
    title: str
    updated: datetime
    message_count: int


def clean_base_url(url: str) -> str:
    url = url.strip().rstrip("/")
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname or parts.username or parts.password:
        raise ValueError("Enter a full URL such as https://api.example.com/v1")
    # The key is sent to this URL, so plain http is only acceptable for this machine.
    if parts.scheme == "http" and parts.hostname not in LOCAL_HOSTS:
        raise ValueError("Use https (plain http is only allowed for localhost)")
    return url


XAI_IMAGE_MODEL = "grok-imagine-image-2.0"


def blank_to_none(v):
    return None if isinstance(v, str) and not v.strip() else v.strip() if isinstance(v, str) else v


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


class Profile(IllustrationSettings):
    id: str
    name: str = Field(min_length=1, max_length=60)
    base_url: str
    model: str = Field(min_length=1, max_length=120)
    # Local servers such as Ollama accept requests without a key.
    needs_key: bool = True
    # Set by the user: /models does not report capabilities, so it cannot be detected.
    vision: bool = False
    # Set by the user (OpenRouter's model list can prefill it): used only for the usage meter.
    context_window: int | None = Field(default=None, ge=1000)
    # Model for POST /images/generations; None means the provider can't illustrate replies.
    image_model: str | None = Field(default=None, max_length=120)

    _blank_image_model = field_validator("image_model", mode="before")(lambda cls, v: blank_to_none(v))

    @model_validator(mode="before")
    @classmethod
    def _xai_defaults(cls, data):
        # Profiles saved before these fields existed: Grok models read images and xAI
        # offers an image model, so an existing xAI profile should not need setting up by hand.
        if isinstance(data, dict):
            host = urlsplit(str(data.get("base_url", ""))).hostname
            if host == "api.x.ai":
                defaults = {"vision": True, "image_model": XAI_IMAGE_MODEL}
                return {**{k: v for k, v in defaults.items() if k not in data}, **data}
        return data


class ProfileStore(ApiModel):
    active: str | None = None
    profiles: list[Profile] = []


class ProfileView(Profile):
    modelark_configured: bool = False
    image_warning: str | None = None
    configured: bool
    last4: str | None = None
    # "server": the free-trial profile, whose key belongs to the operator and is never shown.
    source: Literal["keychain", "env", "server"] | None = None
    # A profile the server provides and the user can neither edit nor delete.
    managed: bool = False
    # Where saved keys live: the OS keychain locally, a file on a server.
    key_store: Literal["keychain", "file"] = "keychain"


class ProfileList(ApiModel):
    active: str | None
    profiles: list[ProfileView]


class NewProfile(IllustrationSettings):
    modelark_key: SecretStr | None = None
    name: str = Field(min_length=1, max_length=60)
    base_url: str
    model: str = Field(min_length=1, max_length=120)
    needs_key: bool = True
    vision: bool = False
    context_window: int | None = Field(default=None, ge=1000)
    image_model: str | None = Field(default=None, max_length=120)
    key: SecretStr | None = None

    _url = field_validator("base_url")(lambda cls, v: clean_base_url(v))
    _blank_image_model = field_validator("image_model", mode="before")(lambda cls, v: blank_to_none(v))


class EditProfile(IllustrationSettings):
    modelark_key: SecretStr | None = None
    name: str | None = Field(default=None, min_length=1, max_length=60)
    base_url: str | None = None
    model: str | None = Field(default=None, min_length=1, max_length=120)
    vision: bool | None = None
    context_window: int | None = Field(default=None, ge=1000)
    # Nullable like context_window: an explicit null clears it (see edit_profile).
    image_model: str | None = Field(default=None, max_length=120)
    key: SecretStr | None = None

    _blank_image_model = field_validator("image_model", mode="before")(lambda cls, v: blank_to_none(v))

    @field_validator("base_url")
    @classmethod
    def _url(cls, v: str | None) -> str | None:
        return None if v is None else clean_base_url(v)


class ModelsQuery(ApiModel):
    profile_id: str | None = None
    base_url: str | None = None
    key: SecretStr | None = None
    needs_key: bool = True

    @field_validator("base_url")
    @classmethod
    def _url(cls, v: str | None) -> str | None:
        return None if v is None else clean_base_url(v)


class ModelPrice(ApiModel):
    """Base USD rates per million text tokens."""

    input: float = Field(ge=0, allow_inf_nan=False)
    output: float = Field(ge=0, allow_inf_nan=False)


class ModelsResult(ApiModel):
    models: list[str]
    prices: dict[str, ModelPrice] | None = None
    # Only present when the provider reports sizes (OpenRouter does); most don't.
    context_windows: dict[str, int] | None = None


class NewMessage(ApiModel):
    content: str = ""
    images: list[ImageData] = Field(default=[], max_length=MAX_IMAGES)
    web: bool = False
    illustrate: bool = False
    # Set by clients that can show price cards. Older ones leave it out and keep getting pictures straight away.
    confirm_images: bool = False

    @model_validator(mode="after")
    def _not_empty(self) -> "NewMessage":
        if not self.content.strip() and not self.images:
            raise ValueError("Write a message or attach an image")
        return self


def _lower(value):
    return value.lower() if isinstance(value, str) else value


# Stored lowercased; uniqueness is case-insensitive.
Username = Annotated[str, BeforeValidator(_lower), StringConstraints(pattern=r"^[a-z0-9_-]{3,32}$")]
Password = Annotated[SecretStr, Field(min_length=10, max_length=128)]


class UserView(ApiModel):
    id: str
    username: str
    is_admin: bool


# Without a deployment (local dev, main.py, tests) there is one fixed user and no login.
LOCAL_USER = UserView(id="local", username="local", is_admin=True)


class RegisterBody(ApiModel):
    username: Username
    password: Password
    invite: SecretStr = Field(min_length=1, max_length=256)


class InviteCreate(ApiModel):
    kind: Literal["trial", "account"]
    note: str | None = Field(default=None, max_length=80)


class InviteCreated(ApiModel):
    id: str
    code: str  # returned only here: just its hash is stored
    kind: Literal["trial", "account"]
    note: str | None
    created: str
    expires: str


class InviteItem(ApiModel):
    id: str
    kind: Literal["trial", "account"]
    note: str | None
    created: str
    expires: str
    status: Literal["unused", "used", "expired", "revoked"]
    used_at: str | None


class InviteCheckBody(ApiModel):
    invite: SecretStr = Field(min_length=1, max_length=256)


class InviteCheck(ApiModel):
    valid: bool
    kind: Literal["trial", "account"] | None = None
    reason: Literal["used", "expired", "revoked", "unknown"] | None = None


class LoginBody(ApiModel):
    # No format rules here: a malformed name must fail like a wrong one, not with a different status.
    username: Annotated[str, BeforeValidator(_lower), Field(min_length=1, max_length=128)]
    password: SecretStr = Field(min_length=1, max_length=1024)


class TokenLogin(ApiModel):
    token: str
    user: UserView


class ExchangeBody(ApiModel):
    # No length rules here: any bad code or verifier must fail with the one generic 400, not a validation error.
    code: str
    verifier: str


class PasswordChange(ApiModel):
    current_password: SecretStr = Field(min_length=1, max_length=1024)
    new_password: Password


class TrialStatus(ApiModel):
    enrolled: bool
    limit: int
    used: int
    remaining: int
    # Used up, or the operator switched trials off: either way the user's own provider is what is left.
    ended: bool


class WebKey(ApiModel):
    key: SecretStr = Field(min_length=1, max_length=512)


class WebStatus(ApiModel):
    configured: bool
    last4: str | None = None
    key_store: Literal["keychain", "file"] = "keychain"


class RenameChat(ApiModel):
    title: str = Field(min_length=1, max_length=100)


class StoryUpdate(ApiModel):
    bible: str = Field(default="", max_length=MAX_BIBLE_CHARS)
    lore: list[LoreEntry] = Field(default=[], max_length=MAX_LORE_ENTRIES)


class BehaviorUpdate(ApiModel):
    system_prompt: str = Field(default="", max_length=MAX_SYSTEM_PROMPT_CHARS)
    temperature: float | None = Field(default=None, ge=0, le=2)
    top_p: float | None = Field(default=None, ge=0, le=1)
    frequency_penalty: float | None = Field(default=None, ge=-2, le=2)
    max_tokens: int | None = Field(default=None, ge=1, le=1_000_000)
    # Only applied when sent (see update_behavior), so a client that predates it can't clear the chat's provider.
    profile_id: str | None = Field(default=None, pattern=r"^[0-9a-z]{1,32}$")


class ChatModelUpdate(ApiModel):
    # null model clears the override (and the window with it).
    model: str | None = Field(default=None, min_length=1, max_length=120)
    context_window: int | None = Field(default=None, ge=1000)


class SummaryUpdate(ApiModel):
    summary: str = Field(max_length=MAX_SUMMARY_CHARS)
    summary_upto: int = Field(ge=0)


class SummaryProposal(ApiModel):
    summary: str
    summary_upto: int


class ContextParts(ApiModel):
    system: int
    bible: int
    lore: int
    summary: int
    history: int


class ContextInfo(ApiModel):
    used: int
    window: int | None
    source: Literal["provider", "estimate"]
    parts: ContextParts

from datetime import datetime
from typing import Annotated, Literal

from pydantic import Field

from api_model import ApiModel
from models_visuals import MAX_PICTURE_CHARS

VideoMediaType = Literal["video/mp4", "video/quicktime"]
VIDEO_EXTENSIONS: dict[str, str] = {"video/mp4": "mp4", "video/quicktime": "mov"}
MAX_REFERENCE_VIDEOS = 5
MAX_UPLOADED_VIDEO_BYTES = 100 * 1024 * 1024
VideoIdStr = Annotated[str, Field(pattern=r"^[0-9a-f]{32}$")]
VideoProvider = Literal["none", "modelark", "alibaba", "beatapi"]
VideoModel = Literal[
    "dreamina-seedance-2-6-flash-261215",
    "dreamina-seedance-2-6-261215",
    "dreamina-seedance-2-5-flash-261115",
    "dreamina-seedance-2-5-260628",
    "happywan",
    "happywan-prime",
    "wan3.0-video",
    "wan3.0-video-prime",
]
VideoResolution = Literal["480p", "720p", "1080p"]
VideoRatio = Literal["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"]

SEEDANCE_FLASH_MODEL: VideoModel = "dreamina-seedance-2-6-flash-261215"
SEEDANCE_PRO_MODEL: VideoModel = "dreamina-seedance-2-6-261215"
SEEDANCE_25_FLASH_MODEL: VideoModel = "dreamina-seedance-2-5-flash-261115"
SEEDANCE_25_MODEL: VideoModel = "dreamina-seedance-2-5-260628"
HAPPYWAN_MODEL: VideoModel = "happywan"
HAPPYWAN_PRIME_MODEL: VideoModel = "happywan-prime"
WAN3_MODEL: VideoModel = "wan3.0-video"
WAN3_PRIME_MODEL: VideoModel = "wan3.0-video-prime"


class VideoRef(ApiModel):
    """A stored video. Bytes live in `images_dir/<chat_id>/<id>.<ext>`, so chat rows stay small."""

    id: VideoIdStr
    media_type: VideoMediaType = "video/mp4"
    prompt: str | None = None
    model: str | None = None
    resolution: str | None = None
    ratio: str | None = None
    duration: int | None = None
    audio: bool = True
    source_image: str | None = None
    source_images: list[str] = []
    source_videos: list[str] = []
    filename: str | None = None
    created: datetime | None = None


class FailedVideo(ApiModel):
    id: str
    profile_id: str
    prompt: str
    status: int | None
    detail: str


class ProposedVideo(ApiModel):
    """A video prompt waiting for the user to confirm parameters and estimated price before calling the provider."""

    id: str
    profile_id: str
    provider: VideoProvider | None = None
    prompt: str
    model: VideoModel = SEEDANCE_FLASH_MODEL
    resolution: VideoResolution = "720p"
    ratio: VideoRatio = "16:9"
    duration: int = Field(default=5, ge=2, le=45)
    audio: bool = True
    price: float | None = None
    source_image: str | None = None
    source_images: list[str] = []
    source_videos: list[str] = []
    # Total length of the reference clips; None when one could not be measured, or for an offer stored before this field.
    reference_seconds: int | None = None
    note: str | None = None
    max_chars: int = MAX_PICTURE_CHARS


class AcceptVideo(ApiModel):
    price: float | None
    prompt: str | None = Field(default=None, max_length=MAX_PICTURE_CHARS)
    model: VideoModel | None = None
    resolution: VideoResolution | None = None
    ratio: VideoRatio | None = None
    duration: int | None = Field(default=None, ge=2, le=45)
    audio: bool | None = None


class RedoVideoRequest(ApiModel):
    seq: int = Field(ge=0)
    prompt: str | None = Field(default=None, max_length=MAX_PICTURE_CHARS)
    source_image: str | None = Field(default=None, pattern=r"^[0-9a-f]{32}$")
    source_images: list[VideoIdStr] = Field(default=[], max_length=10)
    source_videos: list[VideoIdStr] = Field(default=[], max_length=MAX_REFERENCE_VIDEOS)


class UploadedVideo(ApiModel):
    id: VideoIdStr
    media_type: VideoMediaType
    filename: str | None = None
    bytes: int = Field(ge=1)


class VideoSettings(ApiModel):
    video_provider: VideoProvider = "none"
    video_model: VideoModel | None = None
    video_resolution: VideoResolution = "720p"
    video_ratio: VideoRatio = "16:9"
    video_duration: int = Field(default=5, ge=2, le=45)
    video_audio: bool = True
    video_key_profile: str = Field(default="", max_length=32)
    video_workspace: str = Field(default="", max_length=120)

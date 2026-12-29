"""Tests for the Wan 3.0 and Seedance models on BeatAPI: names, limits, prices and request fields."""

import pytest
from test_video import FAKE_MP4
from test_video_beatapi import PNG_URL, VIDEO_ONLY_BODY, add_profile, beat, generate  # noqa: F401

from app import providers, video
from models import (
    HAPPYWAN_MODEL,
    LOCAL_USER,
    SEEDANCE_25_FLASH_MODEL,
    SEEDANCE_25_MODEL,
    SEEDANCE_FLASH_MODEL,
    SEEDANCE_PRO_MODEL,
    WAN3_MODEL,
    WAN3_PRIME_MODEL,
)

CLIP = (FAKE_MP4, "video/mp4", "a.mp4")
NAMES = {
    WAN3_MODEL: "wan-3.0",
    WAN3_PRIME_MODEL: "wan-3.0-prime",
    SEEDANCE_FLASH_MODEL: "seedance-2.6-flash",
    SEEDANCE_PRO_MODEL: "seedance-2.6",
    SEEDANCE_25_FLASH_MODEL: "seedance-2.5-flash",
    SEEDANCE_25_MODEL: "seedance-2.5",
}


@pytest.mark.parametrize("model", NAMES)
def test_each_model_is_sent_under_its_beatapi_name_with_only_the_fields_it_accepts(beat, model):  # noqa: F811
    assert generate(model=model, audio=False) == FAKE_MP4
    expected = {"model": NAMES[model], "prompt": "A pier", "resolution": "720p", "duration": 5, "aspect_ratio": "16:9"}
    wan = model in (WAN3_MODEL, WAN3_PRIME_MODEL)
    assert beat.created == [expected if wan else expected | {"generate_audio": False}]


# BeatAPI's price list of 2026-12-29: 8 seconds, without and with 8 seconds of reference footage.
@pytest.mark.parametrize(("model", "resolution", "plain", "with_clip"), [
    (WAN3_MODEL, "480p", 0.292, 0.584),
    (WAN3_MODEL, "720p", 0.584, 1.168),
    (WAN3_MODEL, "1080p", 1.168, 2.336),
    (WAN3_PRIME_MODEL, "480p", 0.4352, 0.8704),
    (WAN3_PRIME_MODEL, "720p", 0.896, 1.792),
    (WAN3_PRIME_MODEL, "1080p", 1.792, 3.584),
    (SEEDANCE_FLASH_MODEL, "480p", 0.315005, 0.386694),
    (SEEDANCE_FLASH_MODEL, "720p", 0.653112, 0.77616),
    (SEEDANCE_FLASH_MODEL, "1080p", 1.313172, 1.55925),
    (SEEDANCE_PRO_MODEL, "720p", 1.570248, 1.88496),
    (SEEDANCE_PRO_MODEL, "1080p", 3.876984, 4.61538),
    (SEEDANCE_25_FLASH_MODEL, "480p", 0.4777, 0.580041),
    (SEEDANCE_25_FLASH_MODEL, "720p", 1.027311, 1.2474),
    (SEEDANCE_25_MODEL, "480p", 0.774512, 0.927006),
    (SEEDANCE_25_MODEL, "720p", 1.5633, 1.8711),
    (SEEDANCE_25_MODEL, "1080p", 3.869168, 4.610925),
])
def test_prices_match_the_price_list_and_never_fall_below_it(model, resolution, plain, with_clip):
    for footage, listed in ((0, plain), (8, with_clip)):
        shown = video.price(model, resolution, 8, "beatapi", footage)
        assert listed - 1e-4 <= shown <= listed + 0.003


def test_wan_prime_footage_costs_at_least_half_the_output():
    assert video.price(WAN3_PRIME_MODEL, "720p", 30, "beatapi", 2) == round(30 * 0.112 * 1.5, 4)
    assert video.price(WAN3_PRIME_MODEL, "720p", 5, "beatapi", 30) == round(35 * 0.112, 4)


@pytest.mark.parametrize(("model", "shortest"), [(WAN3_MODEL, 2)] + [(m, 4) for m in NAMES if m != WAN3_MODEL])
def test_each_model_has_its_own_length_limits(model, shortest):
    for duration in (shortest, 30):
        video.validate_params(model, "720p", "16:9", duration, provider="beatapi")
    for duration in (shortest - 1, 31):
        with pytest.raises(Exception) as exc:
            video.validate_params(model, "720p", "16:9", duration, provider="beatapi")
        assert exc.value.status_code == 422


def test_wan_sends_a_shape_with_pictures_and_refuses_pictures_mixed_with_clips(beat):  # noqa: F811
    generate(model=WAN3_MODEL, source_image_url=PNG_URL, ratio="9:16")
    generate(model=WAN3_MODEL, source_image_urls=[PNG_URL, PNG_URL], ratio="9:16")
    generate(model=WAN3_MODEL, source_videos=[CLIP])
    one, several, clip = beat.created
    assert len(one["images"]) == 1 and len(several["images"]) == 2 and one["aspect_ratio"] == several["aspect_ratio"] == "9:16"
    assert len(clip["reference_videos"]) == 1 and "images" not in clip
    assert all("reference_images" not in payload for payload in beat.created)

    uploads = len(beat.uploads)
    with pytest.raises(video.VideoError) as exc:
        generate(model=WAN3_MODEL, source_image_url=PNG_URL, source_videos=[CLIP])
    assert exc.value.status == 409 and "not both" in exc.value.detail
    assert len(beat.uploads) == uploads and len(beat.created) == 3


def test_seedance_uses_a_first_frame_or_reference_inputs(beat):  # noqa: F811
    generate(model=SEEDANCE_PRO_MODEL, source_image_url=PNG_URL)
    generate(model=SEEDANCE_PRO_MODEL, source_image_urls=[PNG_URL], source_videos=[CLIP])
    frame, mixed = beat.created
    assert len(frame["images"]) == 1 and "aspect_ratio" not in frame
    assert len(mixed["reference_images"]) == len(mixed["reference_videos"]) == 1 and "images" not in mixed


def test_a_cinema_shape_is_replaced_only_for_wan_on_beatapi(api, beat):  # noqa: F811
    prof = add_profile(api, VIDEO_ONLY_BODY | {"video_model": WAN3_MODEL, "video_ratio": "21:9"})
    assert (prof["video_model"], prof["video_ratio"]) == (WAN3_MODEL, "16:9")
    kept = add_profile(api, VIDEO_ONLY_BODY | {"name": "Other", "video_model": HAPPYWAN_MODEL, "video_ratio": "21:9"})
    assert kept["video_ratio"] == "21:9"
    resolved = providers.find_profile(providers.user_store(LOCAL_USER), prof["id"])
    offer = video.proposal(resolved.model_copy(update={"video_ratio": "21:9"}), "A pier", chat_id="c" * 32)
    assert (offer.model, offer.ratio, offer.price) == (WAN3_MODEL, "16:9", 0.365)

    video.validate_params(WAN3_MODEL, "720p", "21:9", 5, provider="alibaba")
    with pytest.raises(Exception) as exc:
        video.validate_params(WAN3_MODEL, "720p", "21:9", 5, provider="beatapi")
    assert exc.value.status_code == 422


def test_wan_never_drops_the_chosen_shape_when_beatapi_refuses_it(beat):  # noqa: F811
    beat.create_replies = [(400, {"error": {"message": "aspect_ratio is not supported"}})]
    with pytest.raises(video.VideoError):
        generate(model=WAN3_MODEL, source_videos=[CLIP], ratio="9:16")
    assert len(beat.created) == 1

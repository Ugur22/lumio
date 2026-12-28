"""Tests for pricing BeatAPI reference footage: measuring stored clips and adding their seconds to the offer."""

import pytest
from test_illustrate import events, post
from test_video import FAKE_MP4
from test_video_beatapi import VIDEO_ONLY_BODY, add_profile, beat, chat_on  # noqa: F401
from test_video_references import upload

from app import video, video_length
from models import HAPPYWAN_MODEL, HAPPYWAN_PRIME_MODEL


def box(name: bytes, body: bytes, wide: bool = False) -> bytes:
    if wide:
        return (1).to_bytes(4, "big") + name + (len(body) + 16).to_bytes(8, "big") + body
    return (len(body) + 8).to_bytes(4, "big") + name + body


def clip(milliseconds: int, version: int = 0, wide_mdat: bool = False) -> bytes:
    width = 8 if version else 4
    header = bytes([version, 0, 0, 0]) + bytes(2 * width) + (1000).to_bytes(4, "big") + milliseconds.to_bytes(width, "big") + bytes(80)
    return box(b"ftyp", b"mp42" + bytes(12)) + box(b"mdat", bytes(50), wide_mdat) + box(b"moov", box(b"free", b"") + box(b"mvhd", header))


@pytest.mark.parametrize(("raw", "seconds"), [
    (clip(30_000), 30),
    (clip(30_001), 31),
    (clip(4_500, version=1, wide_mdat=True), 5),
    (clip(0), None),
    (clip(0xFFFFFFFF), None),
    (clip(30_000)[:-90], None),
    (FAKE_MP4, None),
    (b"", None),
])
def test_clip_length_is_read_from_the_header_and_rounded_up(tmp_path, raw, seconds):
    path = tmp_path / "clip.mp4"
    path.write_bytes(raw)
    assert video_length.clip_seconds(path) == seconds


@pytest.mark.parametrize(("model", "resolution", "duration", "footage", "expected"), [
    # The first four match real BeatAPI charges: $0.18, $1.27, $2.47 and $4.24.
    (HAPPYWAN_MODEL, "480p", 5, 0, 0.1765),
    (HAPPYWAN_MODEL, "480p", 5, 31, 1.2708),
    (HAPPYWAN_MODEL, "720p", 5, 30, 2.471),
    (HAPPYWAN_MODEL, "720p", 30, 30, 4.236),
    (HAPPYWAN_PRIME_MODEL, "720p", 5, 30, 2.6745),
    (HAPPYWAN_MODEL, "720p", 5, None, None),
])
def test_reference_footage_is_part_of_the_beatapi_price(model, resolution, duration, footage, expected):
    assert video.price(model, resolution, duration, "beatapi", footage) == expected


def test_other_providers_ignore_reference_footage():
    assert video.price(HAPPYWAN_MODEL, "720p", 5, "alibaba", None) == 0.5


def send(api, chat_id, raws, confirm):
    ids = [upload(api, chat_id, raw, "video/mp4", "clip.mp4").json()["id"] for raw in raws]
    return events(post(api, chat_id, content="A pier at dawn", videos=ids, confirm_images=confirm))[-1][1]["messages"][-1]


def test_an_offer_with_two_clips_is_priced_and_only_accepted_at_the_full_price(api, beat):  # noqa: F811
    chat_id = chat_on(api, add_profile(api, VIDEO_ONLY_BODY))
    [offer] = send(api, chat_id, [clip(10_000), clip(5_200)], confirm=True)["proposed_videos"]
    assert (offer["reference_seconds"], offer["price"]) == (16, 1.4826)

    url = f"/api/chats/{chat_id}/videos/{offer['id']}/generate"
    assert api.post(url, json={"price": 0.353}).status_code == 409
    assert beat.created == []
    done = api.post(url, json={"price": 1.4826})
    assert done.status_code == 200, done.text


def test_a_clip_of_unknown_length_is_never_generated_without_asking(api, beat):  # noqa: F811
    chat_id = chat_on(api, add_profile(api, VIDEO_ONLY_BODY))
    [offer] = send(api, chat_id, [FAKE_MP4], confirm=False)["proposed_videos"]
    assert (offer["reference_seconds"], offer["price"]) == (None, None)
    assert beat.created == []

    measured = send(api, chat_id, [clip(5_000)], confirm=False)
    assert measured["proposed_videos"] == [] and len(measured["videos"]) == 1

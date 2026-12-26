"""Tests for passing user-uploaded chat photos as visual references to Seedream and video Animate."""

import pytest
from conftest import FakeStream
from fake_upstream import IMAGE_REQUESTS, PNG_B64
from test_illustrate import USER_IMG, events, post
from test_image_confirm import active_path
from test_scene import accept
from test_video import StubModelArk

from app import illustration, providers, story
from models import Chat, ImageRef, Message, Profile, SEEDANCE_FLASH_MODEL

UPLOADED_DATA_URL = f"data:{USER_IMG['media_type']};base64,{USER_IMG['data']}"
GEN_SOURCE = f"data:image/png;base64,{PNG_B64}"


@pytest.fixture
def vision_agent(api, scene, monkeypatch, memory_keyring):
    sdk = providers.get_client(None, None)
    ark = StubModelArk().install(monkeypatch)
    seen: list[list[dict]] = []
    monkeypatch.setattr(providers, "client_for", lambda url, key: sdk)
    path = active_path(api)
    created = api.post("/api/profiles", json={"name": "Seedream", "base_url": "https://x.example/v1", "model": "m", "key": "test-ark-key", "image_only": True})
    shared = created.json()["profiles"][-1]["id"]
    linked = {
        "vision": True,
        "image_provider": "modelark",
        "image_model": illustration.MODELARK_MODEL,
        "image_key_profile": shared,
        "image_on_request": True,
        "video_provider": "modelark",
        "video_model": SEEDANCE_FLASH_MODEL,
    }
    assert api.patch(path, json=linked).status_code == 200

    def reply(text, **body):
        monkeypatch.setattr(providers, "open_stream", lambda client, profile, messages, sampling=None: seen.append(messages) or FakeStream([text]))
        response = post(api, scene, content="use this photo", **body)
        assert response.status_code == 200, response.text
        return events(response)[-1][1]["messages"]

    reply.seen, reply.ark = seen, ark
    return reply


def test_picture_list_labels_uploaded_and_generated_images():
    up_id, gen_id = "1" * 32, "2" * 32
    chat = Chat(
        id="c1",
        messages=[
            Message(role="user", content="here", images=[ImageRef(id=up_id, media_type="image/png")]),
            Message(role="assistant", content=f"[[img:{gen_id}]]", images=[ImageRef(id=gen_id, media_type="image/png", prompt="neon portrait", edit_of=up_id)]),
        ],
    )
    assert story.picture_list(chat) == "#1: a photo uploaded by the user\n#2 (latest): #1 changed: neon portrait"


def test_current_turn_upload_passed_directly_to_seedream_in_direct_mode(api, scene, vision_agent):
    messages = vision_agent("Sure.\n\n[[image: edit #1: turn this into watercolor]]", illustrate=True, images=[USER_IMG])
    user_img = messages[-2]["images"][0]
    gen_img = messages[-1]["images"][0]

    assert "Pictures in this chat:" not in vision_agent.seen[0][0]["content"]
    assert "#1 (latest): a photo uploaded by the user" in vision_agent.seen[0][-1]["content"][0]["text"]
    assert gen_img["edit_of"] == user_img["id"]
    assert IMAGE_REQUESTS[-1]["image"] == UPLOADED_DATA_URL
    assert IMAGE_REQUESTS[-1]["prompt"] == "turn this into watercolor"


def test_current_turn_upload_works_with_seedream_proposal_card_and_later_turns(api, scene, vision_agent):
    messages = vision_agent("[[image: edit #1: cybernetic jacket]]", illustrate=True, confirm_images=True, images=[USER_IMG])
    user_img = messages[-2]["images"][0]
    [offer] = messages[-1]["proposed_images"]
    assert offer["edit_of"] == user_img["id"] and offer["price"] == 0.028

    done = accept(api, scene, offer, prompt="cybernetic jacket in rain")
    assert done.status_code == 200, done.text
    generated = done.json()["messages"][-1]["images"][0]
    assert generated["edit_of"] == user_img["id"]
    assert IMAGE_REQUESTS[-1]["image"] == UPLOADED_DATA_URL

    # Next turn still sees the uploaded photo as #1 and generated edit as #2.
    follow = vision_agent("[[image: edit #1: pencil sketch of the original photo]]", illustrate=True)
    assert "Pictures in this chat:" not in vision_agent.seen[-1][0]["content"]
    assert "#1: a photo uploaded by the user" in vision_agent.seen[-1][-1]["content"]
    assert follow[-1]["images"][0]["edit_of"] == user_img["id"]
    assert IMAGE_REQUESTS[-1]["image"] == UPLOADED_DATA_URL
    assert GEN_SOURCE != UPLOADED_DATA_URL


def test_uploaded_photo_can_be_animated_via_directive_and_propose_endpoint(api, scene, vision_agent):
    messages = vision_agent("[[video: animate #1: gentle breeze and slow push-in]]", video=True, confirm_images=False, images=[USER_IMG])
    user_img = messages[-2]["images"][0]
    vid = messages[-1]["videos"][0]

    assert "Pictures in this chat:" not in vision_agent.seen[0][0]["content"]
    assert "#1 (latest): a photo uploaded by the user" in vision_agent.seen[0][-1]["content"][0]["text"]
    assert vid["source_image"] == user_img["id"]
    req = vision_agent.ark.created[-1]
    assert req["ratio"] == "adaptive"
    assert req["content"][1] == {"type": "image_url", "role": "first_frame", "image_url": {"url": UPLOADED_DATA_URL}}

    # Propose endpoint (Animate button on uploaded photo) also accepts the uploaded photo id.
    propose = api.post(f"/api/chats/{scene}/videos/propose", json={"seq": 1, "source_image": user_img["id"], "prompt": "Slow pan across the portrait"})
    assert propose.status_code == 200, propose.text
    assert propose.json()["messages"][1]["proposed_videos"][-1]["source_image"] == user_img["id"]


def test_multiple_uploaded_photos_sent_as_array_to_seedream_and_priced_per_reference(api, scene, vision_agent):
    messages = vision_agent(
        "[[image: edit #1, #2, #3: combine all three into a cozy collage]]",
        illustrate=True,
        confirm_images=True,
        images=[USER_IMG, USER_IMG, USER_IMG],
    )
    uploaded_ids = [img["id"] for img in messages[-2]["images"]]
    assert len(uploaded_ids) == 3
    [offer] = messages[-1]["proposed_images"]
    assert offer["edit_of"] == uploaded_ids[0] and offer["edit_sources"] == uploaded_ids and offer["price"] == 0.044

    done = accept(api, scene, offer, prompt="combine all three in oil paint")
    assert done.status_code == 200, done.text
    generated = done.json()["messages"][-1]["images"][0]
    assert generated["edit_of"] == uploaded_ids[0] and generated["edit_sources"] == uploaded_ids
    assert IMAGE_REQUESTS[-1]["image"] == [UPLOADED_DATA_URL, UPLOADED_DATA_URL, UPLOADED_DATA_URL]

    # Next turn lists the generated picture as based on #1, #2, #3.
    vision_agent("Looks great!", illustrate=True)
    assert "#4 (latest): based on #1, #2, #3: combine all three in oil paint" in vision_agent.seen[-1][-1]["content"]

    # Redoing via /scene with edit_sources preserves all 3 references and pricing.
    redo = api.post(
        f"/api/chats/{scene}/scene",
        json={"seq": 1, "prompt": "combine all three in pastel", "edit_of": uploaded_ids[0], "edit_sources": uploaded_ids},
    )
    assert redo.status_code == 200, redo.text
    redone_offer = redo.json()["messages"][1]["proposed_images"][-1]
    assert redone_offer["edit_sources"] == uploaded_ids and redone_offer["price"] == 0.044


@pytest.mark.parametrize(("directive", "expected_indices", "expected_prompt"), [
    ("edit #1, #2: blend them", [0, 1], "blend them"),
    ("edit #1 + #2: blend them", [0, 1], "blend them"),
    ("edit #1, #2 and #3: blend all three", [0, 1, 2], "blend all three"),
    ("edit 1, 2: blend them", [0, 1], "blend them"),
    ("edit #2, #1, #2: dedupe order", [1, 0], "dedupe order"),
])
def test_multi_reference_edit_directive_forms_and_limits(directive, expected_indices, expected_prompt):
    profile = Profile(id="p", name="P", base_url="https://api.example.com/v1", model="m", image_provider="modelark")
    refs = [ImageRef(id=f"{i:032x}", media_type="image/png") for i in range(1, 13)]
    worker = illustration.Illustrator(None, profile, None, "local", None, None, pictures=refs)
    prompt, sources = worker.resolve_sources(directive)
    assert prompt == expected_prompt and sources == [refs[i].id for i in expected_indices]

    # Exceeding Seedream's 10-reference cap or citing missing / empty instructions raises LookupError.
    too_many = "edit " + ", ".join(f"#{i}" for i in range(1, 12)) + ": combine"
    for bad in (too_many, "edit #1, #99: x", "edit #1, #2:"):
        with pytest.raises(LookupError):
            worker.resolve_sources(bad)

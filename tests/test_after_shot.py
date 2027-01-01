import pytest
from fake_upstream import IMAGE_REQUESTS
from test_characters import PNG_UPLOAD, setup_modelark_profile
from test_illustrate import events, new_chat, reply_with
from test_picture_edits import agent  # noqa: F401
from test_scene import accept, picture

from app import after_shot, illustration
from models import ImageRef, Profile


def last_offer(response):
    assert response.status_code == 200, response.text
    return response.json()["messages"][1]["proposed_images"][-1]


def test_an_after_starts_in_the_shape_of_its_before_and_keeps_the_rest(api, scene, agent):  # noqa: F811
    api.patch(agent.path, json={"image_size": "1152x2048"})
    before = agent("[[image: a red sofa]]")["images"][0]
    api.patch(agent.path, json={"image_size": "1536x1536"})
    offer = last_offer(picture(api, scene, edit_of=before["id"], prompt="turn the lights on"))
    wanted = f"turn the lights on. {after_shot.KEEP_THE_REST}"
    assert (before["size"], offer["size"], offer["prompt"], offer["price"]) == ("1152x2048", "1152x2048", wanted, 0.028)

    done = accept(api, scene, offer)
    assert done.status_code == 200, done.text
    after = done.json()["messages"][1]["images"][-1]
    assert (after["size"], after["edit_of"]) == ("1152x2048", before["id"])
    assert (IMAGE_REQUESTS[-1]["size"], IMAGE_REQUESTS[-1]["prompt"]) == ("1152x2048", wanted)


def test_another_shape_can_still_be_picked_and_the_sentence_removed(api, scene, agent):  # noqa: F811
    before = agent("[[image: a red sofa]]")["images"][0]
    offer = last_offer(picture(api, scene, edit_of=before["id"], prompt="seen from above"))
    done = accept(api, scene, offer, prompt="seen from above", size="2048x1152")
    assert done.status_code == 200, done.text
    assert (IMAGE_REQUESTS[-1]["size"], IMAGE_REQUESTS[-1]["prompt"]) == ("2048x1152", "seen from above")
    # Redoing it must not put the removed sentence back.
    again = last_offer(picture(api, scene, edit_of=before["id"], prompt="seen from above"))
    assert again["prompt"] == "seen from above"


def test_the_sentence_is_added_once_and_fits_the_limit():
    once = after_shot.change_prompt("Lights on!")
    assert once == f"Lights on! {after_shot.KEEP_THE_REST}" and after_shot.change_prompt(once) == once
    long = after_shot.change_prompt("x" * illustration.PROMPT_LIMIT)
    assert len(long) <= illustration.PROMPT_LIMIT and long.endswith(after_shot.KEEP_THE_REST)


@pytest.mark.parametrize("provider, model, own, before, expected", [
    ("modelark", illustration.MODELARK_MODEL, "2048x2048", "1792x1024", "2816x1584"),
    ("modelark", illustration.MODELARK_MODEL, "1536x1536", "2K 9:16", "1152x2048"),
    ("beatapi", "seedream-5.5", "1.5K 1:1", "1152x2048", "1.5K 9:16"),
    ("beatapi", "seedream-5.5", "1.5K 1:1", "2K 16:9", "2K 16:9"),
    ("modelark", illustration.MODELARK_MODEL, "1536x1536", None, "1536x1536"),
    ("modelark", illustration.MODELARK_MODEL, "1536x1536", "auto", "1536x1536"),
])
def test_a_shape_from_another_model_is_matched(provider, model, own, before, expected):
    profile = Profile.model_construct(image_provider=provider, image_model=model, image_size=own)
    ref = ImageRef(id="a" * 32, media_type="image/png", size=before)
    assert after_shot.with_shape_of(profile, None, ref).image_size == expected


@pytest.mark.parametrize("image_only", [False, True])
def test_an_after_keeps_the_character_picked_only_on_the_message(api, fake_client, monkeypatch, image_only):
    _, seen = setup_modelark_profile(api, fake_client, monkeypatch, image_only=image_only)
    mira = api.post("/api/characters", json={"name": "Mira", "appearance": "silver hair", "images": [PNG_UPLOAD]}).json()["id"]
    chat_id = new_chat(api)
    if not image_only:
        reply_with(fake_client, "[[image: a woman on a pier]]")
    body = {"content": "a woman on a pier", "illustrate": True, "confirm_images": True, "character_ids": [mira]}
    [offer] = events(api.post(f"/api/chats/{chat_id}/messages", json=body))[-1][1]["messages"][1]["proposed_images"]
    source = accept(api, chat_id, offer).json()["messages"][1]["images"][-1]
    assert source["character_ids"] == [mira] and api.get(f"/api/chats/{chat_id}/characters").json() == []

    # B is made from A, and C from B: each keeps the character without naming her.
    for change in ("turn the lights on", "make it rain"):
        offer = last_offer(picture(api, chat_id, edit_of=source["id"], prompt=change))
        assert (offer["character_ids"], offer["character_ref_count"], offer["price"]) == ([mira], 1, 0.036)
        seen.clear()
        done = accept(api, chat_id, offer)
        assert done.status_code == 200, done.text
        source = done.json()["messages"][1]["images"][-1]
        assert source["character_ids"] == [mira] and len(seen[0]["extra_body"]["image"]) == 2
        assert "Same person as reference image 2 (Mira)" in seen[0]["prompt"]

    redo = last_offer(picture(api, chat_id, edit_of=source["edit_of"], prompt=source["prompt"]))
    assert redo["character_ids"] == [mira]
    # A character deleted since then does not get in the way.
    api.delete(f"/api/characters/{mira}")
    offer = last_offer(picture(api, chat_id, edit_of=source["id"], prompt="at night"))
    assert offer["character_ids"] == [] and offer["price"] == 0.028

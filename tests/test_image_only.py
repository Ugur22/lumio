import asyncio
import threading

import httpx2
import pytest
from fastapi import HTTPException
from fake_upstream import IMAGE_FAILURES, IMAGE_REQUESTS, RECEIVED
from test_generation import WAIT, leases
from test_illustrate import USER_IMG, events, post
from test_jobs import asgi
from test_scene import accept, picture

from app import illustration, providers, runtime, scene as scenes, story
from models import LOCAL_USER

BODY = {"name": "Seedream", "base_url": "https://elsewhere.example/v1", "model": "ignored", "key": "stub-ark-key-1234", "image_only": True}
ASK = "Can you create an image\n\nof a foggy ]] harbor?"
DRAWN = "Can you create an image of a foggy harbor?"


@pytest.fixture
def seedream(api, scene, monkeypatch, memory_keyring):
    sdk = providers.get_client(None, None)
    monkeypatch.setattr(providers, "client_for", lambda url, key: sdk)
    saved = api.post("/api/profiles", json=BODY)
    assert saved.status_code == 201, saved.text
    profile = saved.json()["profiles"][-1]
    switched = api.put(f"/api/chats/{scene}/behavior", json={"profile_id": profile["id"]})
    assert switched.status_code == 200, switched.text
    RECEIVED.clear()
    yield profile
    assert not RECEIVED


def last(response):
    assert response.status_code == 200, response.text
    return events(response)[-1][1]["messages"][-1]


def test_the_server_fills_in_the_provider_and_keeps_one_key(api, seedream, catalog, memory_keyring):
    assert (seedream["base_url"], seedream["model"], seedream["image_model"]) == (
        illustration.MODELARK_URL, illustration.MODELARK_MODEL, illustration.MODELARK_MODEL)
    assert seedream["image_only"] and seedream["configured"] and seedream["last4"] == "1234" and not seedream["vision"]
    assert catalog[-1][1]["headers"] == {"Authorization": "Bearer stub-ark-key-1234"}
    assert BODY["key"] in memory_keyring.store.values() and BODY["key"] not in runtime.settings.profiles_file.read_text()


def test_no_edit_turns_it_into_a_chat_provider(api, seedream):
    path = f"/api/profiles/{seedream['id']}"
    edited = api.patch(path, json={"name": "Pictures", "base_url": "https://evil.example/v1", "model": "gpt", "vision": True,
                                   "image_provider": "profile", "image_model": None, "context_window": 9000, "image_only": False})
    saved = edited.json()["profiles"][-1]
    assert saved == seedream | {"name": "Pictures"}


def test_a_message_becomes_a_priced_card_and_then_the_picture(api, scene, seedream):
    message = last(post(api, scene, content=ASK, web=True, confirm_images=True))
    [offer] = message["proposed_images"]
    assert (offer["prompt"], offer["price"], offer["model"]) == (DRAWN, 0.02, illustration.MODELARK_MODEL) and not IMAGE_REQUESTS
    saved = accept(api, scene, offer).json()["messages"]
    assert saved[0]["content"] == ASK and len(saved[-1]["images"]) == 1
    assert IMAGE_REQUESTS == [{"model": illustration.MODELARK_MODEL, "prompt": DRAWN, "size": "1536x1536", "response_format": "b64_json", "watermark": False}]


def test_a_picture_can_be_redone_from_its_own_description(api, scene, seedream):
    last(post(api, scene, content=ASK))
    redone = picture(api, scene, prompt="The harbor at night")
    assert redone.json()["messages"][-1]["proposed_images"][0]["prompt"] == "The harbor at night"


def test_a_client_without_cards_gets_the_picture_at_once(api, scene, seedream):
    sent = events(post(api, scene, content=ASK))
    assert "image" in [name for name, _ in sent] and len(sent[-1][1]["messages"][-1]["images"]) == 1


@pytest.mark.parametrize("status", [400, 422, 500])
def test_every_failure_is_kept_so_the_turn_is_not_blank(api, scene, seedream, status):
    IMAGE_FAILURES.append((status, {"error": {"message": "no"}}))
    [failure] = last(post(api, scene, content=ASK))["failed_images"]
    assert failure["status"] == status and failure["prompt"] == DRAWN


def test_a_spent_budget_is_refused_before_anything_is_saved(api, scene, seedream):
    api.patch(f"/api/profiles/{seedream['id']}", json={"image_budget": 1})
    last(post(api, scene, content=ASK))
    refused = post(api, scene, content=ASK)
    assert refused.status_code == 409 and "budget" in refused.json()["detail"]
    assert len(api.get(f"/api/chats/{scene}").json()["messages"]) == 2 and len(IMAGE_REQUESTS) == 1


def test_what_cannot_be_drawn_is_refused(api, scene, seedream):
    assert "too long" in post(api, scene, content="x" * story.MAX_DIRECTIVE_CHARS).json()["detail"]
    assert post(api, scene, content="[[ ]]").status_code == 422
    assert post(api, scene, content="", images=[USER_IMG]).status_code == 422
    longest = story.MAX_DIRECTIVE_CHARS - len("[[image:  ]]")
    assert last(post(api, scene, content="x" * longest))["images"][0]["prompt"] == "x" * longest
    assert not api.get(f"/api/chats/{scene}").json()["messages"][2:]


def test_uploaded_reference_images_work_directly_and_through_proposal_card(api, scene, seedream):
    data_url = f"data:{USER_IMG['media_type']};base64,{USER_IMG['data']}"
    # Direct mode with a single uploaded photo sends `image` as a string.
    direct = events(post(api, scene, content="turn this into ink", images=[USER_IMG]))[-1][1]["messages"]
    user_img = direct[-2]["images"][0]
    gen_img = direct[-1]["images"][0]
    assert gen_img["edit_of"] == user_img["id"] and gen_img["edit_sources"] == [user_img["id"]]
    assert IMAGE_REQUESTS[-1]["image"] == data_url
    assert IMAGE_REQUESTS[-1]["prompt"] == "turn this into ink"

    # Proposal card mode with 3 uploaded reference photos prices at $0.02 + 3 * $0.008 = $0.044 and sends an array.
    proposed = events(post(api, scene, content="combine all three", confirm_images=True, images=[USER_IMG, USER_IMG, USER_IMG]))[-1][1]["messages"]
    uploaded_ids = [img["id"] for img in proposed[-2]["images"]]
    assert len(uploaded_ids) == 3
    [offer] = proposed[-1]["proposed_images"]
    assert offer["edit_of"] == uploaded_ids[0] and offer["edit_sources"] == uploaded_ids and offer["price"] == 0.044
    done = accept(api, scene, offer, prompt="combine all three in watercolor")
    assert done.status_code == 200, done.text
    generated = done.json()["messages"][-1]["images"][0]
    assert generated["edit_of"] == uploaded_ids[0] and generated["edit_sources"] == uploaded_ids
    assert IMAGE_REQUESTS[-1]["image"] == [data_url, data_url, data_url]


def test_a_description_may_end_in_a_bracket(api, scene, seedream):
    message = last(post(api, scene, content="draw [a cat]"))
    assert message["images"][0]["prompt"] == "draw [a cat]" and message["content"] == f"[[img:{message['images'][0]['id']}]]"


def test_stop_while_drawing_saves_no_blank_turn(api, scene, seedream, monkeypatch):
    drawing, release = threading.Event(), threading.Event()

    def slow(*_):
        drawing.set()
        assert release.wait(WAIT)
        raise ValueError("late")

    monkeypatch.setattr(providers, "generate_image", slow)

    async def run():
        sent = asyncio.ensure_future(asgi("POST", f"/api/chats/{scene}/messages", {"content": ASK}))
        try:
            assert await asyncio.to_thread(drawing.wait, WAIT)
            await asgi("POST", f"/api/chats/{scene}/messages/cancel")
            return await asyncio.wait_for(sent, WAIT)
        finally:
            release.set()

    _, body = asyncio.run(run())
    assert "Stopped before the picture was ready" in body
    assert not api.get(f"/api/chats/{scene}").json()["messages"] and not leases()


def test_the_key_is_never_sent_to_another_url(api, seedream, monkeypatch):
    asked = []
    monkeypatch.setattr("app.routes_profiles.OpenAI", lambda base_url, **kw: asked.append(base_url) or providers.get_client(None, None))
    api.post("/api/profiles/models", json={"profile_id": seedream["id"], "base_url": "https://evil.example/v1"})
    assert asked == [illustration.MODELARK_URL]


def test_it_is_never_used_to_write(api, scene, seedream):
    for _ in range(5):
        last(post(api, scene, content=ASK))
    assert api.post(f"/api/chats/{scene}/summarize").status_code == 409
    assert picture(api, scene).status_code == 409
    chat = next(p for p in providers.user_store(LOCAL_USER).profiles if not p.image_only)
    assert scenes.writer_for(chat.model_copy(update={"scene_writer": seedream["id"]}), LOCAL_USER).id != seedream["id"]
    with pytest.raises(HTTPException):
        scenes.writer_for(providers.find_profile(providers.user_store(LOCAL_USER), seedream["id"]), LOCAL_USER)
    api.post("/api/profiles", json={"name": "V", "base_url": "https://api.venice.ai/api/v1", "model": "kimi", "key": "k" * 20})
    assert picture(api, scene).status_code == 409


def test_it_needs_a_key_that_modelark_accepts(api, memory_keyring, monkeypatch):
    assert "ModelArk API key" in api.post("/api/profiles", json=BODY | {"key": " "}).json()["detail"]
    monkeypatch.setattr(httpx2, "get", lambda url, **kw: httpx2.Response(401, request=httpx2.Request("GET", url)))
    assert api.post("/api/profiles", json=BODY).status_code == 422 and not memory_keyring.store

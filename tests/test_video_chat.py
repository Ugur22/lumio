"""Tests for linking Seedance 2.6 to chat providers: composer Video toggle, Video this scene, and Animate image-to-video."""

import asyncio
import base64
import json
import threading
from types import SimpleNamespace

import httpx2
import pytest
from conftest import FakeStream
from test_generation import WAIT, leases
from test_illustrate import events, post
from test_jobs import asgi
from test_video import FAKE_MP4, StubModelArk

import images
from app import illustration, providers, runtime, video
from models import SEEDANCE_FLASH_MODEL, ImageData, LOCAL_USER, Message

PNG = base64.b64encode(b"\x89PNG\r\n\x1a\nfake-png-bytes").decode()
CHAT_PROFILE = {
    "name": "Abliteration",
    "base_url": "https://api.abliteration.ai/v1",
    "model": "abliterated-model-large-flash-v2",
    "key": "ak_test_chat_key_1234",
    "image_provider": "modelark",
    "image_model": illustration.MODELARK_MODEL,
    "image_size": "1536x1536",
    "modelark_key": "ark-shared-key-7777",
    "video_provider": "modelark",
    "video_model": SEEDANCE_FLASH_MODEL,
    "video_resolution": "720p",
    "video_ratio": "16:9",
    "video_duration": 5,
    "video_audio": True,
}


@pytest.fixture
def ark(monkeypatch):
    return StubModelArk().install(monkeypatch)


@pytest.fixture
def linked_chat(api, ark, fake_client, memory_keyring):
    fake_client.with_options = lambda **kw: fake_client
    saved = api.post("/api/profiles", json=CHAT_PROFILE)
    assert saved.status_code == 201, saved.text
    profile = saved.json()["profiles"][-1]
    chat_id = api.post("/api/chats").json()["id"]
    api.put(f"/api/chats/{chat_id}/behavior", json={"profile_id": profile["id"]})
    return chat_id, profile, fake_client


def last(response):
    assert response.status_code == 200, response.text
    return events(response)[-1][1]["messages"][-1]


def test_chat_provider_links_modelark_video_reusing_illustrations_key(linked_chat):
    _, profile, _ = linked_chat
    assert not profile["video_only"] and profile["video_provider"] == "modelark"
    assert profile["video_model"] == SEEDANCE_FLASH_MODEL and profile["modelark_configured"]


def test_video_toggle_lets_chat_model_propose_video_card_with_visual_brief(api, linked_chat):
    chat_id, _, client = linked_chat
    api.put(f"/api/chats/{chat_id}/visuals", json={"style": "35mm noir film", "cast": {"Mara": "red wool coat"}})
    seen = []

    def fake_create(model, messages, stream, **kw):
        seen.append(messages)
        return FakeStream(["Here is your clip.\n\n[[video: Mara walks down a rainy pier at dusk, slow tracking shot.]]"])

    client.chat.completions.create = fake_create
    msg = last(post(api, chat_id, content="Make a video of Mara on the pier", video=True, confirm_images=True))
    assert "[[video:" in seen[0][0]["content"]
    [offer] = msg["proposed_videos"]
    assert f"[[vid:{offer['id']}]]" in msg["content"]
    assert "Mara walks down a rainy pier" in offer["prompt"]
    assert "Mara: red wool coat" in offer["prompt"] and "Style: 35mm noir film" in offer["prompt"]
    assert offer["price"] == 0.45


def test_video_directives_are_stripped_when_video_toggle_is_off(api, linked_chat):
    chat_id, _, client = linked_chat
    client.chat.completions.create = lambda **kw: FakeStream(["Just talking. [[video: should be hidden]]"])
    msg = last(post(api, chat_id, content="Let's chat", video=False))
    assert msg["content"] == "Just talking." and not msg["proposed_videos"]


def test_video_toggle_refused_when_provider_has_no_video_enabled(api, fake_client):
    p = api.post("/api/profiles", json={"name": "Plain", "base_url": "https://x.example/v1", "model": "m", "key": "sk-123456789012"}).json()["profiles"][-1]
    chat_id = api.post("/api/chats").json()["id"]
    api.put(f"/api/chats/{chat_id}/behavior", json={"profile_id": p["id"]})
    res = post(api, chat_id, content="make a video", video=True)
    assert res.status_code == 422 and "no video provider" in res.json()["detail"]


def test_video_this_scene_writes_brief_and_proposes_card(api, linked_chat):
    chat_id, _, client = linked_chat
    runtime.db.append_messages(
        chat_id,
        [Message(role="user", content="Describe the lighthouse"), Message(role="assistant", content="Waves crash below the spinning beam.")],
        owner=LOCAL_USER.id,
    )
    brief_json = json.dumps({
        "verdict": "ok",
        "subject": "stone lighthouse on a cliff",
        "motion": "storm waves crash and light sweeps",
        "camera": "slow aerial orbit",
        "setting": "night storm, silver spray",
        "audio": "roaring surf and howling wind",
        "style": "cinematic drama",
    })
    client.chat.completions.create = lambda **kw: SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=brief_json))])
    res = api.post(f"/api/chats/{chat_id}/videos/propose", json={"seq": 1})
    assert res.status_code == 200, res.text
    [offer] = res.json()["messages"][1]["proposed_videos"]
    assert "stone lighthouse" in offer["prompt"] and "Audio: roaring surf" in offer["prompt"]
    assert offer["source_image"] is None


def test_animate_picture_sends_first_frame_base64_to_modelark(api, linked_chat, ark):
    chat_id, _, client = linked_chat
    ref = images.save_images(runtime.settings, chat_id, [ImageData(media_type="image/png", data=PNG)])[0].model_copy(
        update={"prompt": "A quiet café window in rain"}
    )
    runtime.db.append_messages(
        chat_id,
        [Message(role="user", content="draw a café"), Message(role="assistant", content=f"[[img:{ref.id}]]", images=[ref])],
        owner=LOCAL_USER.id,
    )
    brief_json = json.dumps({
        "verdict": "ok",
        "subject": "raindrops on café glass",
        "motion": "rain streaks slide down while steam rises from a mug",
        "camera": "gentle dolly in",
        "setting": "warm amber glow inside",
        "audio": "soft rain tapping on glass",
        "style": "cozy 35mm",
    })
    client.chat.completions.create = lambda **kw: SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=brief_json))])
    proposed = api.post(f"/api/chats/{chat_id}/videos/propose", json={"seq": 1, "source_image": ref.id})
    assert proposed.status_code == 200, proposed.text
    [offer] = proposed.json()["messages"][1]["proposed_videos"]
    assert offer["source_image"] == ref.id and "steam rises" in offer["prompt"]

    gen = api.post(f"/api/chats/{chat_id}/videos/{offer['id']}/generate", json={"price": offer["price"]})
    assert gen.status_code == 200, gen.text
    vid = gen.json()["messages"][1]["videos"][0]
    assert vid["source_image"] == ref.id
    assert ark.created[0]["ratio"] == "adaptive"
    assert ark.created[0]["content"] == [
        {"type": "text", "text": offer["prompt"]},
        {"type": "image_url", "role": "first_frame", "image_url": {"url": f"data:image/png;base64,{PNG}"}},
    ]
    assert api.get(f"/api/chats/{chat_id}/videos/{vid['id']}").content == FAKE_MP4


def test_chat_directive_can_animate_numbered_picture(api, linked_chat):
    chat_id, _, client = linked_chat
    ref = images.save_images(runtime.settings, chat_id, [ImageData(media_type="image/png", data=PNG)])[0].model_copy(
        update={"prompt": "A lantern on a dock"}
    )
    runtime.db.append_messages(
        chat_id,
        [Message(role="user", content="draw a lantern"), Message(role="assistant", content=f"[[img:{ref.id}]]", images=[ref])],
        owner=LOCAL_USER.id,
    )
    seen = []

    def fake_create(model, messages, stream, **kw):
        seen.append(messages)
        return FakeStream(["Animating it now.\n\n[[video: animate #1: gentle breeze sways the lantern, water ripples.]]"])

    client.chat.completions.create = fake_create
    msg = last(post(api, chat_id, content="Animate that picture", video=True, confirm_images=True))
    assert "Pictures in this chat:" not in seen[0][0]["content"]
    assert "#1 (latest): A lantern on a dock" in seen[0][-1]["content"]
    [offer] = msg["proposed_videos"]
    assert offer["source_image"] == ref.id and "gentle breeze sways the lantern" in offer["prompt"]


def test_chat_provider_can_borrow_key_from_seedance_profile(api, ark):
    seedance = api.post("/api/profiles", json={
        "name": "Seedance 2.6", "base_url": "https://x.example/v1", "model": "x", "key": "ark-vid-key-8888", "video_only": True,
    }).json()["profiles"][-1]
    chat_p = api.post("/api/profiles", json={
        "name": "ChatWithVid", "base_url": "https://x.example/v1", "model": "m", "key": "sk-chat-12345678",
        "video_provider": "modelark", "video_key_profile": seedance["id"],
    })
    assert chat_p.status_code == 201, chat_p.text
    p = chat_p.json()["profiles"][-1]
    assert p["video_provider"] == "modelark" and p["modelark_configured"]
    assert providers.find_profile(providers.user_store(LOCAL_USER), p["id"]).video_key_profile == seedance["id"]


def test_image_only_profile_cannot_enable_video_provider(api, ark):
    seedream = api.post("/api/profiles", json={
        "name": "Seedream", "base_url": "https://x.example/v1", "model": "x", "key": "ark-img-key-3333", "image_only": True,
    }).json()["profiles"][-1]
    edited = api.patch(f"/api/profiles/{seedream['id']}", json={"video_provider": "modelark"}).json()["profiles"][-1]
    assert edited["image_only"] and edited["video_provider"] == "none" and edited["video_model"] is None


def test_stopping_a_chat_reply_cancels_the_video_it_is_rendering(api, linked_chat, ark, monkeypatch):
    chat_id, _, client = linked_chat
    client.chat.completions.create = lambda **kw: FakeStream(["Here it comes.\n\n[[video: A rainy pier at dusk.]]"])
    ark.statuses = [{"id": "cgt-1", "status": "running"}]
    monkeypatch.setattr(video, "POLL_INTERVAL", 0.05)
    polling, answer = threading.Event(), httpx2.get

    def get(url, **kw):
        if "/contents/generations/tasks/" in url:
            polling.set()
        return answer(url, **kw)

    monkeypatch.setattr(httpx2, "get", get)

    async def run():
        body = {"content": "Film the pier", "video": True, "confirm_images": False}
        sent = asyncio.ensure_future(asgi("POST", f"/api/chats/{chat_id}/messages", body))
        assert await asyncio.to_thread(polling.wait, WAIT)
        await asgi("POST", f"/api/chats/{chat_id}/messages/cancel")
        return await asyncio.wait_for(sent, WAIT)

    _, text = asyncio.run(run())
    assert "event: done" in text and "Here it comes." in text
    assert ark.cancelled == ["cgt-1"] and not leases()

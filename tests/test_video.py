import asyncio
import threading
from contextlib import contextmanager

import httpx2
import pytest
from fastapi import HTTPException
from test_generation import WAIT, leases
from test_illustrate import USER_IMG, events, post
from test_jobs import asgi
from test_scene import picture

import images
from app import illustration, providers, runtime, scene as scenes, video
from models import LOCAL_USER, SEEDANCE_25_FLASH_MODEL, SEEDANCE_25_MODEL, SEEDANCE_FLASH_MODEL, SEEDANCE_PRO_MODEL

BODY = {
    "name": "Seedance 2.6",
    "base_url": "https://elsewhere.example/v1",
    "model": "ignored",
    "key": "stub-ark-vid-key-5678",
    "video_only": True,
}
ASK = "A lantern glowing\n\nin a misty harbor at dawn."
CLEAN = "A lantern glowing in a misty harbor at dawn."
FAKE_MP4 = b"\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom" + b"\x00" * 64
VIDEO_URL = "https://cdn.byteplus.example/videos/clip-1.mp4"


class StubModelArk:
    def __init__(self):
        self.created: list[dict] = []
        self.polls: list[str] = []
        self.cancelled: list[str] = []
        self.downloads: list[str] = []
        self.statuses: list[dict] = [
            {"id": "cgt-1", "status": "queued"},
            {"id": "cgt-1", "status": "running"},
            {"id": "cgt-1", "status": "succeeded", "content": {"video_url": VIDEO_URL}},
        ]
        self.create_status = 200
        self.create_body: dict = {"id": "cgt-1"}
        self.video_bytes = FAKE_MP4
        self.download_status = 200
        self.catalog_models = [{"id": SEEDANCE_FLASH_MODEL}, {"id": SEEDANCE_PRO_MODEL}, {"id": illustration.MODELARK_MODEL}]

    def install(self, monkeypatch):
        monkeypatch.setattr(video, "POLL_INTERVAL", 0.0)

        def fake_get(url, **kw):
            if url == f"{illustration.MODELARK_URL}/models":
                return httpx2.Response(200, json={"data": self.catalog_models}, request=httpx2.Request("GET", url))
            if url.startswith(f"{illustration.MODELARK_URL}/contents/generations/tasks/"):
                task_id = url.rsplit("/", 1)[-1]
                self.polls.append(task_id)
                payload = self.statuses.pop(0) if len(self.statuses) > 1 else self.statuses[0]
                return httpx2.Response(200, json=payload, request=httpx2.Request("GET", url))
            return httpx2.Response(404, request=httpx2.Request("GET", url))

        def fake_post(url, **kw):
            assert url == f"{illustration.MODELARK_URL}/contents/generations/tasks"
            self.created.append(kw["json"])
            return httpx2.Response(self.create_status, json=self.create_body, request=httpx2.Request("POST", url))

        def fake_delete(url, **kw):
            self.cancelled.append(url.rsplit("/", 1)[-1])
            return httpx2.Response(204, request=httpx2.Request("DELETE", url))

        @contextmanager
        def fake_stream(method, url, **kw):
            self.downloads.append(url)
            resp = httpx2.Response(self.download_status, content=self.video_bytes, request=httpx2.Request(method, url))
            yield resp

        monkeypatch.setattr(httpx2, "get", fake_get)
        monkeypatch.setattr(httpx2, "post", fake_post)
        monkeypatch.setattr(httpx2, "delete", fake_delete)
        monkeypatch.setattr(httpx2, "stream", fake_stream)
        return self


@pytest.fixture
def ark(monkeypatch):
    return StubModelArk().install(monkeypatch)


@pytest.fixture
def seedance(api, ark, memory_keyring):
    saved = api.post("/api/profiles", json=BODY)
    assert saved.status_code == 201, saved.text
    profile = saved.json()["profiles"][-1]
    chat_id = api.post("/api/chats").json()["id"]
    api.put(f"/api/chats/{chat_id}/behavior", json={"profile_id": profile["id"]})
    return chat_id, profile


def last(response):
    assert response.status_code == 200, response.text
    return events(response)[-1][1]["messages"][-1]


def test_profile_pins_modelark_and_stores_key_in_keychain(seedance, memory_keyring):
    _, profile = seedance
    assert profile["video_only"] and not profile["image_only"]
    assert profile["base_url"] == illustration.MODELARK_URL
    assert profile["video_model"] == SEEDANCE_FLASH_MODEL and profile["model"] == SEEDANCE_FLASH_MODEL
    assert profile["configured"] and profile["modelark_configured"] and profile["last4"] == "5678"
    assert BODY["key"] in memory_keyring.store.values()
    assert BODY["key"] not in runtime.settings.profiles_file.read_text()


def test_rejects_bad_modelark_key_and_warns_when_model_not_in_catalog(api, ark, monkeypatch):
    assert "ModelArk API key" in api.post("/api/profiles", json=BODY | {"key": " "}).json()["detail"]
    ark.catalog_models = [{"id": illustration.MODELARK_MODEL}]
    warned = api.post("/api/profiles", json=BODY)
    assert warned.status_code == 201
    assert "not listed" in (warned.json()["profiles"][-1]["image_warning"] or "")
    monkeypatch.setattr(httpx2, "get", lambda url, **kw: httpx2.Response(401, request=httpx2.Request("GET", url)))
    assert api.post("/api/profiles", json=BODY | {"name": "Bad"}).status_code == 422


def test_video_profile_can_share_seedream_key(api, ark):
    seedream = api.post("/api/profiles", json={
        "name": "Seedream", "base_url": "https://ignored.example/v1", "model": "x", "key": "shared-ark-key-9999", "image_only": True,
    }).json()["profiles"][-1]
    vid = api.post("/api/profiles", json={
        "name": "Seedance Shared", "base_url": "https://ignored.example/v1", "model": "x", "video_only": True, "video_key_profile": seedream["id"],
    })
    assert vid.status_code == 201, vid.text
    vp = vid.json()["profiles"][-1]
    assert vp["configured"] and vp["video_key_profile"] == seedream["id"]
    after_delete = api.delete(f"/api/profiles/{seedream['id']}").json()["profiles"]
    assert after_delete[-1]["video_key_profile"] == "" and not after_delete[-1]["configured"]


def test_no_edit_turns_video_profile_into_chat_provider(api, seedance):
    _, profile = seedance
    edited = api.patch(
        f"/api/profiles/{profile['id']}",
        json={"name": "Clips", "base_url": "https://evil.example/v1", "model": "gpt", "vision": True, "video_model": SEEDANCE_PRO_MODEL, "video_resolution": "480p"},
    )
    assert edited.status_code == 200, edited.text
    saved = edited.json()["profiles"][-1]
    assert saved["name"] == "Clips" and saved["base_url"] == illustration.MODELARK_URL
    assert saved["video_model"] == SEEDANCE_PRO_MODEL and saved["video_resolution"] == "720p" and not saved["vision"]


def test_prompt_creates_priced_proposal_and_generates_local_mp4(api, seedance, ark):
    chat_id, _ = seedance
    msg = last(post(api, chat_id, content=ASK, confirm_images=True))
    [offer] = msg["proposed_videos"]
    assert (offer["prompt"], offer["model"], offer["resolution"], offer["ratio"], offer["duration"], offer["audio"], offer["price"]) == (
        CLEAN, SEEDANCE_FLASH_MODEL, "720p", "16:9", 5, True, 0.45,
    )
    assert not ark.created

    gen = api.post(
        f"/api/chats/{chat_id}/videos/{offer['id']}/generate",
        json={"price": 1.22, "prompt": CLEAN, "model": SEEDANCE_PRO_MODEL, "resolution": "720p", "ratio": "9:16", "duration": 5, "audio": False},
    )
    assert gen.status_code == 200, gen.text
    saved_msg = gen.json()["messages"][-1]
    assert not saved_msg["proposed_videos"] and len(saved_msg["videos"]) == 1
    vid = saved_msg["videos"][0]
    assert saved_msg["content"] == f"[[vid:{vid['id']}]]"
    assert (vid["model"], vid["resolution"], vid["ratio"], vid["duration"], vid["audio"]) == (SEEDANCE_PRO_MODEL, "720p", "9:16", 5, False)
    assert ark.created == [{
        "model": SEEDANCE_PRO_MODEL,
        "content": [{"type": "text", "text": CLEAN}],
        "resolution": "720p",
        "ratio": "9:16",
        "duration": 5,
        "generate_audio": False,
        "watermark": False,
    }]
    assert ark.polls == ["cgt-1", "cgt-1", "cgt-1"]
    assert ark.downloads == [VIDEO_URL]

    fetched = api.get(f"/api/chats/{chat_id}/videos/{vid['id']}")
    assert fetched.status_code == 200 and fetched.headers["content-type"] == "video/mp4" and fetched.content == FAKE_MP4

    images.delete_chat_images(runtime.settings, chat_id)
    assert api.get(f"/api/chats/{chat_id}/videos/{vid['id']}").status_code == 410


def test_price_mismatch_and_invalid_resolution_are_refused(api, seedance, ark):
    chat_id, _ = seedance
    [offer] = last(post(api, chat_id, content=ASK, confirm_images=True))["proposed_videos"]
    bad_res = api.post(
        f"/api/chats/{chat_id}/videos/{offer['id']}/generate",
        json={"price": 0.45, "model": SEEDANCE_PRO_MODEL, "resolution": "480p", "ratio": "16:9", "duration": 5, "audio": True},
    )
    assert bad_res.status_code == 422
    bad_25_flash = api.post(
        f"/api/chats/{chat_id}/videos/{offer['id']}/generate",
        json={"price": 0.76, "model": SEEDANCE_25_FLASH_MODEL, "resolution": "1080p", "ratio": "16:9", "duration": 5, "audio": True},
    )
    assert bad_25_flash.status_code == 422
    assert video.price(SEEDANCE_25_MODEL, "720p", 5) == 1.155
    assert video.price(SEEDANCE_25_FLASH_MODEL, "720p", 5) == 0.76
    wrong_price = api.post(
        f"/api/chats/{chat_id}/videos/{offer['id']}/generate",
        json={"price": 0.01, "model": SEEDANCE_FLASH_MODEL, "resolution": "720p", "ratio": "16:9", "duration": 5, "audio": True},
    )
    assert wrong_price.status_code == 409 and not ark.created


def test_skip_and_redo_proposal(api, seedance, ark):
    chat_id, _ = seedance
    [offer] = last(post(api, chat_id, content=ASK, confirm_images=True))["proposed_videos"]
    skipped = api.delete(f"/api/chats/{chat_id}/videos/{offer['id']}/proposal")
    assert skipped.status_code == 200 and not skipped.json()["messages"][-1]["proposed_videos"]

    redone = api.post(f"/api/chats/{chat_id}/videos/propose", json={"seq": 1, "prompt": "The harbor in moonlight"})
    assert redone.status_code == 200
    assert redone.json()["messages"][-1]["proposed_videos"][0]["prompt"] == "The harbor in moonlight"


def test_direct_mode_generates_inline_and_records_failures(api, seedance, ark):
    chat_id, _ = seedance
    msg = last(post(api, chat_id, content=ASK, confirm_images=False))
    assert len(msg["videos"]) == 1 and not msg["proposed_videos"]

    ark.statuses = [{"id": "cgt-1", "status": "failed", "error": {"code": "Policy", "message": "Prompt blocked"}}]
    failed_msg = last(post(api, chat_id, content="Blocked clip", confirm_images=False))
    assert len(failed_msg["failed_videos"]) == 1 and "Prompt blocked" in failed_msg["failed_videos"][0]["detail"]


def test_ssrf_blocks_private_video_download_url(api, seedance, ark, monkeypatch):
    chat_id, _ = seedance
    [offer] = last(post(api, chat_id, content=ASK, confirm_images=True))["proposed_videos"]
    ark.statuses = [{"id": "cgt-1", "status": "succeeded", "content": {"video_url": "http://127.0.0.1:9999/secret.mp4"}}]
    real_ensure = providers.ensure_public_url
    monkeypatch.setattr(providers, "ensure_public_url", lambda url: (_ for _ in ()).throw(HTTPException(422, providers.PRIVATE_URL)) if "127.0.0.1" in url else real_ensure(url))
    res = api.post(f"/api/chats/{chat_id}/videos/{offer['id']}/generate", json={"price": offer["price"]})
    assert res.status_code == 502 and not ark.downloads


def test_ssrf_real_check_rejects_loopback_when_deployed(ark, deployed):
    with pytest.raises(HTTPException) as exc:
        video.download_video("http://127.0.0.1:9999/secret.mp4")
    assert exc.value.status_code == 422 and not ark.downloads


def test_cancel_while_polling_cancels_modelark_task(api, seedance, ark, monkeypatch):
    chat_id, _ = seedance
    polling, release = threading.Event(), threading.Event()
    real_get = httpx2.get

    def slow_get(url, **kw):
        if "/contents/generations/tasks/" in url:
            polling.set()
            release.wait(WAIT)
            return httpx2.Response(200, json={"id": "cgt-1", "status": "running"}, request=httpx2.Request("GET", url))
        return real_get(url, **kw)

    monkeypatch.setattr(httpx2, "get", slow_get)
    monkeypatch.setattr(video, "POLL_INTERVAL", 0.05)

    async def run():
        sent = asyncio.ensure_future(asgi("POST", f"/api/chats/{chat_id}/messages", {"content": ASK, "confirm_images": False}))
        try:
            assert await asyncio.to_thread(polling.wait, WAIT)
            await asgi("POST", f"/api/chats/{chat_id}/messages/cancel")
            release.set()
            return await asyncio.wait_for(sent, WAIT)
        finally:
            release.set()

    _, body = asyncio.run(run())
    assert "Stopped before the video was ready" in body
    assert ark.cancelled == ["cgt-1"]
    assert not api.get(f"/api/chats/{chat_id}").json()["messages"] and not leases()


def test_video_profile_refuses_blank_prompt_summary_and_scene_writing(api, seedance):
    chat_id, profile = seedance
    assert post(api, chat_id, content="", images=[USER_IMG]).status_code == 422
    for _ in range(4):
        last(post(api, chat_id, content=ASK, confirm_images=True))
    assert api.post(f"/api/chats/{chat_id}/summarize").status_code == 409
    assert picture(api, chat_id).status_code == 409
    with pytest.raises(HTTPException):
        scenes.writer_for(providers.find_profile(providers.user_store(LOCAL_USER), profile["id"]), LOCAL_USER)


def test_switching_to_shared_key_deletes_stale_own_key_and_history_strips_video_markers(api, seedance, ark, memory_keyring):
    from app import story as story_mod

    chat_id, profile = seedance
    seedream = api.post("/api/profiles", json={
        "name": "Seedream", "base_url": "https://ignored.example/v1", "model": "x", "key": "shared-ark-key-9999", "image_only": True,
    }).json()["profiles"][-1]
    edited = api.patch(f"/api/profiles/{profile['id']}", json={"video_key_profile": seedream["id"]}).json()["profiles"]
    vp = next(p for p in edited if p["id"] == profile["id"])
    assert vp["configured"] and vp["last4"] is None and vp["source"] is None
    assert BODY["key"] not in memory_keyring.store.values()

    last(post(api, chat_id, content=ASK, confirm_images=False))
    chat = runtime.db.get_chat(chat_id, owner=LOCAL_USER.id)
    for flag in (True, False):
        history = providers.drop_blank_replies(story_mod.history_for(chat, illustrate=flag))
        assert all("[[vid:" not in str(m["content"]) for m in history)

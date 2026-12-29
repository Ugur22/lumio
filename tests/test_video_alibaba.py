"""Tests for Alibaba Cloud Model Studio (Frankfurt) video generation: HappyWan & Wan 3.0."""

import asyncio
import base64
import threading
from contextlib import contextmanager

import httpx2
import pytest
from fastapi import HTTPException
from test_generation import WAIT, leases
from test_illustrate import FakeStream, events, post
from test_jobs import asgi
from test_video import FAKE_MP4

import images
from app import providers, routes_visuals, runtime, video, video_alibaba, video_beatapi
from models import (
    HAPPYWAN_MODEL,
    HAPPYWAN_PRIME_MODEL,
    ImageData,
    LOCAL_USER,
    Message,
    SEEDANCE_FLASH_MODEL,
    WAN3_MODEL,
    WAN3_PRIME_MODEL,
)

WORKSPACE = "ws-frankfurt-01"
BASE_URL = f"https://{WORKSPACE}.{video_alibaba.FRANKFURT_HOST}"
VIDEO_URL = "https://dashscope-result-eu.oss-eu-central-1.aliyuncs.com/clip-1.mp4"

VIDEO_ONLY_BODY = {
    "name": "HappyWan",
    "base_url": "https://eu-central-1.maas.aliyuncs.com",
    "model": HAPPYWAN_MODEL,
    "key": "test-alibaba-key",
    "video_only": True,
    "video_provider": "alibaba",
    "video_model": HAPPYWAN_MODEL,
    "video_workspace": f"https://{WORKSPACE}.eu-central-1.maas.aliyuncs.com/api/v1",
}


class StubAlibaba:
    def __init__(self, base_url: str = BASE_URL):
        self.base_url = base_url
        self.created: list[dict] = []
        self.headers: list[dict] = []
        self.polls: list[str] = []
        self.cancelled: list[str] = []
        self.downloads: list[str] = []
        self.statuses: list[dict] = [
            {"request_id": "req-1", "output": {"task_id": "ali-task-1", "task_status": "PENDING"}},
            {"request_id": "req-2", "output": {"task_id": "ali-task-1", "task_status": "RUNNING"}},
            {"request_id": "req-3", "output": {"task_id": "ali-task-1", "task_status": "SUCCEEDED", "video_url": VIDEO_URL}},
        ]
        self.create_status = 200
        self.create_body: dict = {"request_id": "req-0", "output": {"task_id": "ali-task-1", "task_status": "PENDING"}}
        self.video_bytes = FAKE_MP4

    def install(self, monkeypatch):
        monkeypatch.setattr(video, "POLL_INTERVAL", 0.0)

        def fake_get(url, **kw):
            if url.startswith(f"{self.base_url}/api/v1/tasks/"):
                task_id = url.rsplit("/", 1)[-1]
                self.polls.append(task_id)
                payload = self.statuses.pop(0) if len(self.statuses) > 1 else self.statuses[0]
                return httpx2.Response(200, json=payload, request=httpx2.Request("GET", url))
            return httpx2.Response(404, request=httpx2.Request("GET", url))

        def fake_post(url, **kw):
            if url == f"{self.base_url}/api/v1/services/aigc/video-generation/video-synthesis":
                self.created.append(kw["json"])
                self.headers.append(kw.get("headers", {}))
                return httpx2.Response(self.create_status, json=self.create_body, request=httpx2.Request("POST", url))
            if url.startswith(f"{self.base_url}/api/v1/tasks/") and url.endswith("/cancel"):
                task_id = url.split("/api/v1/tasks/", 1)[1].removesuffix("/cancel")
                self.cancelled.append(task_id)
                return httpx2.Response(200, json={"output": {"task_status": "CANCELED"}}, request=httpx2.Request("POST", url))
            return httpx2.Response(404, request=httpx2.Request("POST", url))

        @contextmanager
        def fake_stream(method, url, **kw):
            self.downloads.append(url)
            yield httpx2.Response(200, content=self.video_bytes, request=httpx2.Request(method, url))

        monkeypatch.setattr(httpx2, "get", fake_get)
        monkeypatch.setattr(httpx2, "post", fake_post)
        monkeypatch.setattr(httpx2, "stream", fake_stream)
        return self


@pytest.fixture
def ali(monkeypatch):
    return StubAlibaba().install(monkeypatch)


def last(response):
    assert response.status_code == 200, response.text
    return events(response)[-1][1]["messages"][-1]


def test_workspace_normalization_accepts_id_and_frankfurt_url_and_rejects_others():
    assert video_alibaba.normalize_workspace("WS-Demo-01") == "ws-demo-01"
    assert video_alibaba.normalize_workspace("https://WS-Demo-01.eu-central-1.maas.aliyuncs.com/api/v1") == "ws-demo-01"
    for bad in ("", "https://ws-1.ap-southeast-1.maas.aliyuncs.com", "https://evil.example", "bad..id", "ws/evil"):
        with pytest.raises(Exception) as exc:
            video_alibaba.normalize_workspace(bad)
        assert getattr(exc.value, "status_code", None) == 422


def test_alibaba_video_only_profile_and_generation_flow(api, ali, memory_keyring):
    saved = api.post("/api/profiles", json=VIDEO_ONLY_BODY)
    assert saved.status_code == 201, saved.text
    profile = saved.json()["profiles"][-1]
    assert profile["video_only"] and profile["video_provider"] == "alibaba"
    assert profile["video_workspace"] == WORKSPACE and profile["base_url"] == BASE_URL
    assert profile["video_model"] == HAPPYWAN_MODEL and profile["alibaba_configured"] and not profile["modelark_configured"]
    assert VIDEO_ONLY_BODY["key"] in memory_keyring.store.values()
    assert VIDEO_ONLY_BODY["key"] not in runtime.settings.profiles_file.read_text()

    chat_id = api.post("/api/chats").json()["id"]
    api.put(f"/api/chats/{chat_id}/behavior", json={"profile_id": profile["id"]})

    msg = last(post(api, chat_id, content="A train crossing an alpine viaduct at sunset", confirm_images=True))
    [offer] = msg["proposed_videos"]
    assert (offer["model"], offer["resolution"], offer["duration"], offer["price"]) == (HAPPYWAN_MODEL, "720p", 5, 0.5)

    # Rejects cross-provider Seedance model on Alibaba profile, and duration > 30s on Wan 3.0.
    bad_model = api.post(
        f"/api/chats/{chat_id}/videos/{offer['id']}/generate",
        json={"price": 0.45, "model": SEEDANCE_FLASH_MODEL, "resolution": "720p", "ratio": "16:9", "duration": 5, "audio": True},
    )
    assert bad_model.status_code == 422
    bad_dur = api.post(
        f"/api/chats/{chat_id}/videos/{offer['id']}/generate",
        json={"price": 4.5, "model": WAN3_MODEL, "resolution": "720p", "ratio": "16:9", "duration": 45, "audio": True},
    )
    assert bad_dur.status_code == 422

    # HappyWan supports up to 45s (45 * 0.14 = 6.30 for HappyWan Prime 720p).
    assert video.price(HAPPYWAN_PRIME_MODEL, "720p", 45) == 6.3
    assert video.price(WAN3_PRIME_MODEL, "480p", 10) == 0.68

    gen = api.post(
        f"/api/chats/{chat_id}/videos/{offer['id']}/generate",
        json={"price": 4.2, "prompt": "Alpine viaduct at sunset", "model": HAPPYWAN_PRIME_MODEL, "resolution": "720p", "ratio": "21:9", "duration": 30, "audio": True},
    )
    assert gen.status_code == 200, gen.text
    vid = gen.json()["messages"][-1]["videos"][0]
    assert (vid["model"], vid["resolution"], vid["ratio"], vid["duration"], vid["audio"]) == (HAPPYWAN_PRIME_MODEL, "720p", "21:9", 30, True)
    assert ali.headers[0]["X-DashScope-Async"] == "enable"
    assert ali.created == [{
        "model": HAPPYWAN_PRIME_MODEL,
        "input": {"prompt": "Alpine viaduct at sunset"},
        "parameters": {"resolution": "720P", "ratio": "21:9", "duration": 30, "audio": True, "watermark": False},
    }]
    assert ali.polls == ["ali-task-1", "ali-task-1", "ali-task-1"]
    assert ali.downloads == [VIDEO_URL]


def test_chat_provider_with_alibaba_video_animates_image_with_first_frame_media(api, ali, monkeypatch, memory_keyring):
    chat_profile = api.post("/api/profiles", json={
        "name": "Abliteration",
        "base_url": "https://api.abliteration.ai/v1",
        "model": "abliterated-model-large-flash-v2",
        "key": "test-chat-key",
        "video_provider": "alibaba",
        "video_model": WAN3_MODEL,
        "video_workspace": WORKSPACE,
        "alibaba_key": "test-alibaba-chat-key",
    })
    assert chat_profile.status_code == 201, chat_profile.text
    prof = chat_profile.json()["profiles"][-1]
    assert prof["video_provider"] == "alibaba" and prof["alibaba_configured"] and prof["video_workspace"] == WORKSPACE

    chat_id = api.post("/api/chats").json()["id"]
    api.put(f"/api/chats/{chat_id}/behavior", json={"profile_id": prof["id"]})

    # Seed an image in the chat so we can animate it with Wan 3.0.
    png_bytes = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
    [saved_ref] = images.save_images(
        runtime.settings, chat_id, [ImageData.model_construct(media_type="image/png", data=base64.b64encode(png_bytes).decode())]
    )
    ref = saved_ref.model_copy(update={"prompt": "A lighthouse at dusk"})
    with routes_visuals.chat_edit(chat_id, LOCAL_USER) as lease:
        runtime.db.append_generated(lease, [
            Message(role="user", content="draw a lighthouse"),
            Message(role="assistant", content=f"Here it is.\n\n[[img:{ref.id}]]", images=[ref]),
        ])

    propose = api.post(f"/api/chats/{chat_id}/videos/propose", json={"seq": 1, "source_image": ref.id, "prompt": "Waves roll in under drifting clouds"})
    assert propose.status_code == 200, propose.text
    [offer] = propose.json()["messages"][-1]["proposed_videos"]
    assert offer["model"] == WAN3_MODEL and offer["source_image"] == ref.id

    gen = api.post(
        f"/api/chats/{chat_id}/videos/{offer['id']}/generate",
        json={"price": offer["price"], "model": WAN3_MODEL, "resolution": "720p", "ratio": "16:9", "duration": 5, "audio": False},
    )
    assert gen.status_code == 200, gen.text
    req = ali.created[-1]
    assert req["model"] == WAN3_MODEL
    assert req["input"]["prompt"] == "Waves roll in under drifting clouds"
    assert req["input"]["media"][0]["type"] == "first_frame"
    assert req["input"]["media"][0]["url"].startswith("data:image/png;base64,")
    assert req["parameters"] == {"resolution": "720P", "ratio": "adaptive", "duration": 5, "audio": False, "watermark": False}

    # Chat reply directive [[video: ...]] also proposes Wan 3.0 on this chat profile.
    monkeypatch.setattr(providers, "open_stream", lambda *a, **kw: FakeStream(["Watch this.\n\n[[video: Neon rain on wet streets]]"]))
    msg = last(post(api, chat_id, content="make a clip", video=True, confirm_images=True))
    assert msg["proposed_videos"][0]["model"] == WAN3_MODEL

    # Deleting profile removes its stored :alibaba key too.
    api.delete(f"/api/profiles/{prof['id']}")
    assert "test-alibaba-chat-key" not in memory_keyring.store.values()


def test_chat_provider_can_share_alibaba_video_only_key_and_workspace(api, ali):
    hw = api.post("/api/profiles", json=VIDEO_ONLY_BODY).json()["profiles"][-1]
    chat = api.post("/api/profiles", json={
        "name": "Abliteration Shared",
        "base_url": "https://api.abliteration.ai/v1",
        "model": "abliterated-model-large-flash-v2",
        "key": "test-chat-key-2",
        "video_provider": "alibaba",
        "video_key_profile": hw["id"],
    })
    assert chat.status_code == 201, chat.text
    p = chat.json()["profiles"][-1]
    assert p["alibaba_configured"] and p["video_key_profile"] == hw["id"]
    resolved = providers.find_profile(providers.user_store(LOCAL_USER), p["id"])
    assert video.video_base_url(resolved, LOCAL_USER) == BASE_URL


def test_cancel_while_polling_cancels_alibaba_task(api, ali, monkeypatch):
    hw = api.post("/api/profiles", json=VIDEO_ONLY_BODY).json()["profiles"][-1]
    chat_id = api.post("/api/chats").json()["id"]
    api.put(f"/api/chats/{chat_id}/behavior", json={"profile_id": hw["id"]})

    polling, release = threading.Event(), threading.Event()
    real_get = httpx2.get

    def slow_get(url, **kw):
        if "/api/v1/tasks/" in url:
            polling.set()
            release.wait(WAIT)
            return httpx2.Response(200, json={"output": {"task_id": "ali-task-1", "task_status": "RUNNING"}}, request=httpx2.Request("GET", url))
        return real_get(url, **kw)

    monkeypatch.setattr(httpx2, "get", slow_get)
    monkeypatch.setattr(video, "POLL_INTERVAL", 0.05)

    async def run():
        sent = asyncio.ensure_future(asgi("POST", f"/api/chats/{chat_id}/messages", {"content": "Harbor dawn", "confirm_images": False}))
        try:
            assert await asyncio.to_thread(polling.wait, WAIT)
            await asgi("POST", f"/api/chats/{chat_id}/messages/cancel")
            release.set()
            return await asyncio.wait_for(sent, WAIT)
        finally:
            release.set()

    _, body = asyncio.run(run())
    assert "Stopped before the video was ready" in body
    assert ali.cancelled == ["ali-task-1"]
    assert not leases()


def test_a_long_alibaba_clip_is_waited_for_up_to_an_hour(ali, monkeypatch):
    clock = [0.0]
    monkeypatch.setattr(video, "POLL_INTERVAL", 60.0)
    monkeypatch.setattr(video_alibaba.time, "monotonic", lambda: clock[0])
    monkeypatch.setattr(video_alibaba.time, "sleep", lambda seconds: clock.__setitem__(0, clock[0] + seconds))
    ali.statuses = [{"output": {"task_id": "ali-task-1", "task_status": "RUNNING"}}]
    with pytest.raises(video.VideoError) as exc:
        video.generate_video(
            "test-key", HAPPYWAN_MODEL, "A pier", "720p", "16:9", 45, True, provider="alibaba", base_url=BASE_URL,
        )
    assert exc.value.status == 504 and clock[0] == 3600.0


def test_a_passing_status_check_failure_does_not_lose_a_paid_alibaba_clip(ali, monkeypatch):
    real_get, failures = httpx2.get, ["network", 503, 429]

    def flaky_get(url, **kw):
        if "/api/v1/tasks/" in url and failures:
            failure = failures.pop(0)
            if failure == "network":
                raise httpx2.ConnectError("connection reset")
            return httpx2.Response(failure, request=httpx2.Request("GET", url))
        return real_get(url, **kw)

    monkeypatch.setattr(httpx2, "get", flaky_get)
    clip = video.generate_video("test-key", HAPPYWAN_MODEL, "A pier", "720p", "16:9", 5, True, provider="alibaba", base_url=BASE_URL)
    assert clip == FAKE_MP4 and not failures and len(ali.created) == 1


@pytest.mark.parametrize("provider", ["alibaba", "beatapi"])
def test_a_name_that_briefly_does_not_resolve_is_checked_again(monkeypatch, provider):
    module = {"alibaba": video_alibaba, "beatapi": video_beatapi}[provider]
    answers = [HTTPException(422, "private"), None]

    def check(url):
        if (answer := answers.pop(0)) is not None:
            raise answer

    done = {"output": {"task_status": "SUCCEEDED", "video_url": VIDEO_URL}, "data": {"status": "succeeded", "output": {"url": VIDEO_URL}}}
    gets = []

    def fake_get(url, **kw):
        gets.append(url)
        body = {"output": done["output"]} if provider == "alibaba" else {"data": done["data"]}
        return httpx2.Response(200, json=body, request=httpx2.Request("GET", url))

    monkeypatch.setattr(providers, "ensure_public_url", check)
    monkeypatch.setattr(httpx2, "get", fake_get)
    args = ("test-key", "task-1", "HappyWan", video.VideoError)
    args = (BASE_URL, *args) if provider == "alibaba" else args
    assert module.poll_task(*args, poll_interval=0) == VIDEO_URL
    assert len(gets) == 1  # nothing is fetched while the address is refused


def test_a_paid_alibaba_download_is_retried_and_finally_names_the_link(ali, monkeypatch):
    calls = []

    def broken(url, key=None):
        calls.append(url)
        raise httpx2.ConnectError("reset")

    monkeypatch.setattr(video, "download_video", broken)
    with pytest.raises(video.VideoError) as exc:
        video.generate_video("test-key", HAPPYWAN_MODEL, "A pier", "720p", "16:9", 5, True, provider="alibaba", base_url=BASE_URL)
    assert len(calls) == 3 and len(ali.created) == 1
    assert VIDEO_URL in exc.value.detail and "Alibaba Cloud" in exc.value.detail

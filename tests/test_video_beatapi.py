"""Tests for BeatAPI HappyWan video generation: profiles and keys, pricing, uploads, task payloads and polling."""

import base64
import threading
import time
from contextlib import contextmanager

import httpx2
import pytest
from test_illustrate import FakeStream, events, post
from test_video import FAKE_MP4
from test_video_references import upload

import images
import profile_store
import secret_store
from app import providers, routes_visuals, runtime, video, video_beatapi
from models import HAPPYWAN_MODEL, HAPPYWAN_PRIME_MODEL, LOCAL_USER, WAN3_MODEL, ImageData, Message, UserView

API = video_beatapi.BEATAPI_URL
KEY = "test-beatapi-key"
VIDEO_URL = "https://files.beatapi.io/out/clip-1.mp4"
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
PNG_URL = f"data:image/png;base64,{base64.b64encode(PNG).decode()}"

VIDEO_ONLY_BODY = {
    "name": "BeatAPI",
    "base_url": "https://elsewhere.example/v1",
    "model": HAPPYWAN_MODEL,
    "key": KEY,
    "video_only": True,
    "video_provider": "beatapi",
    "video_model": HAPPYWAN_MODEL,
}
CHAT_BODY = {
    "name": "Chat with BeatAPI",
    "base_url": "https://api.abliteration.ai/v1",
    "model": "abliterated-model-large-flash-v2",
    "key": "test-chat-key",
    "video_provider": "beatapi",
    "video_model": HAPPYWAN_MODEL,
    "beatapi_key": KEY,
}


def task(status: str, **extra) -> dict:
    return {"data": {"id": "task-1", "status": status, **extra}}


class StubBeatAPI:
    def __init__(self):
        self.created: list[dict] = []
        self.headers: list[dict] = []
        self.uploads: list[dict] = []
        self.polls = 0
        self.cancelled: list[str] = []
        self.urls: list[tuple[str, dict]] = []
        self.create_replies: list[tuple[int, dict]] = [(202, task("queued"))]
        self.statuses: list[dict] = [
            task("queued"),
            task("processing"),
            task("succeeded", output={"media": [{"url": VIDEO_URL}]}),
        ]

    def install(self, monkeypatch):
        monkeypatch.setattr(video, "POLL_INTERVAL", 0.0)

        def reply(method, url, status, body):
            return httpx2.Response(status, json=body, request=httpx2.Request(method, url))

        def fake_get(url, **kw):
            self.urls.append((url, kw))
            assert url == f"{API}/v1/tasks/task-1"
            self.polls += 1
            return reply("GET", url, 200, self.statuses.pop(0) if len(self.statuses) > 1 else self.statuses[0])

        def fake_post(url, **kw):
            self.urls.append((url, kw))
            if url == f"{API}/v1/files":
                self.uploads.append(kw)
                name = kw["files"]["file"][0]
                return reply("POST", url, 201, {"data": {"url": f"https://files.beatapi.io/in/{len(self.uploads)}-{name}"}})
            if url == f"{API}/v1/videos/tasks":
                self.created.append(kw["json"])
                self.headers.append(kw["headers"])
                status, body = self.create_replies.pop(0) if len(self.create_replies) > 1 else self.create_replies[0]
                return reply("POST", url, status, body)
            assert url == f"{API}/v1/tasks/task-1/cancel"
            self.cancelled.append("task-1")
            return reply("POST", url, 200, task("cancelled"))

        @contextmanager
        def fake_stream(method, url, **kw):
            assert "headers" not in kw  # the download is not authenticated
            yield httpx2.Response(200, content=FAKE_MP4, request=httpx2.Request(method, url))

        monkeypatch.setattr(httpx2, "get", fake_get)
        monkeypatch.setattr(httpx2, "post", fake_post)
        monkeypatch.setattr(httpx2, "stream", fake_stream)
        return self


@pytest.fixture
def beat(monkeypatch):
    return StubBeatAPI().install(monkeypatch)


def generate(**kw):
    args = {"key": KEY, "model": HAPPYWAN_MODEL, "prompt": "A pier", "resolution": "720p", "ratio": "16:9", "duration": 5, "audio": True}
    return video.generate_video(**(args | kw), provider="beatapi")


def add_profile(api, body) -> dict:
    res = api.post("/api/profiles", json=body)
    assert res.status_code == 201, res.text
    return res.json()["profiles"][-1]


def chat_on(api, profile) -> str:
    chat_id = api.post("/api/chats").json()["id"]
    api.put(f"/api/chats/{chat_id}/behavior", json={"profile_id": profile["id"]})
    return chat_id


def seed_picture(chat_id: str) -> str:
    [ref] = images.save_images(runtime.settings, chat_id, [ImageData(media_type="image/png", data=base64.b64encode(PNG).decode())])
    with routes_visuals.chat_edit(chat_id, LOCAL_USER) as lease:
        runtime.db.append_generated(lease, [
            Message(role="user", content="draw a pier"),
            Message(role="assistant", content=f"Here.\n\n[[img:{ref.id}]]", images=[ref]),
        ])
    return ref.id


def test_video_only_profile_keeps_the_key_server_side_and_can_be_shared_and_deleted(api, beat, memory_keyring):
    prof = add_profile(api, VIDEO_ONLY_BODY | {"video_duration": 45})
    assert (prof["video_provider"], prof["base_url"], prof["video_duration"]) == ("beatapi", API, 45)
    assert prof["beatapi_configured"] and not prof["alibaba_configured"] and not prof["modelark_configured"]
    assert KEY in memory_keyring.store.values()
    assert KEY not in runtime.settings.profiles_file.read_text() and KEY not in api.get("/api/profiles").text

    edited = api.patch(f"/api/profiles/{prof['id']}", json={"video_model": HAPPYWAN_PRIME_MODEL})
    assert edited.status_code == 200, edited.text
    assert edited.json()["profiles"][-1]["video_model"] == HAPPYWAN_PRIME_MODEL

    body = {k: v for k, v in CHAT_BODY.items() if k != "beatapi_key"} | {"video_key_profile": prof["id"]}
    sharer = add_profile(api, body)
    assert sharer["beatapi_configured"] and sharer["video_key_profile"] == prof["id"]
    resolved = providers.find_profile(providers.user_store(LOCAL_USER), sharer["id"])
    assert video.video_key(resolved, LOCAL_USER) == KEY

    assert api.delete(f"/api/profiles/{prof['id']}").status_code == 200
    assert KEY not in memory_keyring.store.values()


def test_attached_key_is_stored_apart_from_the_chat_key_and_removed_with_the_profile(api, beat, memory_keyring):
    prof = add_profile(api, CHAT_BODY)
    assert prof["beatapi_configured"] and KEY not in api.get("/api/profiles").text
    assert secret_store.get_key(profile_store.beatapi_account(LOCAL_USER, prof["id"])) == KEY

    wrong = api.post("/api/profiles", json=CHAT_BODY | {"video_provider": "none", "video_model": None})
    assert wrong.status_code == 422 and "Select BeatAPI" in wrong.json()["detail"]
    assert api.post("/api/profiles", json=CHAT_BODY | {"beatapi_key": "k" * 513}).status_code == 422
    missing = api.post("/api/profiles", json={k: v for k, v in CHAT_BODY.items() if k != "beatapi_key"})
    assert missing.status_code == 422 and "BeatAPI API key" in missing.json()["detail"]

    api.delete(f"/api/profiles/{prof['id']}")
    assert secret_store.get_key(profile_store.beatapi_account(LOCAL_USER, prof["id"])) is None


def test_the_admin_migration_moves_the_beatapi_key(api, beat):
    prof = add_profile(api, CHAT_BODY)
    admin = UserView(id="a" * 32, username="boss", is_admin=True)
    profile_store.migrate_global_to_user(runtime.settings, admin)
    assert secret_store.get_key(profile_store.beatapi_account(admin, prof["id"])) == KEY
    assert secret_store.get_key(profile_store.beatapi_account(LOCAL_USER, prof["id"])) is None


def test_prices_and_duration_bounds_depend_on_the_provider():
    assert video.price(HAPPYWAN_MODEL, "720p", 5, "beatapi") == 0.353
    assert video.price(HAPPYWAN_PRIME_MODEL, "1080p", 45, "beatapi") == 9.531
    assert video.price(HAPPYWAN_MODEL, "720p", 5, "alibaba") == video.price(HAPPYWAN_MODEL, "720p", 5) == 0.5
    assert video.price(HAPPYWAN_MODEL, "720p", 3, "beatapi") is None and video.price(HAPPYWAN_MODEL, "720p", 3, "alibaba") == 0.3
    assert video.price(WAN3_MODEL, "720p", 5, "beatapi") is None
    for model, duration in ((HAPPYWAN_MODEL, 3), (HAPPYWAN_MODEL, 46), (WAN3_MODEL, 5)):
        with pytest.raises(Exception) as exc:
            video.validate_params(model, "720p", "16:9", duration, provider="beatapi")
        assert exc.value.status_code == 422


def test_text_task_payload_and_output_url_fallback(beat):
    beat.statuses = [task("succeeded", output={"url": VIDEO_URL})]
    assert generate() == FAKE_MP4
    assert beat.created == [{
        "model": HAPPYWAN_MODEL, "prompt": "A pier", "resolution": "720p", "duration": 5, "generate_audio": True, "aspect_ratio": "16:9",
    }]
    assert beat.headers[0]["Authorization"] == f"Bearer {KEY}" and beat.headers[0]["Idempotency-Key"]
    assert all(url.startswith(f"{API}/") and kw["follow_redirects"] is False for url, kw in beat.urls)


def test_first_frame_is_uploaded_and_sent_without_an_aspect_ratio(beat):
    assert generate(source_image_url=PNG_URL) == FAKE_MP4
    [sent] = beat.uploads
    assert sent["data"] == {"purpose": "input"} and sent["files"]["file"] == ("reference.png", PNG, "image/png")
    [payload] = beat.created
    assert payload["images"] == ["https://files.beatapi.io/in/1-reference.png"]
    assert "aspect_ratio" not in payload and "reference_images" not in payload


def test_reference_inputs_use_reference_fields_and_a_matching_extension(beat):
    jpeg = PNG_URL.replace("image/png", "image/jpeg")
    assert generate(source_image_urls=[PNG_URL, jpeg], source_videos=[(FAKE_MP4, "video/quicktime", "dance.mp4")]) == FAKE_MP4
    assert [u["files"]["file"][0] for u in beat.uploads] == ["reference.png", "reference.jpg", "dance.mov"]
    [payload] = beat.created
    assert len(payload["reference_images"]) == 2 and payload["reference_videos"][0].endswith("dance.mov")
    assert payload["aspect_ratio"] == "16:9" and "images" not in payload


def test_an_unsupported_picture_type_is_refused_before_anything_is_sent(beat):
    with pytest.raises(video.VideoError) as exc:
        generate(source_image_url=PNG_URL.replace("image/png", "image/gif"))
    assert exc.value.status == 409 and "PNG, JPEG and WebP" in exc.value.detail
    assert not beat.uploads and not beat.created


def test_a_refused_ratio_on_a_reference_video_is_retried_once_without_it(beat):
    refused = (400, {"error": {"code": "invalid_request", "message": "aspect_ratio must be omitted for video editing"}})
    beat.create_replies = [refused, (202, task("queued"))]
    assert generate(source_videos=[(FAKE_MP4, "video/mp4", "a.mp4")]) == FAKE_MP4
    first, second = beat.created
    assert first["aspect_ratio"] == "16:9" and "aspect_ratio" not in second
    assert beat.headers[0]["Idempotency-Key"] != beat.headers[1]["Idempotency-Key"]

    beat.created.clear()
    beat.create_replies = [refused]
    with pytest.raises(video.VideoError):
        generate(source_videos=[(FAKE_MP4, "video/mp4", "a.mp4")])
    assert len(beat.created) == 2


def test_other_refusals_and_failures_after_creation_are_not_resubmitted(beat):
    video_ref = [(FAKE_MP4, "video/mp4", "a.mp4")]
    beat.create_replies = [(400, {"error": {"message": "duration is out of range"}})]
    with pytest.raises(video.VideoError) as exc:
        generate(source_videos=video_ref)
    assert exc.value.detail == "duration is out of range" and len(beat.created) == 1

    beat.created.clear()
    beat.create_replies = [(202, task("queued"))]
    beat.statuses = [task("failed", error={"message": "aspect_ratio must be adaptive"})]
    with pytest.raises(video.VideoError):
        generate(source_videos=video_ref)
    assert len(beat.created) == 1


@pytest.mark.parametrize("status,expected", [(401, "API key"), (402, "Out of BeatAPI credits"), (403, "access to HappyWan"), (500, "boom …")])
def test_error_replies_are_readable_and_never_echo_the_key(beat, status, expected):
    beat.create_replies = [(status, {"error": {"code": "x", "message": f"boom {KEY}", "request_id": "r1"}})]
    with pytest.raises(video.VideoError) as exc:
        generate()
    assert exc.value.status == status and expected in exc.value.detail and KEY not in exc.value.detail


@pytest.mark.parametrize("final,expected", [
    (task("failed", error_code="task_cancelled"), "Video generation cancelled."),
    (task("failed", error={"code": "bad", "message": f"Upstream said {KEY}"}), "Upstream said …"),
    (task("expired"), "Video generation expired."),
    (task("succeeded", output={"video_url": VIDEO_URL}), "BeatAPI finished the video task without a video URL."),
])
def test_task_failures(beat, final, expected):
    beat.statuses = [final]
    with pytest.raises(video.VideoError) as exc:
        generate()
    assert exc.value.detail == expected


def test_a_timeout_cancels_the_task_and_names_it(beat, monkeypatch):
    monkeypatch.setattr(video, "BEATAPI_POLL_TIMEOUT", 0.0)
    beat.statuses = [task("processing")]
    with pytest.raises(video.VideoError) as exc:
        generate()
    assert exc.value.status == 504 and "task-1" in exc.value.detail and "billed" in exc.value.detail
    assert beat.cancelled == ["task-1"] and len(beat.created) == 1


def test_polling_waits_as_long_as_the_server_asks_and_stops_when_cancelled(beat, monkeypatch):
    waits: list[float] = []
    monkeypatch.setattr(video, "POLL_INTERVAL", 2.0)
    monkeypatch.setattr(time, "sleep", waits.append)
    beat.statuses = [task("queued", poll_after_seconds=7), task("processing"), task("succeeded", output={"url": VIDEO_URL})]
    assert generate() == FAKE_MP4
    assert waits == [7.0, 2.0]

    cancelled = threading.Event()
    beat.statuses = [task("queued", poll_after_seconds=30)]
    monkeypatch.setattr(cancelled, "wait", lambda timeout: True)
    assert generate(cancelled=cancelled) is None
    assert beat.cancelled == ["task-1"]


def test_chat_proposal_and_generation_use_beatapi_prices(api, beat):
    chat_id = chat_on(api, add_profile(api, VIDEO_ONLY_BODY))
    reply = post(api, chat_id, content="A pier at dawn", confirm_images=True)
    [offer] = events(reply)[-1][1]["messages"][-1]["proposed_videos"]
    assert (offer["provider"], offer["price"]) == ("beatapi", 0.353)

    url = f"/api/chats/{chat_id}/videos/{offer['id']}/generate"
    assert api.post(url, json={"price": 0.5}).status_code == 409  # the Alibaba price for the same clip
    done = api.post(url, json={"price": 0.353})
    assert done.status_code == 200, done.text
    assert done.json()["messages"][-1]["videos"][0]["model"] == HAPPYWAN_MODEL


def test_chat_profile_accepts_reference_pictures_and_videos(api, beat, monkeypatch):
    chat_id = chat_on(api, add_profile(api, CHAT_BODY))
    picture = seed_picture(chat_id)
    clip = upload(api, chat_id, FAKE_MP4, "video/mp4", "dance.mp4")
    assert clip.status_code == 201, clip.text

    proposed = api.post(f"/api/chats/{chat_id}/videos/propose", json={
        "seq": 1, "prompt": "Dance on the pier", "source_image": picture, "source_videos": [clip.json()["id"]],
    })
    assert proposed.status_code == 200, proposed.text
    [offer] = proposed.json()["messages"][-1]["proposed_videos"]
    done = api.post(f"/api/chats/{chat_id}/videos/{offer['id']}/generate", json={"price": offer["price"]})
    assert done.status_code == 200, done.text
    assert beat.created[-1]["reference_videos"] and beat.created[-1]["reference_images"]

    monkeypatch.setattr(providers, "open_stream", lambda *a, **kw: FakeStream(["Ok.\n\n[[video: Rain on the pier]]"]))
    reply = post(api, chat_id, content="make a clip", video=True, videos=[clip.json()["id"]], confirm_images=True)
    [offer] = events(reply)[-1][1]["messages"][-1]["proposed_videos"]
    assert offer["provider"] == "beatapi" and offer["source_videos"] == [clip.json()["id"]]


def test_a_passing_status_failure_does_not_lose_a_paid_task(monkeypatch):
    done = task("succeeded", output={"media": [{"url": VIDEO_URL}]})
    replies = [httpx2.ConnectError("reset"), httpx2.Response(503, json={}), httpx2.Response(429, json={}), httpx2.Response(200, json=done)]

    def fake_get(url, **kw):
        reply = replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return reply

    monkeypatch.setattr(providers, "ensure_public_url", lambda url: None)
    monkeypatch.setattr(httpx2, "get", fake_get)

    assert video_beatapi.poll_task(KEY, "task-1", "HappyWan", video.VideoError, poll_interval=0.0) == VIDEO_URL
    assert replies == []


def test_switching_a_video_only_provider_needs_that_providers_key(api, beat):
    created = api.post("/api/profiles", json=VIDEO_ONLY_BODY).json()["profiles"][-1]
    url = f"/api/profiles/{created['id']}"
    switch = {"video_provider": "alibaba", "video_workspace": "ws-eu1"}

    refused = api.patch(url, json=switch)
    accepted = api.patch(url, json=switch | {"alibaba_key": "test-alibaba-key"})

    assert refused.status_code == 422 and "Alibaba Cloud API key" in refused.json()["detail"]
    assert accepted.status_code == 200
    assert accepted.json()["profiles"][-1]["alibaba_configured"] is True


def test_a_lost_creation_reply_is_repeated_with_the_same_idempotency_key(beat, monkeypatch):
    send, keys = httpx2.post, []

    def flaky_post(url, **kw):
        keys.append(kw["headers"]["Idempotency-Key"])
        if len(keys) == 1:
            raise httpx2.ReadTimeout("no reply")
        if len(keys) == 2:
            return httpx2.Response(409, json={"error": {"code": "idempotency_conflict"}}, request=httpx2.Request("POST", url))
        return send(url, **kw)

    monkeypatch.setattr(httpx2, "post", flaky_post)
    monkeypatch.setattr(video_beatapi, "CREATE_RETRY_WAIT", 0.0)
    task_id = video_beatapi.create_task(KEY, HAPPYWAN_MODEL, "HappyWan", "a cat", "480p", "16:9", 5, True, video.VideoError)

    assert task_id == "task-1"
    assert len(keys) == 3 and len(set(keys)) == 1


def test_a_failed_download_is_retried_and_finally_names_the_link(beat, monkeypatch):
    calls = []

    def broken(url, key=None):
        calls.append(url)
        raise httpx2.ConnectError("reset")

    monkeypatch.setattr(video, "download_video", broken)
    with pytest.raises(video.VideoError) as err:
        video.generate_video(KEY, HAPPYWAN_MODEL, "a cat", "480p", "16:9", 5, True, provider="beatapi")

    assert len(calls) == 3 and len(beat.created) == 1
    assert VIDEO_URL in err.value.detail

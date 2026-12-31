"""Tests for BeatAPI Seedream pictures: prices, profiles and keys, task payloads, failures and timeouts. Every HTTP call is stubbed."""

import base64
import threading
from contextlib import contextmanager

import httpx2
import pytest
from conftest import FakeStream
from fake_upstream import PNG_B64
from test_illustrate import USER_IMG, events, post
from test_image_confirm import active_path
from test_scene import accept

from app import beatapi, illustration, image_beatapi, providers
from models import ImageData, Profile

API = beatapi.BEATAPI_URL
KEY = "test-beatapi-key"
IMAGE_URL = "https://media.beatapi.io/out/0.png"
STANDARD, BETA = "seedream-5.5", "seedream-5.5-beta"
IMAGE_ONLY = {"name": "BeatAPI Seedream", "base_url": "https://elsewhere.example/v1", "model": "ignored", "key": KEY,
              "image_only": True, "image_provider": "beatapi", "image_model": STANDARD, "image_size": "2K 16:9"}
VIDEO_ONLY = {"name": "BeatAPI", "base_url": API, "model": "x", "key": KEY, "video_only": True, "video_provider": "beatapi"}


def task(status: str, **extra) -> dict:
    return {"data": {"id": "task-1", "status": status, **extra}}


DONE = task("succeeded", output={"media": [{"url": IMAGE_URL}], "url": IMAGE_URL})


def failed(code: str, retryable: bool) -> dict:
    return task("failed", error_code=code, error_message=f"it was {code}", retryable=retryable)


class Beat:
    def __init__(self, monkeypatch):
        self.created, self.keys, self.uploads, self.cancelled = [], [], [], []
        self.replies: list = [(201, task("queued"))]
        self.statuses: list[dict] = [task("processing"), DONE]
        self.download = 200
        self.png = base64.b64decode(PNG_B64)
        monkeypatch.setattr(image_beatapi, "POLL_INTERVAL", 0.0)
        monkeypatch.setattr(beatapi, "CREATE_RETRY_WAIT", 0.0)
        monkeypatch.setattr(illustration.time, "sleep", lambda _: None)
        monkeypatch.setattr(providers, "ensure_public_url", lambda url: None)

        def take(items):
            return items.pop(0) if len(items) > 1 else items[0]

        def get(url, **kw):
            assert url == f"{API}/v1/tasks/task-1", url  # so no model catalog is ever asked for
            return httpx2.Response(200, json=take(self.statuses))

        def send(url, **kw):
            assert kw["headers"]["Authorization"] == f"Bearer {KEY}"
            if url == f"{API}/v1/files":
                self.uploads.append(kw["files"]["file"])
                return httpx2.Response(201, json={"data": {"url": f"https://files.beatapi.io/in/{len(self.uploads)}.png"}})
            if url == f"{API}/v1/tasks/task-1/cancel":
                self.cancelled.append(url)
                return httpx2.Response(200, json=task("cancelled"))
            assert url == f"{API}/v1/images/tasks", url
            self.created.append(kw["json"])
            self.keys.append(kw["headers"]["Idempotency-Key"])
            reply = take(self.replies)
            if isinstance(reply, Exception):
                raise reply
            return httpx2.Response(reply[0], json=reply[1])

        @contextmanager
        def stream(method, url, **kw):
            assert url == IMAGE_URL and "headers" not in kw
            yield httpx2.Response(self.download, content=self.png)

        monkeypatch.setattr(httpx2, "get", get)
        monkeypatch.setattr(httpx2, "post", send)
        monkeypatch.setattr(httpx2, "stream", stream)


@pytest.fixture
def beat(scene, monkeypatch, memory_keyring):
    return Beat(monkeypatch)


def profile(model=STANDARD, size="2K 16:9") -> Profile:
    return Profile(id="p", name="B", base_url=API, model=model, image_provider="beatapi", image_model=model, image_size=size)


def draw(sources=(), **kw):
    return image_beatapi.generate(KEY, profile(**kw), "a pier", list(sources))


def use(api, chat_id, body) -> dict:
    res = api.post("/api/profiles", json=body)
    assert res.status_code == 201, res.text
    saved = res.json()["profiles"][-1]
    assert api.put(f"/api/chats/{chat_id}/behavior", json={"profile_id": saved["id"]}).status_code == 200
    return saved


def last(response) -> dict:
    assert response.status_code == 200, response.text
    return events(response)[-1][1]["messages"][-1]


@pytest.mark.parametrize("model, resolution, references, usd", [
    (STANDARD, "1K", 0, 0.0149), (STANDARD, "1K", 10, 0.0719), (STANDARD, "1.5K", 4, 0.0377), (STANDARD, "2K", 0, 0.0264), (STANDARD, "2K", 10, 0.0834),
    (BETA, "1K", 0, 0.017), (BETA, "1.5K", 4, 0.025), (BETA, "2K", 10, 0.025), (BETA, "3K", 0, 0.06), (BETA, "3K", 10, 0.06),
])
def test_prices_match_the_published_table(model, resolution, references, usd):
    assert image_beatapi.price(model, f"{resolution} 21:9", references) == usd


def test_only_beta_has_3k_and_both_have_every_ratio():
    assert image_beatapi.price(STANDARD, "3K 1:1") is None
    assert {s.split()[1] for s in image_beatapi.sizes(STANDARD)} == {"auto", "1:1", "4:3", "3:4", "16:9", "9:16", "2:3", "3:2", "21:9"}
    assert len(image_beatapi.sizes(STANDARD)) == 27 and len(image_beatapi.sizes(BETA)) == 36


@pytest.mark.parametrize("model, size", [(STANDARD, "1.5K 21:9"), (BETA, "3K auto")])
def test_text_to_image_sends_only_the_documented_fields(beat, model, size):
    image = draw(model=model, size=size)
    assert isinstance(image, ImageData) and image.data == PNG_B64 and image.media_type == "image/png"
    resolution, ratio = size.split()
    assert beat.created == [{"model": model, "prompt": "a pier", "resolution": resolution, "aspect_ratio": ratio}] and not beat.uploads


def test_references_are_uploaded_and_sent_in_order(beat):
    source = f"data:image/png;base64,{PNG_B64}"
    draw([source, source])
    assert beat.created[0]["images"] == ["https://files.beatapi.io/in/1.png", "https://files.beatapi.io/in/2.png"]
    assert beat.uploads[0] == ("reference.png", beat.png, "image/png")


@pytest.mark.parametrize("answer, status", [
    (failed("content_policy_violation", False), 422), (failed("bad_request", False), 422),
    (failed("processing_failed", True), 503), (failed("task_cancelled", False), 502), (task("succeeded", output=None), 502),
])
def test_a_failed_task_gets_a_status_that_says_whether_to_repeat_it(beat, answer, status):
    beat.statuses = [answer]
    with pytest.raises(image_beatapi.BeatImageError) as err:
        draw()
    assert err.value.status == status and "video" not in err.value.detail.lower() and not err.value.billed


def test_a_timeout_cancels_the_task_and_says_it_may_be_billed(beat, monkeypatch):
    monkeypatch.setattr(image_beatapi, "POLL_TIMEOUT", 0.0)
    beat.statuses = [task("processing")]
    with pytest.raises(image_beatapi.BeatImageError, match="Image generation timed out .*still billed") as err:
        draw()
    assert err.value.status == 504 and len(beat.cancelled) == 1


def test_stop_cancels_the_task(beat):
    stop = threading.Event()
    beat.statuses = [task("processing")]
    threading.Timer(0.05, stop.set).start()
    assert image_beatapi.generate(KEY, profile(), "a pier", [], stop) is None
    assert len(beat.created) == 1 and len(beat.cancelled) == 1


def test_a_lost_creation_reply_never_creates_a_second_task(beat):
    beat.replies = [httpx2.ReadTimeout("no reply"), (409, {"error": {"code": "idempotency_conflict"}}), (201, task("queued"))]
    assert draw() is not None
    assert len(beat.keys) == 3 and len(set(beat.keys)) == 1


def test_a_card_is_priced_then_drawn_and_counted(api, scene, beat):
    saved = use(api, scene, IMAGE_ONLY)
    assert (saved["base_url"], saved["model"], saved["configured"], saved["beatapi_configured"], saved["modelark_configured"]) == (API, STANDARD, True, True, False)
    [offer] = last(post(api, scene, content="a pier", images=[USER_IMG, USER_IMG], confirm_images=True))["proposed_images"]
    assert (offer["price"], offer["reference_fee"], offer["size"], len(offer["sizes"])) == (0.0378, 0.0057, "2K 16:9", 27)
    assert not beat.created and not beat.uploads
    done = accept(api, scene, offer, size="1K 3:4", price=0.0263)
    assert done.status_code == 200, done.text
    [ref] = done.json()["messages"][-1]["images"]
    assert (ref["model"], ref["size"]) == (STANDARD, "1K 3:4") and len(beat.created[0]["images"]) == 2
    assert api.get(f"/api/chats/{scene}/visuals").json()["estimated_spend"] == 0.0263


def test_a_retryable_failure_is_repeated_once_and_a_refusal_is_kept(api, scene, beat):
    use(api, scene, IMAGE_ONLY)
    beat.statuses = [failed("processing_failed", True), DONE]
    assert last(post(api, scene, content="a pier"))["images"] and len(set(beat.keys)) == 2
    beat.statuses = [failed("content_policy_violation", False)]
    [failure] = last(post(api, scene, content="a pier"))["failed_images"]
    assert (failure["status"], failure["image_provider"]) == (422, "beatapi") and len(beat.created) == 3
    assert api.get(f"/api/chats/{scene}/visuals").json()["estimated_spend"] == 0.0264


def test_a_paid_picture_that_cannot_be_fetched_is_counted_and_keeps_its_link(api, scene, beat):
    use(api, scene, IMAGE_ONLY)
    beat.download = 500
    [failure] = last(post(api, scene, content="a pier"))["failed_images"]
    assert IMAGE_URL in failure["detail"] and failure["credits_refunded"] is False and len(beat.created) == 1
    assert api.get(f"/api/chats/{scene}/visuals").json()["estimated_spend"] == 0.0264


def test_a_timed_out_picture_counts_as_spent_and_is_not_repeated(api, scene, beat, monkeypatch):
    use(api, scene, IMAGE_ONLY)
    monkeypatch.setattr(image_beatapi, "POLL_TIMEOUT", 0.0)
    beat.statuses = [task("processing")]
    [failure] = last(post(api, scene, content="a pier"))["failed_images"]
    assert failure["status"] == 504 and len(beat.created) == 1
    assert api.get(f"/api/chats/{scene}/visuals").json()["estimated_spend"] == 0.0264


def test_an_images_only_profile_can_use_the_video_profiles_key(api, scene, beat):
    lender = api.post("/api/profiles", json=VIDEO_ONLY).json()["profiles"][-1]
    saved = use(api, scene, {k: v for k, v in IMAGE_ONLY.items() if k != "key"} | {"image_key_profile": lender["id"], "image_model": BETA})
    assert saved["configured"] and saved["last4"] is None
    assert last(post(api, scene, content="a pier"))["images"][0]["model"] == BETA
    api.delete(f"/api/profiles/{lender['id']}")
    gone = post(api, scene, content="a pier")
    assert gone.status_code == 409 and "BeatAPI API key" in gone.json()["detail"]


def test_a_chat_profile_draws_edits_and_shares_one_key_with_its_videos(api, scene, beat, monkeypatch):
    path = active_path(api)
    linked = {"image_provider": "beatapi", "image_model": BETA, "image_size": "1K 1:1", "video_provider": "beatapi"}
    missing = api.patch(path, json=linked)
    assert missing.status_code == 422 and "BeatAPI API key under Illustrations" in missing.text
    saved = api.patch(path, json=linked | {"beatapi_key": KEY})
    assert saved.status_code == 200, saved.text
    assert next(p for p in saved.json()["profiles"] if path.endswith(p["id"]))["profile_image_model"] == "seedream-v5-5"

    def reply(text):
        monkeypatch.setattr(providers, "open_stream", lambda *a, **kw: FakeStream([text]))
        beat.statuses = [DONE]
        return last(post(api, scene, content="please", illustrate=True))["images"][0]

    first = reply("[[image: a hat]]")
    changed = reply("[[image: edit #1: make it blue]]")
    assert changed["edit_of"] == first["id"] and len(beat.created[1]["images"]) == 1 and "images" not in beat.created[0]


@pytest.mark.parametrize("card_status", ["download", "timeout"])
def test_a_card_that_may_be_paid_for_is_replaced_by_its_failure(api, scene, beat, monkeypatch, card_status):
    use(api, scene, IMAGE_ONLY)
    [offer] = last(post(api, scene, content="a pier", confirm_images=True))["proposed_images"]
    if card_status == "download":
        beat.download = 500
    else:
        monkeypatch.setattr(image_beatapi, "POLL_TIMEOUT", 0.0)
        beat.statuses = [task("processing")]
    message = accept(api, scene, offer).json()["messages"][-1]
    assert not message["proposed_images"] and (IMAGE_URL if card_status == "download" else "task-1") in message["failed_images"][0]["detail"]


def test_a_refunded_failure_leaves_the_card(api, scene, beat):
    use(api, scene, IMAGE_ONLY)
    [offer] = last(post(api, scene, content="a pier", confirm_images=True))["proposed_images"]
    beat.statuses = [failed("content_policy_violation", False)]
    assert accept(api, scene, offer).status_code == 502
    assert api.get(f"/api/chats/{scene}").json()["messages"][-1]["proposed_images"] == [offer]


def test_a_venice_profile_without_an_image_model_can_switch_back(api, memory_keyring):
    body = {"name": "V", "base_url": "https://api.venice.ai/api/v1", "model": "m", "key": "chat", "image_provider": "beatapi",
            "image_model": BETA, "image_size": "3K 1:1", "beatapi_key": KEY}
    saved = api.post("/api/profiles", json=body).json()["profiles"][-1]
    back = api.patch(f"/api/profiles/{saved['id']}", json={"image_provider": "profile", "image_model": None})
    assert back.status_code == 200, back.text
    assert back.json()["profiles"][-1]["image_size"] == "1024x1024"


@pytest.mark.parametrize("change, message", [({"image_model": "seedream-9"}, "Seedream 5.5"), ({"image_size": "3K 1:1"}, "supports 1K, 1.5K, 2K")])
def test_a_model_or_resolution_beatapi_lacks_is_refused(api, beat, change, message):
    refused = api.post("/api/profiles", json=IMAGE_ONLY | change)
    assert refused.status_code == 422 and message in refused.text


def test_a_size_from_another_provider_becomes_the_default(api, scene, beat):
    assert use(api, scene, IMAGE_ONLY | {"image_size": "1024x1024"})["image_size"] == "1.5K 1:1"


def test_its_key_can_never_go_to_byteplus(api, scene, beat):
    saved = use(api, scene, IMAGE_ONLY)
    edited = api.patch(f"/api/profiles/{saved['id']}", json={"image_provider": "modelark", "name": "Pictures"})
    assert edited.json()["profiles"][-1] == saved | {"name": "Pictures"}
    borrower = {"name": "S", "base_url": "https://x.example/v1", "model": "m", "key": "chat", "image_provider": "modelark",
                "image_model": illustration.MODELARK_MODEL, "image_size": "1536x1536", "image_key_profile": saved["id"]}
    refused = api.post("/api/profiles", json=borrower)
    assert refused.status_code == 422 and "ModelArk API key" in refused.text

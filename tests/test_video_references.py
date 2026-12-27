"""Tests for Seedance reference video uploads and BytePlus ModelArk Files API integration."""

import threading
from contextlib import contextmanager

import httpx2
import pytest
from conftest import FakeStream
from test_illustrate import USER_IMG, events, post
from test_video import BODY as SEEDANCE_BODY
from test_video import FAKE_MP4, VIDEO_URL
from test_video_alibaba import VIDEO_ONLY_BODY as ALIBABA_BODY
from test_video_alibaba import StubAlibaba
from test_video_chat import CHAT_PROFILE

import images
from app import illustration, routes_videos, runtime, video, video_files
from models import SEEDANCE_FLASH_MODEL

FAKE_MOV = b"\x00\x00\x00\x14moov\x00\x00\x00\x08mvhd" + b"\x00" * 48


class StubModelArkWithFiles:
    def __init__(self):
        self.uploads: list[dict] = []
        self.file_polls: list[str] = []
        self.created: list[dict] = []
        self.task_polls: list[str] = []
        self.downloads: list[str] = []
        self.file_statuses: dict[str, list[dict]] = {}
        self.upload_status = 200
        self.upload_error_text = ""
        self.upload_initial_status = "processing"
        self.task_statuses: list[dict] = [
            {"id": "cgt-ref-1", "status": "running"},
            {"id": "cgt-ref-1", "status": "succeeded", "content": {"video_url": VIDEO_URL}},
        ]
        self.catalog_models = [
            {"id": SEEDANCE_FLASH_MODEL},
            {"id": illustration.MODELARK_MODEL},
        ]

    def install(self, monkeypatch):
        monkeypatch.setattr(video, "POLL_INTERVAL", 0.0)
        monkeypatch.setattr(video_files, "FILES_POLL_INTERVAL", 0.0)

        def fake_get(url, **kw):
            if url == f"{illustration.MODELARK_URL}/models":
                return httpx2.Response(200, json={"data": self.catalog_models}, request=httpx2.Request("GET", url))
            if url.startswith(f"{illustration.MODELARK_URL}/files/"):
                file_id = url.rsplit("/", 1)[-1]
                self.file_polls.append(file_id)
                queue = self.file_statuses.get(file_id)
                if queue:
                    payload = queue.pop(0) if len(queue) > 1 else queue[0]
                else:
                    payload = {"id": file_id, "status": "active", "download_url": f"https://ark-files.bytepluses.com/{file_id}.mp4"}
                return httpx2.Response(200, json=payload, request=httpx2.Request("GET", url))
            if url.startswith(f"{illustration.MODELARK_URL}/contents/generations/tasks/"):
                task_id = url.rsplit("/", 1)[-1]
                self.task_polls.append(task_id)
                payload = self.task_statuses.pop(0) if len(self.task_statuses) > 1 else self.task_statuses[0]
                return httpx2.Response(200, json=payload, request=httpx2.Request("GET", url))
            return httpx2.Response(404, request=httpx2.Request("GET", url))

        def fake_post(url, **kw):
            if url == f"{illustration.MODELARK_URL}/files":
                if self.upload_status >= 400:
                    return httpx2.Response(
                        self.upload_status,
                        text=self.upload_error_text or "upload failed",
                        request=httpx2.Request("POST", url),
                    )
                fid = f"file-ark-{len(self.uploads) + 1}"
                self.uploads.append({"data": kw.get("data"), "files": kw.get("files"), "headers": kw.get("headers")})
                self.file_statuses.setdefault(
                    fid,
                    [
                        {"id": fid, "status": "processing"},
                        {"id": fid, "status": "active", "download_url": f"https://ark-files.bytepluses.com/{fid}.mp4"},
                    ],
                )
                return httpx2.Response(
                    200,
                    json={"id": fid, "status": self.upload_initial_status},
                    request=httpx2.Request("POST", url),
                )
            if url == f"{illustration.MODELARK_URL}/contents/generations/tasks":
                self.created.append(kw["json"])
                return httpx2.Response(200, json={"id": "cgt-ref-1"}, request=httpx2.Request("POST", url))
            return httpx2.Response(404, request=httpx2.Request("POST", url))

        @contextmanager
        def fake_stream(method, url, **kw):
            self.downloads.append(url)
            yield httpx2.Response(200, content=FAKE_MP4, request=httpx2.Request(method, url))

        monkeypatch.setattr(httpx2, "get", fake_get)
        monkeypatch.setattr(httpx2, "post", fake_post)
        monkeypatch.setattr(httpx2, "stream", fake_stream)
        return self


@pytest.fixture
def ark_files(monkeypatch):
    return StubModelArkWithFiles().install(monkeypatch)


@pytest.fixture
def seedance_chat(api, ark_files):
    saved = api.post("/api/profiles", json=SEEDANCE_BODY)
    assert saved.status_code == 201, saved.text
    profile = saved.json()["profiles"][-1]
    chat_id = api.post("/api/chats").json()["id"]
    api.put(f"/api/chats/{chat_id}/behavior", json={"profile_id": profile["id"]})
    return chat_id, profile


def upload(api, chat_id: str, raw: bytes, content_type: str = "video/mp4", filename: str | None = None):
    headers = {"Content-Type": content_type}
    if filename is not None:
        headers["X-Filename"] = filename
    return api.post(f"/api/chats/{chat_id}/videos/upload", content=raw, headers=headers)


def last_messages(response):
    assert response.status_code == 200, response.text
    return events(response)[-1][1]["messages"]


def test_upload_endpoint_validates_format_magic_size_and_filename(api, seedance_chat, monkeypatch):
    chat_id, _ = seedance_chat

    ok_mp4 = upload(api, chat_id, FAKE_MP4, "video/mp4", "../folder/clip\x00name.mp4")
    assert ok_mp4.status_code == 201, ok_mp4.text
    mp4 = ok_mp4.json()
    assert mp4["media_type"] == "video/mp4" and mp4["bytes"] == len(FAKE_MP4) and mp4["filename"] == "clipname.mp4"
    assert (images.chat_dir(runtime.settings, chat_id) / f"{mp4['id']}.mp4").is_file()

    ok_mov = upload(api, chat_id, FAKE_MOV, "video/quicktime; charset=binary", "take-2.mov")
    assert ok_mov.status_code == 201, ok_mov.text
    mov = ok_mov.json()
    assert mov["media_type"] == "video/quicktime" and mov["bytes"] == len(FAKE_MOV) and mov["filename"] == "take-2.mov"
    assert (images.chat_dir(runtime.settings, chat_id) / f"{mov['id']}.mov").is_file()

    assert upload(api, chat_id, FAKE_MP4, "image/png").status_code == 422
    assert upload(api, chat_id, b"not-a-real-video-file", "video/mp4").status_code == 422
    assert upload(api, chat_id, b"", "video/mp4").status_code == 422

    monkeypatch.setattr(routes_videos, "MAX_UPLOADED_VIDEO_BYTES", 32)
    assert upload(api, chat_id, FAKE_MP4, "video/mp4").status_code == 413


def test_upload_endpoint_enforces_chat_ownership(signed_in, ark_files):
    try:
        alice = signed_in("alice_vid")
        bob = signed_in("bob_vid")
        chat_id = alice.post("/api/chats").json()["id"]
        # Before adding a ModelArk Seedance profile, upload is rejected with 409 (and Bob still gets 404).
        assert upload(bob, chat_id, FAKE_MP4).status_code == 404
        assert upload(alice, chat_id, FAKE_MP4).status_code == 409
        saved = alice.post("/api/profiles", json=SEEDANCE_BODY)
        assert saved.status_code == 201, saved.text
        profile_id = saved.json()["profiles"][-1]["id"]
        alice.put(f"/api/chats/{chat_id}/behavior", json={"profile_id": profile_id})
        assert upload(bob, chat_id, FAKE_MP4).status_code == 404
        assert upload(alice, chat_id, FAKE_MP4).status_code == 201
    finally:
        with runtime.db._tx() as conn:
            conn.execute("DELETE FROM users WHERE username IN ('alice_vid', 'bob_vid')")


def test_standalone_seedance_proposal_and_direct_modes_with_reference_videos(api, seedance_chat, ark_files):
    chat_id, _ = seedance_chat
    v1 = upload(api, chat_id, FAKE_MP4, "video/mp4", "a.mp4").json()
    v2 = upload(api, chat_id, FAKE_MOV, "video/quicktime", "b.mov").json()

    # Proposal card mode with 2 reference videos (MP4 + MOV).
    msgs = last_messages(post(api, chat_id, content="Blend the motion of both clips", videos=[v1["id"], v2["id"]], confirm_images=True))
    user_msg, asst_msg = msgs[-2], msgs[-1]
    assert [v["id"] for v in user_msg["videos"]] == [v1["id"], v2["id"]]
    assert [v["media_type"] for v in user_msg["videos"]] == ["video/mp4", "video/quicktime"]
    [offer] = asst_msg["proposed_videos"]
    assert offer["source_videos"] == [v1["id"], v2["id"]]
    assert not ark_files.uploads and not ark_files.created

    # Uploaded videos stored on user message are servable with their real media_type.
    fetched_mov = api.get(f"/api/chats/{chat_id}/videos/{v2['id']}")
    assert fetched_mov.status_code == 200 and fetched_mov.headers["content-type"] == "video/quicktime" and fetched_mov.content == FAKE_MOV

    gen = api.post(f"/api/chats/{chat_id}/videos/{offer['id']}/generate", json={"price": offer["price"]})
    assert gen.status_code == 200, gen.text
    generated = gen.json()["messages"][-1]["videos"][0]
    assert generated["source_videos"] == [v1["id"], v2["id"]]
    assert len(ark_files.uploads) == 2
    assert ark_files.uploads[0]["data"] == {"purpose": "agent"}
    assert ark_files.uploads[0]["files"]["file"][1] == FAKE_MP4 and ark_files.uploads[0]["files"]["file"][2] == "video/mp4"
    assert ark_files.uploads[1]["files"]["file"][1] == FAKE_MOV and ark_files.uploads[1]["files"]["file"][2] == "video/quicktime"
    assert ark_files.file_polls == ["file-ark-1", "file-ark-1", "file-ark-2", "file-ark-2"]
    assert ark_files.created[-1]["content"] == [
        {"type": "text", "text": "Blend the motion of both clips"},
        {"type": "video_url", "role": "reference_video", "video_url": {"url": "https://ark-files.bytepluses.com/file-ark-1.mp4"}},
        {"type": "video_url", "role": "reference_video", "video_url": {"url": "https://ark-files.bytepluses.com/file-ark-2.mp4"}},
    ]

    # Direct mode with 1 reference video.
    ark_files.uploads.clear()
    ark_files.file_polls.clear()
    ark_files.task_statuses = [{"id": "cgt-ref-2", "status": "succeeded", "content": {"video_url": VIDEO_URL}}]
    v3 = upload(api, chat_id, FAKE_MP4, "video/mp4").json()
    direct_msgs = last_messages(post(api, chat_id, content="Continue the shot", videos=[v3["id"]], confirm_images=False))
    assert [v["id"] for v in direct_msgs[-2]["videos"]] == [v3["id"]]
    assert direct_msgs[-1]["videos"][0]["source_videos"] == [v3["id"]]
    assert ark_files.created[-1]["content"] == [
        {"type": "text", "text": "Continue the shot"},
        {"type": "video_url", "role": "reference_video", "video_url": {"url": "https://ark-files.bytepluses.com/file-ark-1.mp4"}},
    ]

    # Missing reference video ID returns 404.
    assert post(api, chat_id, content="Missing", videos=["a" * 32], confirm_images=True).status_code == 404


def test_redo_propose_preserves_source_videos_and_rejects_unknown_ids(api, seedance_chat, ark_files):
    chat_id, _ = seedance_chat
    v1 = upload(api, chat_id, FAKE_MP4).json()
    last_messages(post(api, chat_id, content="First take", videos=[v1["id"]], confirm_images=True))

    redone = api.post(
        f"/api/chats/{chat_id}/videos/propose",
        json={"seq": 1, "prompt": "Second take with moonlight", "source_videos": [v1["id"], v1["id"]]},
    )
    assert redone.status_code == 200, redone.text
    offers = redone.json()["messages"][1]["proposed_videos"]
    assert offers[-1]["prompt"] == "Second take with moonlight" and offers[-1]["source_videos"] == [v1["id"]]

    missing = api.post(f"/api/chats/{chat_id}/videos/propose", json={"seq": 1, "prompt": "Nope", "source_videos": ["f" * 32]})
    assert missing.status_code == 404


def test_alibaba_rejects_reference_videos_on_send_propose_and_generate(api, ark_files, monkeypatch):
    seedance = api.post("/api/profiles", json=SEEDANCE_BODY).json()["profiles"][-1]
    ali_prof = api.post("/api/profiles", json=ALIBABA_BODY).json()["profiles"][-1]
    chat_id = api.post("/api/chats").json()["id"]
    api.put(f"/api/chats/{chat_id}/behavior", json={"profile_id": seedance["id"]})
    v1 = upload(api, chat_id, FAKE_MP4).json()

    # On Alibaba video_only: upload refuses with 409, send_message refuses videos and images with 422, propose refuses with 409.
    api.put(f"/api/chats/{chat_id}/behavior", json={"profile_id": ali_prof["id"]})
    assert upload(api, chat_id, FAKE_MP4).status_code == 409
    assert post(api, chat_id, content="Use clip", videos=[v1["id"]], confirm_images=True).status_code == 422
    assert post(api, chat_id, content="Use photo", images=[USER_IMG], confirm_images=True).status_code == 422

    # Create a Seedance proposal with source_videos, then switch chat to Alibaba and try generate & propose.
    api.put(f"/api/chats/{chat_id}/behavior", json={"profile_id": seedance["id"]})
    [offer] = last_messages(post(api, chat_id, content="Use clip", videos=[v1["id"]], confirm_images=True))[-1]["proposed_videos"]
    assert offer["source_videos"] == [v1["id"]]

    StubAlibaba().install(monkeypatch)
    api.put(f"/api/chats/{chat_id}/behavior", json={"profile_id": ali_prof["id"]})
    gen = api.post(
        f"/api/chats/{chat_id}/videos/{offer['id']}/generate",
        json={"price": 0.5, "model": ALIBABA_BODY["video_model"], "resolution": "720p", "ratio": "16:9", "duration": 5, "audio": True},
    )
    assert gen.status_code == 409
    assert api.post(f"/api/chats/{chat_id}/videos/propose", json={"seq": 1, "prompt": "Redo", "source_videos": [v1["id"]]}).status_code == 409

    with pytest.raises(video.VideoError) as exc:
        video.generate_video(
            "ali-key", ALIBABA_BODY["video_model"], "prompt", "720p", "16:9", 5, True,
            source_videos=[(FAKE_MP4, "video/mp4", "a.mp4")], provider="alibaba", base_url="https://ws.eu-central-1.maas.aliyuncs.com",
        )
    assert exc.value.status == 409


def test_chat_mode_attaches_reference_videos_to_user_message_and_proposal(api, ark_files, fake_client):
    fake_client.with_options = lambda **kw: fake_client
    saved = api.post("/api/profiles", json=CHAT_PROFILE)
    assert saved.status_code == 201, saved.text
    profile = saved.json()["profiles"][-1]
    chat_id = api.post("/api/chats").json()["id"]
    api.put(f"/api/chats/{chat_id}/behavior", json={"profile_id": profile["id"]})

    v1 = upload(api, chat_id, FAKE_MP4, "video/mp4", "ref.mp4").json()

    # Refused when video toggle is off.
    assert post(api, chat_id, content="Use this clip", videos=[v1["id"]], video=False).status_code == 422

    # Attached to user message and ProposedVideo when video=True in confirm mode.
    fake_client.chat.completions.create = lambda **kw: FakeStream(["Got it.\n\n[[video: Slow dolly shot matching the reference clip.]]"])
    msgs = last_messages(post(api, chat_id, content="Match this style", videos=[v1["id"]], video=True, confirm_images=True))
    assert [v["id"] for v in msgs[-2]["videos"]] == [v1["id"]]
    [offer] = msgs[-1]["proposed_videos"]
    assert offer["source_videos"] == [v1["id"]]

    # Direct mode in chat also uploads and preserves source_videos on generated VideoRef.
    msgs_direct = last_messages(post(api, chat_id, content="Generate now", videos=[v1["id"]], video=True, confirm_images=False))
    assert [v["id"] for v in msgs_direct[-2]["videos"]] == [v1["id"]]
    assert msgs_direct[-1]["videos"][0]["source_videos"] == [v1["id"]]
    assert ark_files.created[-1]["content"][-1] == {
        "type": "video_url",
        "role": "reference_video",
        "video_url": {"url": "https://ark-files.bytepluses.com/file-ark-1.mp4"},
    }


def test_files_api_redacts_key_handles_failure_and_cancellation(ark_files):
    secret = "ark-super-secret-9999"
    ark_files.upload_status = 500
    ark_files.upload_error_text = f"Internal failure for Bearer {secret}"
    with pytest.raises(video.VideoError) as exc:
        video_files.upload_reference_video(secret, FAKE_MP4, "video/mp4", "clip.mp4")
    assert exc.value.status == 500 and secret not in exc.value.detail

    ark_files.upload_status = 200
    ark_files.file_statuses["file-ark-1"] = [{"id": "file-ark-1", "status": "failed", "error": {"message": f"Bad codec {secret}"}}]
    with pytest.raises(video.VideoError) as failed:
        video_files.upload_reference_video(secret, FAKE_MP4, "video/mp4", "clip.mp4")
    assert failed.value.status == 502 and "Bad codec" in failed.value.detail and secret not in failed.value.detail

    cancelled = threading.Event()
    cancelled.set()
    assert video_files.upload_reference_video(secret, FAKE_MP4, "video/mp4", "clip.mp4", cancelled=cancelled) is None


def test_seedance_combines_reference_images_and_reference_video_as_omni_references(api, seedance_chat, ark_files):
    chat_id, _ = seedance_chat
    v1 = upload(api, chat_id, FAKE_MP4, "video/mp4", "dance.mp4").json()
    img_url = f"data:{USER_IMG['media_type']};base64,{USER_IMG['data']}"

    msgs = last_messages(
        post(api, chat_id, content="Use character from images and motion from video", images=[USER_IMG, USER_IMG], videos=[v1["id"]], confirm_images=True)
    )
    img_ids = [i["id"] for i in msgs[-2]["images"]]
    assert len(img_ids) == 2 and [v["id"] for v in msgs[-2]["videos"]] == [v1["id"]]
    [offer] = msgs[-1]["proposed_videos"]
    assert offer["source_images"] == img_ids and offer["source_videos"] == [v1["id"]]

    gen = api.post(
        f"/api/chats/{chat_id}/videos/{offer['id']}/generate",
        json={"price": offer["price"], "model": SEEDANCE_FLASH_MODEL, "resolution": "720p", "ratio": "9:16", "duration": 5, "audio": True},
    )
    assert gen.status_code == 200, gen.text
    task = ark_files.created[-1]
    assert task["ratio"] == "9:16"
    assert task["content"] == [
        {"type": "text", "text": "Use character from images and motion from video"},
        {"type": "image_url", "role": "reference_image", "image_url": {"url": img_url}},
        {"type": "image_url", "role": "reference_image", "image_url": {"url": img_url}},
        {"type": "video_url", "role": "reference_video", "video_url": {"url": "https://ark-files.bytepluses.com/file-ark-1.mp4"}},
    ]
    saved_vid = gen.json()["messages"][-1]["videos"][0]
    assert saved_vid["source_images"] == img_ids and saved_vid["source_videos"] == [v1["id"]]


def test_seedance_video_editing_retries_with_adaptive_ratio_and_auto_duration(api, seedance_chat, ark_files):
    chat_id, _ = seedance_chat
    v1 = upload(api, chat_id, FAKE_MP4, "video/mp4", "dance.mp4").json()
    ark_files.task_statuses = [
        {
            "id": "cgt-ref-1",
            "status": "failed",
            "error": {"message": "The parameters `ratio` and `duration` specified in the request are not valid. Seedance identified your task as video editing based on your prompt."},
        },
        {"id": "cgt-ref-1", "status": "succeeded", "content": {"video_url": VIDEO_URL}},
    ]
    [offer] = last_messages(post(api, chat_id, content="Edit the jacket color to red", videos=[v1["id"]], confirm_images=True))[-1]["proposed_videos"]
    gen = api.post(
        f"/api/chats/{chat_id}/videos/{offer['id']}/generate",
        json={"price": offer["price"], "model": SEEDANCE_FLASH_MODEL, "resolution": "720p", "ratio": "9:16", "duration": 5, "audio": True},
    )
    assert gen.status_code == 200, gen.text
    # Uploaded only once; retried task with ratio="adaptive" and duration=-1.
    assert len(ark_files.uploads) == 1
    assert len(ark_files.created) == 2
    assert (ark_files.created[0]["ratio"], ark_files.created[0]["duration"]) == ("9:16", 5)
    assert (ark_files.created[1]["ratio"], ark_files.created[1]["duration"]) == ("adaptive", -1)

import uuid
from datetime import datetime, timedelta, timezone

import pytest
import server
from app import auth, runtime
from conftest import ORIGIN
from fastapi.testclient import TestClient
from models import ImageRef, Message, UserView, VideoRef

A, B = "a" * 32, "b" * 32
T0 = datetime(2026, 5, 1, 12, 0, tzinfo=timezone.utc)


@pytest.fixture
def alice():
    server.app.dependency_overrides[auth.current_user] = lambda: UserView(id=A, username="alice", is_admin=False)
    yield TestClient(server.app, base_url=ORIGIN)
    server.app.dependency_overrides.pop(auth.current_user, None)


def picture(prompt: str | None = None, created: datetime | None = None, model: str | None = None) -> ImageRef:
    return ImageRef(id=uuid.uuid4().hex, media_type="image/png", prompt=prompt, created=created, model=model)


def clip(prompt: str | None = None, created: datetime | None = None, duration: int | None = 5) -> VideoRef:
    return VideoRef(id=uuid.uuid4().hex, prompt=prompt, created=created, duration=duration)


def chat_with(owner: str, title: str, *messages: Message, archived: bool = False) -> str:
    chat_id = runtime.db.create_chat(None, owner=owner).id
    runtime.db.rename(chat_id, title, owner=owner)
    runtime.db.append_messages(chat_id, list(messages), owner=owner)
    if archived:
        runtime.db.set_archived(chat_id, True, owner=owner)
    return chat_id


def test_empty_gallery(alice):
    res = alice.get("/api/media")
    assert res.status_code == 200
    assert res.json() == {"items": [], "total": 0, "images": 0, "videos": 0, "has_more": False}


def test_lists_creations_and_uploads_across_chats_scoped_to_owner(alice):
    upload = picture(prompt=None, created=T0)
    gen_img = picture(prompt="Rainy harbour pier", created=T0 + timedelta(minutes=5), model="seedream")
    gen_vid = clip(prompt="Lantern swaying in fog", created=T0 + timedelta(minutes=10), duration=6)
    arch_img = picture(prompt="Old castle", created=T0 - timedelta(days=1))

    c1 = chat_with(
        A,
        "Harbour story",
        Message(role="user", content="Reference", created=T0, images=[upload]),
        Message(role="assistant", content="Done", created=T0 + timedelta(minutes=5), images=[gen_img], videos=[gen_vid]),
    )
    c2 = chat_with(
        A,
        "Archived tale",
        Message(role="assistant", content="Castle", created=T0 - timedelta(days=1), images=[arch_img]),
        archived=True,
    )
    # Another user's media must never appear.
    chat_with(B, "Secret chat", Message(role="assistant", content="Hi", created=T0 + timedelta(hours=1), images=[picture("Secret")]))

    page = alice.get("/api/media").json()
    assert page["total"] == 4
    assert page["images"] == 3
    assert page["videos"] == 1
    assert page["has_more"] is False
    assert [item["id"] for item in page["items"]] == [gen_vid.id, gen_img.id, upload.id, arch_img.id]

    assert page["items"][0]["chat_id"] == c1
    assert page["items"][0]["chat_title"] == "Harbour story"
    assert page["items"][0]["message_index"] == 1
    assert page["items"][0]["kind"] == "video"
    assert page["items"][0]["duration"] == 6

    assert page["items"][2]["role"] == "user"
    assert page["items"][2]["message_index"] == 0

    assert page["items"][3]["chat_id"] == c2
    assert page["items"][3]["archived"] is True


def test_filters_sorts_searches_and_paginates(alice):
    img1 = picture(prompt="Sunlit lighthouse", created=T0)
    img2 = picture(prompt="Stormy lighthouse", created=T0 + timedelta(minutes=1))
    vid1 = clip(prompt="Quiet harbour", created=T0 + timedelta(minutes=2))

    chat_with(
        A,
        "Coastline",
        Message(role="assistant", content="a", created=T0, images=[img1, img2], videos=[vid1]),
    )

    oldest = alice.get("/api/media?sort=oldest").json()
    assert [item["id"] for item in oldest["items"]] == [img1.id, img2.id, vid1.id]

    only_videos = alice.get("/api/media?kind=video").json()
    assert only_videos["total"] == 1
    assert only_videos["images"] == 2
    assert only_videos["videos"] == 1
    assert [item["id"] for item in only_videos["items"]] == [vid1.id]

    searched = alice.get("/api/media?q=LIGHTHOUSE").json()
    assert searched["total"] == 2
    assert searched["images"] == 2
    assert searched["videos"] == 0
    assert [item["id"] for item in searched["items"]] == [img2.id, img1.id]

    by_chat = alice.get("/api/media?q=coast").json()
    assert by_chat["total"] == 3

    p1 = alice.get("/api/media?limit=2&offset=0").json()
    assert [item["id"] for item in p1["items"]] == [vid1.id, img2.id]
    assert p1["has_more"] is True

    p2 = alice.get("/api/media?limit=2&offset=2").json()
    assert [item["id"] for item in p2["items"]] == [img1.id]
    assert p2["has_more"] is False


def test_deleting_chat_removes_its_media(alice):
    c1 = chat_with(A, "First", Message(role="assistant", content="x", created=T0, images=[picture("one")]))
    chat_with(A, "Second", Message(role="assistant", content="y", created=T0 + timedelta(minutes=1), videos=[clip("two")]))

    runtime.db.delete_chat(c1, owner=A)
    page = alice.get("/api/media").json()
    assert page["total"] == 1
    assert page["images"] == 0
    assert page["videos"] == 1

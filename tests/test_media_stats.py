import uuid

import pytest
import server
from app import auth, runtime
from conftest import ORIGIN
from fastapi.testclient import TestClient
from models import ImageRef, Message, UserView, VideoRef

A, B = "a" * 32, "b" * 32


@pytest.fixture
def alice():
    server.app.dependency_overrides[auth.current_user] = lambda: UserView(id=A, username="alice", is_admin=False)
    yield TestClient(server.app, base_url=ORIGIN)
    server.app.dependency_overrides.pop(auth.current_user, None)


def picture() -> ImageRef:
    return ImageRef(id=uuid.uuid4().hex, media_type="image/png")


def clip() -> VideoRef:
    return VideoRef(id=uuid.uuid4().hex)


def chat_with(owner: str, *messages: Message) -> str:
    chat_id = runtime.db.create_chat(None, owner=owner).id
    runtime.db.append_messages(chat_id, list(messages), owner=owner)
    return chat_id


def reply(**media) -> Message:
    return Message(role="assistant", content="x", **media)


def test_no_chats_counts_zero(alice):
    assert alice.get("/api/media/stats").json() == {"images": 0, "videos": 0}


def test_counts_replies_in_every_chat_but_not_uploads_or_other_users(alice):
    chat_with(A, Message(role="user", content="x", images=[picture()], videos=[clip()]), reply(images=[picture(), picture()]))
    chat_with(A, reply(images=[picture()], videos=[clip()]), reply())
    chat_with(B, reply(images=[picture()], videos=[clip()]))

    # None of these files exist on disk, so this also shows that expired files still count.
    assert alice.get("/api/media/stats").json() == {"images": 3, "videos": 1}


def test_deleting_a_chat_lowers_the_totals(alice):
    chat_id = chat_with(A, reply(images=[picture()]))
    chat_with(A, reply(videos=[clip()]))
    runtime.db.delete_chat(chat_id, owner=A)

    assert alice.get("/api/media/stats").json() == {"images": 0, "videos": 1}

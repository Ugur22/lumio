"""Deleting a stored picture or video from its chat: the record, its marker and its file go, everything else stays."""

import uuid
from pathlib import Path

import pytest
from fake_upstream import IMAGE_REQUESTS, RECEIVED
from test_brainstorm import answer, draw, offered
from test_picture_edits import agent  # noqa: F401

import images
from app import runtime, story
from models import FailedImage, FailedVideo, ImageData, ImageRef, Message, ProposedImage, ProposedVideo, VideoRef

ME, OTHER = "local", "b" * 32
KINDS = ["images", "videos"]


@pytest.fixture
def chat(api):
    return api.post("/api/chats").json()["id"]


def stored(chat_id: str, kind: str) -> ImageRef | VideoRef:
    if kind == "images":
        return images.save_images(runtime.settings, chat_id, [ImageData(media_type="image/png", data="iVBORw0KGgo=")])[0]
    return images.save_video(runtime.settings, chat_id, b"\x00\x00\x00\x18ftypmp42")


def marker(kind: str, ref_id: str) -> str:
    return f"[[{'img' if kind == 'images' else 'vid'}:{ref_id}]]"


def path_of(chat_id: str, ref: ImageRef | VideoRef) -> Path:
    return (images.image_path if isinstance(ref, ImageRef) else images.video_path)(runtime.settings, chat_id, ref)


def say(chat_id: str, *messages: Message, owner: str = ME) -> None:
    runtime.db.append_messages(chat_id, list(messages), owner=owner)


def reply(kind: str, *refs, text: str = "Here it is.") -> Message:
    return Message(role="assistant", content="\n\n".join([text, *(marker(kind, r.id) for r in refs)]).strip(), **{kind: list(refs)})


def delete(api, chat_id: str, kind: str, media_id: str):
    return api.delete(f"/api/chats/{chat_id}/{kind}/{media_id}")


def next_turn(api, chat_id: str, calls) -> list[dict]:
    """Sends a message and returns what reached the model."""
    res = api.post(f"/api/chats/{chat_id}/messages", json={"content": "go on"})
    assert res.status_code == 200 and "event: done" in res.text, res.text
    return calls[-1]


@pytest.mark.parametrize("kind", KINDS)
def test_the_record_marker_and_file_go_and_the_rest_stays(api, chat, calls, kind):
    gone, kept = stored(chat, kind), stored(chat, kind)
    say(chat, Message(role="user", content="draw"), reply(kind, gone, kept), Message(role="user", content="thanks"), reply(kind, text="Sure."))
    before = api.get(f"/api/chats/{chat}").json()

    res = delete(api, chat, kind, gone.id)

    assert res.status_code == 200, res.text
    after = res.json()
    assert after == api.get(f"/api/chats/{chat}").json()
    assert [r["id"] for r in after["messages"][1][kind]] == [kept.id]
    assert gone.id not in after["messages"][1]["content"] and marker(kind, kept.id) in after["messages"][1]["content"]
    assert [after["messages"][i] for i in (0, 2, 3)] == [before["messages"][i] for i in (0, 2, 3)]
    assert after["updated"] == before["updated"]  # tidying the gallery does not reorder the chat list
    assert not path_of(chat, gone).exists() and path_of(chat, kept).exists()
    assert api.get(f"/api/chats/{chat}/{kind}/{gone.id}").status_code == 404
    assert [i["id"] for i in api.get("/api/media").json()["items"]] == [kept.id]
    assert next_turn(api, chat, calls)[-1]["content"] == "go on"


@pytest.mark.parametrize("kind", KINDS)
def test_another_owners_media_answers_404_and_stays(api, kind):
    theirs = runtime.db.create_chat(None, owner=OTHER).id
    ref = stored(theirs, kind)
    say(theirs, reply(kind, ref), owner=OTHER)

    res = delete(api, theirs, kind, ref.id)

    assert (res.status_code, res.json()) == (404, {"detail": "Chat not found"})
    assert path_of(theirs, ref).exists()
    assert getattr(runtime.db.get_chat(theirs, owner=OTHER).messages[0], kind) == [ref]


@pytest.mark.parametrize("kind", KINDS)
def test_media_of_another_chat_answers_404_and_stays(api, chat, kind):
    elsewhere = api.post("/api/chats").json()["id"]
    ref = stored(elsewhere, kind)
    say(elsewhere, reply(kind, ref))

    assert delete(api, chat, kind, ref.id).status_code == 404
    assert path_of(elsewhere, ref).exists()


@pytest.mark.parametrize("kind", KINDS)
def test_a_second_delete_answers_404(api, chat, kind):
    ref = stored(chat, kind)
    say(chat, reply(kind, ref))

    assert delete(api, chat, kind, ref.id).status_code == 200
    assert delete(api, chat, kind, ref.id).status_code == 404


@pytest.mark.parametrize("kind", KINDS)
def test_a_busy_chat_answers_409_and_keeps_everything(api, chat, monkeypatch, kind):
    monkeypatch.setattr(runtime.db, "acquire_wait", 0.0)
    ref = stored(chat, kind)
    say(chat, reply(kind, ref))
    lease = runtime.db.acquire(chat, owner=ME)
    try:
        assert delete(api, chat, kind, ref.id).status_code == 409
    finally:
        lease.release()

    assert path_of(chat, ref).exists() and marker(kind, ref.id) in api.get(f"/api/chats/{chat}").json()["messages"][0]["content"]
    assert delete(api, chat, kind, ref.id).status_code == 200  # the refusal left no lease behind


@pytest.mark.parametrize("kind", KINDS)
def test_an_expired_file_is_not_an_error(api, chat, kind):
    ref = stored(chat, kind)
    say(chat, reply(kind, ref))
    images.delete_chat_images(runtime.settings, chat)

    res = delete(api, chat, kind, ref.id)

    assert res.status_code == 200 and res.json()["messages"][0][kind] == []


@pytest.mark.parametrize("kind", KINDS)
def test_a_file_that_cannot_be_removed_still_counts_as_deleted(api, chat, monkeypatch, kind):
    ref = stored(chat, kind)
    say(chat, reply(kind, ref))

    refused = []

    def refuse(self, missing_ok=False):
        refused.append(self)
        raise PermissionError(self)

    monkeypatch.setattr(Path, "unlink", refuse)
    assert delete(api, chat, kind, ref.id).status_code == 200
    monkeypatch.undo()
    assert path_of(chat, ref) in refused
    assert api.get(f"/api/chats/{chat}").json()["messages"][0][kind] == []


@pytest.mark.parametrize("kind", KINDS)
def test_the_same_id_goes_from_every_message(api, chat, kind):
    ref = stored(chat, kind)
    say(chat, Message(role="user", content="use this", **{kind: [ref]}), reply(kind, ref), Message(role="assistant", content=f"Again {marker(kind, ref.id)}"))

    messages = delete(api, chat, kind, ref.id).json()["messages"]

    assert [m[kind] for m in messages] == [[], [], []]
    assert [m["content"] for m in messages] == ["use this", "Here it is.", "Again"]


@pytest.mark.parametrize("kind", KINDS)
def test_an_upload_sent_without_text_can_go_and_no_empty_message_is_sent(api, chat, calls, kind):
    ref = stored(chat, kind)
    say(chat, Message(role="user", content="", **{kind: [ref]}), Message(role="assistant", content="Nice."))

    [upload, _] = delete(api, chat, kind, ref.id).json()["messages"]

    assert upload["role"] == "user" and upload["content"] == "" and upload[kind] == []
    sent = next_turn(api, chat, calls)
    assert [(m["role"], m["content"]) for m in sent[1:]] == [("user", story.ATTACHMENT_DELETED), ("assistant", "Nice."), ("user", "go on")]


def test_a_picture_deleted_beside_a_video_leaves_no_empty_message(api, chat, calls):
    picture, clip = stored(chat, "images"), stored(chat, "videos")
    say(chat, Message(role="user", content="", images=[picture], videos=[clip]), Message(role="assistant", content="Nice."))

    assert delete(api, chat, "images", picture.id).status_code == 200

    assert [m["content"] for m in next_turn(api, chat, calls)[1:]] == [story.VIDEO_ATTACHED, "Nice.", "go on"]


def test_the_rest_of_the_text_keeps_its_indentation(api, chat):
    ref = stored(chat, "images")
    say(chat, Message(role="assistant", content=f"{marker('images', ref.id)}\n\n    code()\n\nDone.", images=[ref]))

    assert delete(api, chat, "images", ref.id).json()["messages"][0]["content"] == "    code()\n\nDone."


@pytest.mark.parametrize("kind", KINDS)
def test_a_message_that_was_only_the_picture_stays_in_place(api, chat, calls, kind):
    ref = stored(chat, kind)
    say(chat, Message(role="user", content="draw"), reply(kind, ref, text=""), Message(role="user", content="and?"), Message(role="assistant", content="Done."))

    messages = delete(api, chat, kind, ref.id).json()["messages"]

    assert [m["content"] for m in messages] == ["draw", "", "and?", "Done."]
    # Like any blank reply, it is left out of what the model gets, together with the question it answered.
    assert [m["content"] for m in next_turn(api, chat, calls)[1:]] == ["and?", "Done.", "go on"]


def test_an_edit_outlives_the_picture_it_was_made_from(api, scene, agent):  # noqa: F811
    source = agent("[[image: a man in a red hat]]")["images"][0]
    edit = agent("[[image: edit #1: make the hat blue]]")["images"][0]

    assert delete(api, scene, "images", source["id"]).status_code == 200

    assert api.get(f"/api/chats/{scene}/images/{edit['id']}").status_code == 200
    [item] = api.get("/api/media").json()["items"]
    assert (item["id"], item["edit_of"]) == (edit["id"], source["id"])
    again = agent("[[image: edit #1: add rain]]")["images"][0]
    assert "#1 (latest): make the hat blue" in agent.seen[-1][-1]["content"]
    assert again["edit_of"] == edit["id"] and "image" in IMAGE_REQUESTS[-1]
    # Redoing the edit needs the deleted picture, so it says so instead of drawing something else.
    redo = api.post(f"/api/chats/{scene}/scene", json={"seq": 3, "prompt": edit["prompt"]})
    assert redo.status_code == 404 and "no longer in this chat" in redo.json()["detail"]


def test_a_video_outlives_the_picture_it_was_made_from(api, chat, calls):
    picture = stored(chat, "images")
    clip = stored(chat, "videos").model_copy(update={"source_image": picture.id, "source_images": [picture.id]})
    say(chat, Message(role="user", content="animate"), reply("images", picture), Message(role="user", content="go"), reply("videos", clip))

    messages = delete(api, chat, "images", picture.id).json()["messages"]

    assert messages[3]["videos"][0]["source_images"] == [picture.id]
    assert api.get(f"/api/chats/{chat}/videos/{clip.id}").status_code == 200
    next_turn(api, chat, calls)


def test_waiting_and_failed_cards_are_not_touched(api, chat):
    ref = stored(chat, "images")
    offer = ProposedImage(id=uuid.uuid4().hex, profile_id="p", image_provider="profile", prompt="x", model="m", size="auto", price=None, edit_of=ref.id)
    failure = FailedImage(id=uuid.uuid4().hex, profile_id="p", prompt="x", status=500, detail="no")
    clip_offer = ProposedVideo(id=uuid.uuid4().hex, profile_id="p", prompt="x", source_image=ref.id)
    clip_failure = FailedVideo(id=uuid.uuid4().hex, profile_id="p", prompt="x", status=500, detail="no")
    text = "\n\n".join([marker("images", i) for i in (ref.id, offer.id, failure.id)] + [marker("videos", i) for i in (clip_offer.id, clip_failure.id)])
    say(chat, Message(role="assistant", content=text, images=[ref], proposed_images=[offer], failed_images=[failure],
                      proposed_videos=[clip_offer], failed_videos=[clip_failure]))

    for kind, card in (("images", offer), ("images", failure), ("videos", clip_offer), ("videos", clip_failure)):
        assert delete(api, chat, kind, card.id).status_code == 404
    [message] = delete(api, chat, "images", ref.id).json()["messages"]

    assert message["content"] == text.replace(marker("images", ref.id), "").strip()
    cards = ("proposed_images", "failed_images", "proposed_videos", "failed_videos")
    assert [[c["id"] for c in message[f]] for f in cards] == [[offer.id], [failure.id], [clip_offer.id], [clip_failure.id]]


def test_deleting_a_brainstormed_picture_calls_no_model_and_leaves_its_card(api, scene):
    storm, offer = offered(api, scene)
    [picture] = draw(api, scene, offer).json()["messages"][-1]["images"]
    upstream = (len(RECEIVED), len(IMAGE_REQUESTS))

    message = delete(api, scene, "images", picture["id"]).json()["messages"][-1]

    assert (len(RECEIVED), len(IMAGE_REQUESTS)) == upstream
    assert message["images"] == message["proposed_images"] == message["failed_images"] == []

    assert message["brainstorm"]["offer_id"] == storm["id"] and marker("images", storm["id"]) in message["content"]
    # Only when the user changes an answer themselves is a new description written.
    assert answer(api, scene, storm, 0, "y").json()["messages"][-1]["proposed_images"]


def test_a_copy_saved_to_a_character_stays(api, chat):
    ref = stored(chat, "images")
    say(chat, reply("images", ref))
    copy = images.copy_chat_image_to_character(runtime.settings, chat, ref, "c" * 32)
    try:
        assert delete(api, chat, "images", ref.id).status_code == 200
        assert images.character_image_path(runtime.settings, "c" * 32, copy).exists()
    finally:
        images.delete_character_dir(runtime.settings, "c" * 32)


@pytest.mark.parametrize("kind", KINDS)
def test_an_id_that_is_not_hex_is_refused(api, chat, kind):
    assert delete(api, chat, kind, "..%5Csecret").status_code == 422

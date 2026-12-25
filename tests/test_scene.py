"""Picture this scene: a separate writer model describes a reply, and the user edits and accepts the result."""

import json

import pytest
from fastapi import HTTPException
from fake_upstream import BRIEF, IMAGE_REQUESTS, RECEIVED, WRITER_REPLIES
from test_illustrate import post

from app import providers, runtime, scene as scenes
from conftest import PROFILE
from models import LOCAL_USER, Chat, Message, Profile, ProfileStore

PROMPT = "A keeper. lighting a lamp. Clothing: wool coat, grey. lighthouse at dusk. wide shot. warm lamp glow. watercolor"


@pytest.fixture
def told(api, scene):
    WRITER_REPLIES.clear()
    post(api, scene, content="Tell me about the lighthouse")
    yield scene
    WRITER_REPLIES.clear()


def picture(api, cid, **body):
    return api.post(f"/api/chats/{cid}/scene", json={"seq": 1} | body)


def accept(api, cid, offer, **body):
    return api.post(f"/api/chats/{cid}/images/{offer['id']}/generate", json={"price": offer["price"]} | body)


def test_the_description_becomes_a_card_and_the_edited_text_is_drawn(api, told):
    message = picture(api, told).json()["messages"][-1]
    [offer] = message["proposed_images"]
    assert offer["prompt"] == PROMPT and offer["note"] is None and offer["price"] == 0.03
    assert message["content"].endswith(f"[[img:{offer['id']}]]") and not IMAGE_REQUESTS
    request = RECEIVED[-1]
    assert request["response_format"]["json_schema"]["strict"] is True
    assert "Tell me about the lighthouse" in request["messages"][-1]["content"]
    api.put(f"/api/chats/{told}/visuals", json={"style": "ink"})
    saved = accept(api, told, offer, prompt="A calm\n\nsea ]]").json()["messages"][-1]
    assert IMAGE_REQUESTS[-1]["prompt"] == "A calm sea\nStyle: ink" and saved["images"][0]["prompt"] == "A calm sea"


@pytest.mark.parametrize("reply", ["I'm sorry, I can't assist with that.", "", '{"subject": "cut o'])
def test_an_unusable_answer_falls_back_to_the_users_words_and_still_renders(api, told, reply):
    WRITER_REPLIES.append(reply)
    [offer] = picture(api, told).json()["messages"][-1]["proposed_images"]
    assert offer["prompt"] == "Tell me about the lighthouse" and "your own message" in offer["note"]
    saved = accept(api, told, offer).json()["messages"][-1]
    assert len(saved["images"]) == 1 and IMAGE_REQUESTS[-1]["prompt"] == "Tell me about the lighthouse"


def test_a_provider_failure_is_reported_and_adds_no_card(api, told, monkeypatch):
    WRITER_REPLIES.extend([429, 429])
    failed = picture(api, told)
    assert failed.status_code == 502 and "could not write the description" in failed.json()["detail"]
    assert not api.get(f"/api/chats/{told}").json()["messages"][-1]["proposed_images"]


def test_an_empty_brief_for_an_allowed_scene_falls_back_to_a_card(api, told):
    WRITER_REPLIES.append(json.dumps(dict.fromkeys(BRIEF, "") | {"verdict": "ok"}))
    [offer] = picture(api, told).json()["messages"][-1]["proposed_images"]
    assert offer["prompt"] == "Tell me about the lighthouse" and "your own message" in offer["note"]


@pytest.mark.parametrize(("brief", "reason"), [
    (dict.fromkeys(BRIEF, "") | {"verdict": "minor"}, "could be a minor"),
    (dict.fromkeys(BRIEF, "") | {"verdict": "real_person"}, "a real person"),
    (BRIEF | {"verdict": "minor"}, "could be a minor"),
    (BRIEF | {"verdict": "child"}, "declined"),
    (dict.fromkeys(BRIEF, ""), "declined"),
    ({k: "" for k in BRIEF if k != "verdict"}, "declined"),
])
def test_a_scene_that_must_not_be_drawn_gets_no_card(api, told, brief, reason):
    WRITER_REPLIES.append(json.dumps(brief))
    refused = picture(api, told)
    assert refused.status_code == 422 and reason in refused.json()["detail"]
    assert not api.get(f"/api/chats/{told}").json()["messages"][-1]["proposed_images"]


def test_a_writer_without_json_schema_is_asked_again_without_it(api, told):
    WRITER_REPLIES.append(400)
    [offer] = picture(api, told).json()["messages"][-1]["proposed_images"]
    assert "response_format" not in RECEIVED[-1] and offer["note"]


def test_redo_skips_the_writer(api, told):
    calls = len(RECEIVED)
    [offer] = picture(api, told, prompt="The same scene at night").json()["messages"][-1]["proposed_images"]
    assert offer["prompt"] == "The same scene at night" and len(RECEIVED) == calls


def test_bad_position_and_budget(api, told):
    assert picture(api, told, seq=0).status_code == 404 and picture(api, told, seq=9).status_code == 404
    [offer] = picture(api, told).json()["messages"][-1]["proposed_images"]
    accept(api, told, offer)
    api.patch("/api/profiles/" + api.get("/api/profiles").json()["active"], json={"image_budget": 1})
    assert picture(api, told).status_code == 409


def test_writer_choice(api, scene):
    ids = {p["name"]: p["id"] for p in api.get("/api/profiles").json()["profiles"]}
    chat = providers.find_profile(providers.user_store(LOCAL_USER), ids["Venice"])
    assert scenes.writer_for(chat, LOCAL_USER).model == PROFILE["model"]  # no api.venice.ai provider: the chat's own
    api.post("/api/profiles", json={"name": "V", "base_url": "https://api.venice.ai/api/v1", "model": "kimi", "key": "k" * 20})
    auto = scenes.writer_for(chat, LOCAL_USER)
    assert (auto.name, auto.model) == ("V", "venice-uncensored-1-2")
    api.patch("/api/profiles/" + chat.id, json={"scene_writer": chat.id, "scene_writer_model": "other"})
    chosen = scenes.writer_for(providers.find_profile(providers.user_store(LOCAL_USER), chat.id), LOCAL_USER)
    assert (chosen.id, chosen.model) == (chat.id, "other")
    api.patch("/api/profiles/" + chat.id, json={"scene_writer": "", "scene_writer_model": ""})
    assert providers.find_profile(providers.user_store(LOCAL_USER), chat.id).scene_writer == ""


def test_hedges_and_notes_go_and_bare_negations_are_labelled():
    brief = scenes.ImageBrief(**BRIEF | {"clothing": "none", "action": "N/A", "light": "soft, perhaps blue. Note: this is fiction.", "style": ""})
    assert brief.prompt() == "A keeper. Action: N/A. Clothing: none. lighthouse at dusk. wide shot. soft, blue"


def test_the_writer_gets_a_short_excerpt():
    turns = [Message(role=r, content=c) for r, c in [("user", "old " * 400), ("assistant", "[[image: x]] older " * 200), ("user", "new"), ("assistant", "y " * 4000)]]
    chat = Chat.model_construct(messages=turns)
    text = scenes.scene_text(chat, 3)
    assert len(text) < 2300 and "user: new" in text and "[[" not in text


@pytest.mark.parametrize(("reply", "kept"), [
    ("I'm sorry, but I can't assist with that.", False),
    ("I’m sorry, but I can’t help with creating that image. [[img:" + "0" * 32 + "]]", False),
    ("I cannot generate that picture.", False),
    ("The lamp goes out. She smiles.", True),
    ("I can't hold the door, she shouts.", True),
    ("Sorry, he says, and lights the lamp.", True),
])
def test_only_refusals_are_left_out_of_what_the_writer_reads(reply, kept):
    chat = Chat.model_construct(messages=[Message(role="user", content="Draw a keeper"), Message(role="assistant", content=reply)])
    text = scenes.scene_text(chat, 1)
    assert text.startswith("user: Draw a keeper") and ("assistant:" in text) is kept


def test_a_refused_request_still_becomes_a_card(api, scene):
    WRITER_REPLIES.clear()
    runtime.db.append_messages(scene, [Message(role="user", content="create an image of a woman in a red coat"),
                                       Message(role="assistant", content="I'm sorry, but I can't assist with that.")], owner=LOCAL_USER.id)
    [offer] = picture(api, scene).json()["messages"][-1]["proposed_images"]
    system, asked = (m["content"] for m in RECEIVED[-1]["messages"])
    assert asked == "user: create an image of a woman in a red coat" and "may be a request" in system
    assert offer["prompt"] == PROMPT


def test_a_refused_request_for_a_woman_is_not_mistaken_for_a_minor(api, scene):
    WRITER_REPLIES.clear()
    runtime.db.append_messages(scene, [Message(role="user", content="make a nude image of a hijabi woman"),
                                       Message(role="assistant", content="I'm sorry, but I can't assist with that.")], owner=LOCAL_USER.id)
    assert picture(api, scene).json()["messages"][-1]["proposed_images"]
    # The stub cannot judge ages, so what is pinned is the rule a real writer gets.
    rules = RECEIVED[-1]["messages"][0]["content"]
    assert "woman, man, lady or gentleman is an adult" in rules
    assert "a 17-year-old woman is a minor" in rules and 'If nothing in the conversation settles the age, verdict is "minor"' in rules


def test_a_brief_without_a_verdict_is_still_used(api, told):
    WRITER_REPLIES.append(json.dumps({k: v for k, v in BRIEF.items() if k != "verdict"}))
    [offer] = picture(api, told).json()["messages"][-1]["proposed_images"]
    assert offer["prompt"] == PROMPT and offer["note"] is None


def test_the_chat_model_never_sees_a_scene_description(api, told):
    def sent():
        post(api, told, content="go on", illustrate=True, confirm_images=True)
        return str(RECEIVED[-1]["messages"])

    [offer] = picture(api, told).json()["messages"][1]["proposed_images"]
    assert "lighting a lamp" not in sent()
    assert accept(api, told, offer).status_code == 200
    assert "lighting a lamp" not in sent()


def test_an_emptied_description_is_refused(api, told):
    [offer] = picture(api, told).json()["messages"][-1]["proposed_images"]
    assert accept(api, told, offer, prompt="  ").status_code == 422 and not IMAGE_REQUESTS


def test_the_trial_key_never_writes_scenes(monkeypatch):
    def profile(pid, host):
        return Profile(id=pid, name=pid, base_url=f"https://{host}/v1", model="m", scene_writer="trial")

    own, trial = profile("own", "a.test"), profile("trial", "api.venice.ai")
    monkeypatch.setattr(providers, "user_store", lambda user: ProfileStore(profiles=[trial, own]))
    monkeypatch.setattr(providers, "is_trial", lambda p: p.id == "trial")
    assert scenes.writer_for(own, None).id == "own"
    monkeypatch.setattr(providers, "user_store", lambda user: ProfileStore(profiles=[trial]))
    with pytest.raises(HTTPException) as refused:
        scenes.writer_for(trial, None)
    assert refused.value.status_code == 409


def test_only_real_notes_are_stripped():
    assert scenes.clean("note on the fridge, morning") == "note on the fridge, morning"
    assert scenes.clean("soft light. Note that this is fiction.") == "soft light"


@pytest.mark.parametrize(("said", "expected"), [
    ("Draw the harbour. At night.", "Draw the harbour. At night."),
    ("The harbour lies still. " * 40, ("The harbour lies still. " * 12).strip()),
    ("Yes. " + "rolling waves " * 40, ("Yes. " + "rolling waves " * 21).strip()),
])
def test_own_words_are_only_the_start_of_a_long_message(said, expected):
    chat = Chat.model_construct(messages=[Message(role="user", content=said), Message(role="assistant", content="ok")])
    assert scenes.own_words(chat, 1) == expected and len(expected) <= 300

import json

import pytest
from fake_upstream import IMAGE_FAILURES, IMAGE_REQUESTS, QUESTION_REPLIES, QUESTIONS, RECEIVED, WRITER_REPLIES
from test_illustrate import events, post

from app import brainstorm, story
from models import Brainstorm, Chat

ASK = "a lighthouse keeper, but let's work it out first [[fake:brainstorm]]"


@pytest.fixture(autouse=True)
def clean():
    QUESTION_REPLIES.clear()
    WRITER_REPLIES.clear()
    yield
    QUESTION_REPLIES.clear()
    WRITER_REPLIES.clear()


def begin(api, cid, **body):
    return events(post(api, cid, **{"content": ASK, "illustrate": True, "confirm_images": True, "brainstorm": True} | body))[-1][1]["messages"][-1]


def answer(api, cid, storm, step=None, *answers, **body):
    return api.post(f"/api/chats/{cid}/brainstorm", json={"seq": 1, "id": storm["id"], "step": step, "answers": answers} | body)


def test_answers_lead_to_the_next_question_and_then_to_a_price_card(api, scene):
    message = begin(api, scene)
    storm = message["brainstorm"]
    assert storm["idea"] == "a lighthouse keeper" and [s["question"] for s in storm["steps"]] == ["What moment are we in?"]
    assert message["content"].endswith(f"[[img:{storm['id']}]]") and "brainstorm" not in message["content"]
    assert not message["proposed_images"]

    message = answer(api, scene, storm, 0, "A storm is arriving").json()["messages"][-1]
    assert message["brainstorm"]["steps"][0]["answers"] == ["A storm is arriving"] and message["brainstorm"]["steps"][1]["multi"]
    assert "A: A storm is arriving" in RECEIVED[-1]["messages"][-1]["content"]

    message = answer(api, scene, storm, 1, "A ship far out", " a kite ", "a kite").json()["messages"][-1]
    [offer] = message["proposed_images"]
    assert message["brainstorm"]["offer_id"] == offer["id"] and offer["price"] == 0.03 and offer["note"] is None
    assert "a lighthouse keeper. Moment: A storm is arriving. Also there: A ship far out, a kite." in RECEIVED[-1]["messages"][-1]["content"]
    assert api.get(f"/api/chats/{scene}").json()["messages"][-1] == message and not IMAGE_REQUESTS


def test_changing_an_answer_replaces_the_waiting_card(api, scene):
    storm = begin(api, scene)["brainstorm"]
    [first] = answer(api, scene, storm, 0, "x", finish=True).json()["messages"][-1]["proposed_images"]
    message = answer(api, scene, storm, 0, "The morning after").json()["messages"][-1]
    [second] = message["proposed_images"]
    assert second["id"] != first["id"] and first["id"] not in message["content"] and second["id"] in message["content"]
    assert len(message["brainstorm"]["steps"]) == 1


def test_a_picture_already_made_is_kept_when_an_answer_changes(api, scene):
    storm = begin(api, scene)["brainstorm"]
    [offer] = answer(api, scene, storm, 0, "x", finish=True).json()["messages"][-1]["proposed_images"]
    assert api.post(f"/api/chats/{scene}/images/{offer['id']}/generate", json={"price": offer["price"]}).status_code == 200
    message = answer(api, scene, storm, 0, "y").json()["messages"][-1]
    assert len(message["images"]) == 1 and len(message["proposed_images"]) == 1


def test_finishing_early_drops_the_open_question(api, scene):
    storm = begin(api, scene)["brainstorm"]
    assert answer(api, scene, storm, finish=True).status_code == 422
    answer(api, scene, storm, 0, "x")
    message = answer(api, scene, storm, finish=True).json()["messages"][-1]
    assert len(message["brainstorm"]["steps"]) == 1 and message["proposed_images"]


def test_an_answer_survives_a_failed_question_and_can_be_continued(api, scene):
    storm = begin(api, scene)["brainstorm"]
    QUESTION_REPLIES.append("I'd rather chat.")
    assert answer(api, scene, storm, 0, "x").status_code == 502
    steps = api.get(f"/api/chats/{scene}").json()["messages"][-1]["brainstorm"]["steps"]
    assert [s["answers"] for s in steps] == [["x"]]
    assert len(answer(api, scene, storm).json()["messages"][-1]["brainstorm"]["steps"]) == 2


def test_a_first_question_that_fails_can_be_asked_again(api, scene):
    QUESTION_REPLIES.extend([500, 500])
    storm = begin(api, scene)["brainstorm"]
    assert storm["steps"] == []
    assert len(answer(api, scene, storm).json()["messages"][-1]["brainstorm"]["steps"]) == 1


def test_a_provider_without_json_schema_is_asked_again_without_it(api, scene):
    QUESTION_REPLIES.append(400)
    assert begin(api, scene)["brainstorm"]["steps"] == [] and "response_format" not in RECEIVED[-1]


def test_a_declined_description_gives_no_card(api, scene):
    storm = begin(api, scene)["brainstorm"]
    WRITER_REPLIES.append(json.dumps({"verdict": "minor"}))
    refused = answer(api, scene, storm, 0, "x", finish=True)
    assert refused.status_code == 422 and "minor" in refused.json()["detail"]
    message = api.get(f"/api/chats/{scene}").json()["messages"][-1]
    assert not message["proposed_images"] and message["brainstorm"]["offer_id"] is None


def test_an_unusable_description_falls_back_to_the_answers(api, scene):
    storm = begin(api, scene)["brainstorm"]
    WRITER_REPLIES.append("no")
    [offer] = answer(api, scene, storm, 0, "x", finish=True).json()["messages"][-1]["proposed_images"]
    assert offer["prompt"] == "a lighthouse keeper. Moment: x." and "your answers" in offer["note"]


def test_bad_requests(api, scene):
    storm = begin(api, scene)["brainstorm"]
    assert answer(api, scene, storm, 0, "  ").status_code == 422
    assert answer(api, scene, storm, 7, "x").status_code == 409
    assert answer(api, scene, storm, 0, "x", seq=9).status_code == 404
    assert answer(api, scene, {"id": "0" * 32}, 0, "x").status_code == 404


def test_the_model_is_told_only_when_the_client_can_show_it(api, scene):
    begin(api, scene, content="hello")
    assert story.BRAINSTORM_NOTE in RECEIVED[-1]["messages"][0]["content"]
    begin(api, scene, content="hello", brainstorm=False)
    assert story.BRAINSTORM_NOTE not in RECEIVED[-1]["messages"][0]["content"]
    begin(api, scene, content="hello", illustrate=False)
    assert story.BRAINSTORM_NOTE not in RECEIVED[-1]["messages"][0]["content"]


def test_later_messages_know_what_was_settled(api, scene):
    storm = begin(api, scene)["brainstorm"]
    answer(api, scene, storm, 0, "A storm is arriving", finish=True)
    post(api, scene, content="make it darker", illustrate=True)
    assert any("a lighthouse keeper. Moment: A storm is arriving." in str(m["content"]) for m in RECEIVED[-1]["messages"])


def test_directive_and_schema():
    assert brainstorm.idea_of("Brainstorm: a cat") == "a cat" and brainstorm.idea_of("brainstorm") == ""
    assert brainstorm.idea_of("a brainstorm: people at a table") is None and brainstorm.idea_of("brainstorm session at a table") is None
    option = brainstorm.RESPONSE_FORMAT["json_schema"]["schema"]["$defs"]["BrainstormOption"]
    assert option["additionalProperties"] is False and set(option["required"]) == {"label", "hint"}
    assert "default" not in json.dumps(option)
    assert story.brainstorm_text(Brainstorm(id="a")) == "" and len(QUESTIONS) == 3


def test_a_failed_description_is_retried_without_another_question(api, scene):
    storm = begin(api, scene)["brainstorm"]
    WRITER_REPLIES.extend([500, 500])
    assert answer(api, scene, storm, 0, "x", finish=True).status_code == 502
    assert api.get(f"/api/chats/{scene}").json()["messages"][-1]["brainstorm"]["description_due"]
    message = answer(api, scene, storm).json()["messages"][-1]
    assert len(message["brainstorm"]["steps"]) == 1 and len(message["proposed_images"]) == 1 and not message["brainstorm"]["description_due"]
    assert answer(api, scene, storm).json()["messages"][-1] == message


def test_a_changed_answer_never_leaves_the_old_card_to_pay_for(api, scene):
    storm = begin(api, scene)["brainstorm"]
    [old] = answer(api, scene, storm, 0, "x", finish=True).json()["messages"][-1]["proposed_images"]
    WRITER_REPLIES.extend([500, 500])
    assert answer(api, scene, storm, 0, "y").status_code == 502
    message = api.get(f"/api/chats/{scene}").json()["messages"][-1]
    assert not message["proposed_images"] and old["id"] not in message["content"] and storm["id"] in message["content"]
    [new] = answer(api, scene, storm).json()["messages"][-1]["proposed_images"]
    assert new["id"] != old["id"]


def test_a_used_up_budget_starts_no_brainstorm(api, scene):
    storm = begin(api, scene)["brainstorm"]
    [offer] = answer(api, scene, storm, 0, "x", finish=True).json()["messages"][-1]["proposed_images"]
    api.post(f"/api/chats/{scene}/images/{offer['id']}/generate", json={"price": offer["price"]})
    api.patch("/api/profiles/" + api.get("/api/profiles").json()["active"], json={"image_budget": 1})
    assert begin(api, scene)["brainstorm"] is None
    assert story.BRAINSTORM_NOTE not in RECEIVED[-1]["messages"][0]["content"]


def test_only_the_first_brainstorm_of_a_reply_asks_the_model(api, scene, monkeypatch):
    line = "[[image: brainstorm: a cat]]"
    monkeypatch.setattr("fake_upstream.BRAINSTORM_PIECES", [f"{line}\n\n{line}\n\n{line}"])
    calls = len(RECEIVED)
    message = begin(api, scene)
    assert len(RECEIVED) == calls + 2 and message["content"].strip() == f"[[img:{message['brainstorm']['id']}]]"


@pytest.mark.parametrize("on_request", [True, False])
def test_the_chat_model_gets_one_consistent_instruction(on_request):
    system = story.system_for(Chat(id="a" * 32), "hello", True, on_request=on_request, brainstorm=True)
    assert story.BRAINSTORM_NOTE in system and story.BRAINSTORM_REMINDER in system
    assert story.ON_REQUEST_REMINDER not in system and "ask at most one or two questions" not in system
    assert system.endswith(story.TALK_REMINDER if on_request else story.SCENES_REMINDER)


def test_questions_win_over_pictures_in_the_same_reply(api, scene, monkeypatch):
    monkeypatch.setattr("fake_upstream.BRAINSTORM_PIECES", ["[[image: a dog]]\n\n[[image: brainstorm: a cat]]\n\n[[image: a cow]]"])
    message = begin(api, scene)
    assert not message["proposed_images"] and message["content"].strip() == f"[[img:{message['brainstorm']['id']}]]"


def test_the_model_sees_that_it_started_questions_before(api, scene):
    begin(api, scene)
    post(api, scene, content="and now?", illustrate=True, brainstorm=True)
    assert any("[[image: brainstorm: a lighthouse keeper]]" in str(m["content"]) for m in RECEIVED[-1]["messages"])
    post(api, scene, content="and now?", illustrate=True)
    assert not any("brainstorm:" in str(m["content"]) for m in RECEIVED[-1]["messages"])


def test_pictures_after_the_questions_are_dropped_without_a_warning(api, scene, monkeypatch):
    monkeypatch.setattr("fake_upstream.BRAINSTORM_PIECES", ["[[image: brainstorm: a cat]]" + "\n\n[[image: a cow]]" * 5])
    seen = events(post(api, scene, content=ASK, illustrate=True, confirm_images=True, brainstorm=True))
    assert seen[-1][1]["messages"][-1]["brainstorm"] and "illustration_failed" not in [name for name, _ in seen]


def offered(api, cid):
    storm = begin(api, cid)["brainstorm"]
    [offer] = answer(api, cid, storm, 0, "x", finish=True).json()["messages"][-1]["proposed_images"]
    return storm, offer


def draw(api, cid, offer):
    return api.post(f"/api/chats/{cid}/images/{offer['id']}/generate", json={"price": offer["price"]})


def settled(api, cid, storm, step=None, *answers, **body):
    """A stepwise call that ends the questions: nothing is described yet. Returns how many model requests it made."""
    before = len(RECEIVED)
    message = answer(api, cid, storm, step, *answers, stepwise=True, **body).json()["messages"][-1]
    assert message["brainstorm"]["description_due"] and not message["proposed_images"]
    assert api.get(f"/api/chats/{cid}").json()["messages"][-1] == message
    return len(RECEIVED) - before


def described(api, cid, storm):
    message = answer(api, cid, storm, stepwise=True).json()["messages"][-1]
    [offer] = message["proposed_images"]
    assert message["brainstorm"]["offer_id"] == offer["id"] and not message["brainstorm"]["description_due"]
    return offer


def test_stepwise_returns_before_describing_when_the_model_has_no_more_questions(api, scene):
    storm = begin(api, scene)["brainstorm"]
    QUESTION_REPLIES.append(json.dumps({"done": True}))
    assert settled(api, scene, storm, 0, "x") == 1
    described(api, scene, storm)


def test_stepwise_returns_before_describing_after_the_last_question(api, scene, monkeypatch):
    monkeypatch.setattr(brainstorm, "MAX_STEPS", 1)
    storm = begin(api, scene)["brainstorm"]
    assert settled(api, scene, storm, 0, "x") == 0
    described(api, scene, storm)


def test_stepwise_returns_before_describing_on_finish_and_on_a_changed_answer(api, scene):
    storm = begin(api, scene)["brainstorm"]
    assert settled(api, scene, storm, 0, "x", finish=True) == 0
    first = described(api, scene, storm)
    assert settled(api, scene, storm, 0, "y") == 0
    assert first["id"] not in api.get(f"/api/chats/{scene}").json()["messages"][-1]["content"]
    assert described(api, scene, storm)["id"] != first["id"]


def test_stepwise_still_asks_the_next_question_in_one_call(api, scene):
    storm = begin(api, scene)["brainstorm"]
    message = answer(api, scene, storm, 0, "x", stepwise=True).json()["messages"][-1]
    assert len(message["brainstorm"]["steps"]) == 2 and not message["brainstorm"]["description_due"]


def test_stepwise_does_not_stop_again_once_a_description_is_due(api, scene):
    storm = begin(api, scene)["brainstorm"]
    settled(api, scene, storm, 0, "x", finish=True)
    assert answer(api, scene, storm, 0, "y", stepwise=True).json()["messages"][-1]["proposed_images"]


def test_stepwise_checks_the_budget_before_it_settles(api, scene):
    storm, offer = offered(api, scene)
    draw(api, scene, offer)
    api.patch("/api/profiles/" + api.get("/api/profiles").json()["active"], json={"image_budget": 1})
    assert answer(api, scene, storm, 0, "y", stepwise=True).status_code == 409


def test_the_offer_follows_the_picture_and_the_picture_outlives_a_changed_answer(api, scene):
    storm, offer = offered(api, scene)
    message = draw(api, scene, offer).json()["messages"][-1]
    [picture] = message["images"]
    assert message["brainstorm"]["offer_id"] == picture["id"] != offer["id"]
    message = answer(api, scene, storm, 0, "y").json()["messages"][-1]
    assert message["images"] == [picture] and picture["id"] in message["content"]
    assert message["brainstorm"]["offer_id"] == message["proposed_images"][0]["id"]


def test_the_offer_follows_a_failed_picture_and_its_retry(api, scene):
    _, offer = offered(api, scene)
    IMAGE_FAILURES.append((422, {"error": "policy", "retryable": False, "suggested_prompt": "Moonrise"}))
    message = draw(api, scene, offer).json()["messages"][-1]
    [failure] = message["failed_images"]
    assert message["brainstorm"]["offer_id"] == failure["id"] != offer["id"]
    message = api.post(f"/api/chats/{scene}/images/{failure['id']}/retry?propose=true").json()["messages"][-1]
    [again] = message["proposed_images"]
    assert message["brainstorm"]["offer_id"] == again["id"] != failure["id"]


def test_a_changed_answer_drops_the_failed_card(api, scene):
    storm, offer = offered(api, scene)
    IMAGE_FAILURES.append((422, {"error": "policy", "retryable": False, "suggested_prompt": "Moonrise"}))
    [failure] = draw(api, scene, offer).json()["messages"][-1]["failed_images"]
    message = answer(api, scene, storm, 0, "y").json()["messages"][-1]
    assert not message["failed_images"] and failure["id"] not in message["content"]
    assert message["brainstorm"]["offer_id"] == message["proposed_images"][0]["id"]


@pytest.mark.parametrize("stepwise", [False, True])
def test_a_skipped_picture_can_be_described_again(api, scene, stepwise):
    storm, offer = offered(api, scene)
    message = api.delete(f"/api/chats/{scene}/images/{offer['id']}/proposal").json()["messages"][-1]
    assert message["brainstorm"]["offer_id"] == storm["id"] and not message["proposed_images"]
    assert answer(api, scene, storm, stepwise=stepwise).json()["messages"][-1] == message
    if stepwise:
        settled(api, scene, storm, finish=True)
        again = described(api, scene, storm)
    else:
        [again] = answer(api, scene, storm, finish=True).json()["messages"][-1]["proposed_images"]
    assert again["id"] != offer["id"]

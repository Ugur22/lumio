import pytest
from fake_upstream import RECEIVED
from test_illustrate import events, post


@pytest.mark.parametrize(("model", "sent"), [("arlen-1", 4), ("venice-uncensored-1-2", 7)])
def test_only_arlen_gets_just_the_newest_messages(api, scene, model, sent):
    active = api.get("/api/profiles").json()["active"]
    assert api.patch(f"/api/profiles/{active}", json={"model": model}).status_code == 200
    assert api.put(f"/api/chats/{scene}/behavior", json={"system_prompt": "Always answer in rhyme."}).status_code == 200
    for n in range(4):
        events(post(api, scene, content=f"question {n}"))
    system, *rest = RECEIVED[-1]["messages"]
    assert RECEIVED[-1]["model"] == model and system["role"] == "system" and system["content"].startswith("Always answer in rhyme.")
    assert system == RECEIVED[-2]["messages"][0]
    assert len(rest) == sent and rest[-1] == {"role": "user", "content": "question 3"}
    assert [m["role"] for m in rest[-4:]] == ["assistant", "user", "assistant", "user"]
    assert len(api.get(f"/api/chats/{scene}").json()["messages"]) == 8

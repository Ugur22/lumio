from types import SimpleNamespace

import pytest

from app import story
from conftest import FakeStream
from test_illustrate import events, generator, new_chat, post, setup_profile
from models import Chat


class EndsWith(FakeStream):
    """A stream whose last chunk carries a finish reason, as real providers send it."""

    def __init__(self, pieces, reason):
        super().__init__(pieces)
        self.reason = reason

    def __iter__(self):
        yield from super().__iter__()
        yield SimpleNamespace(choices=[SimpleNamespace(delta=SimpleNamespace(content=None), finish_reason=self.reason)])


@pytest.mark.parametrize(
    "text, finish, why",
    [
        ("[[image: LEFT: a barn.\n\nRIGHT: a fox.]]", "stop", "it contains a blank line"),
        ("[[image: LEFT: a barn.\n\nRIGHT: a f", "length", "it contains a blank line"),
        ("[[image: a barn [[image: a fox]]", "stop", "another picture started before it ended"),
        ("[[image: " + "w " * story.MAX_DIRECTIVE_CHARS + "]]", "stop", f"it is longer than {story.MAX_DIRECTIVE_CHARS:,} characters"),
        ("[[image: a barn at da", "length", "the reply hit its length limit"),
        ("[[image: a barn at dawn", "stop", "the reply ended without the closing ]]"),
    ],
)
@pytest.mark.parametrize("size", [7, 5000])
def test_an_unclosed_description_says_why(api, fake_client, caplog, text, finish, why, size):
    setup_profile(api)
    generator(fake_client)
    pieces = [text[i : i + size] for i in range(0, len(text), size)]
    fake_client.chat.completions.create = lambda **kw: EndsWith(["Once.\n\n", *pieces], finish)
    with caplog.at_level("WARNING", logger="dolphinllm"):
        evs = events(post(api, new_chat(api), content="x", illustrate=True))
    details = [d["detail"] for n, d in evs if n == "illustration_failed"]
    assert details == [f"the picture description was never closed: {why}"]
    assert why in caplog.text


@pytest.mark.parametrize("on_request", [False, True])
@pytest.mark.parametrize("brainstorm", [False, True])
def test_the_model_is_told_the_description_limit_only_when_illustrating(on_request, brainstorm):
    chat = Chat(id="a" * 32)
    assert story.PICTURE_LIMIT_NOTE in story.system_for(chat, illustrate=True, on_request=on_request, brainstorm=brainstorm)
    assert story.PICTURE_LIMIT_NOTE not in story.system_for(chat, on_request=on_request, brainstorm=brainstorm)

"""Voice input: which key a recording is sent with, and what comes back when it cannot be written down."""

from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from openai import OpenAIError

import profile_store
import secret_store
import server
from app import providers, routes_voice, runtime
from conftest import ORIGIN
from models import LOCAL_USER, Profile, ProfileStore

KEY = "sk-openai-key-123456"
WEBM = {"Content-Type": "audio/webm;codecs=opus"}


def save(*profiles: Profile, key_for: str | None = None) -> None:
    profile_store.save_store(runtime.settings, LOCAL_USER, ProfileStore(active=profiles[0].id, profiles=list(profiles)))
    if key_for:
        secret_store.set_key(KEY, profile_store.profile_account(LOCAL_USER, key_for))


def profile(pid: str, base_url: str, **fields) -> Profile:
    return Profile(id=pid, name=pid, base_url=base_url, model="m", **fields)


OTHER = profile("other", "https://api.example.com/v1")
OPENAI = profile("openai", "https://api.openai.com/v1")


@pytest.fixture
def client():
    return TestClient(server.app, base_url=ORIGIN, headers={"Origin": ORIGIN})


@pytest.fixture
def heard(monkeypatch):
    """Records what would be sent to the provider and answers with `heard.text`, or raises `heard.error`."""
    seen = SimpleNamespace(calls=[], text=" Hello there. ", error=None)

    def create(**kwargs):
        seen.calls.append(kwargs)
        if seen.error:
            raise seen.error
        return SimpleNamespace(text=seen.text)

    def client_for(base_url, key):
        seen.target = (base_url, key)
        return SimpleNamespace(audio=SimpleNamespace(transcriptions=SimpleNamespace(create=create)))

    monkeypatch.setattr(providers, "client_for", client_for)
    return seen


def test_uses_the_openai_key_even_when_another_provider_is_active(client, heard):
    save(OTHER, OPENAI, key_for="openai")

    res = client.post("/api/transcribe", content=b"sound", headers=WEBM)

    assert res.status_code == 200
    assert res.json() == {"text": "Hello there."}
    assert heard.target == ("https://api.openai.com/v1", KEY)
    assert heard.calls == [{"model": "gpt-transcribe", "file": ("voice.webm", b"sound", "audio/webm")}]


@pytest.mark.parametrize("profiles", [
    [OTHER],
    [OPENAI],  # saved without a key
    [profile("fake", "https://api.openai.com.evil.test/v1")],
])
def test_refuses_without_an_openai_key(client, heard, profiles):
    save(*profiles, key_for=None if profiles == [OPENAI] else profiles[0].id)

    res = client.post("/api/transcribe", content=b"sound", headers=WEBM)

    assert res.status_code == 409
    assert "OpenAI" in res.json()["detail"]
    assert heard.calls == []


def test_a_provider_error_does_not_leak_the_key(client, heard):
    save(OPENAI, key_for="openai")
    heard.error = OpenAIError(f"bad key {KEY}")

    res = client.post("/api/transcribe", content=b"sound", headers=WEBM)

    assert res.status_code == 502
    assert KEY not in res.text


def test_refuses_bad_recordings(client, heard, monkeypatch):
    save(OPENAI, key_for="openai")
    monkeypatch.setattr(routes_voice, "MAX_AUDIO_BYTES", 4)

    assert client.post("/api/transcribe", content=b"x", headers={"Content-Type": "text/plain"}).status_code == 422
    assert client.post("/api/transcribe", content=b"", headers=WEBM).status_code == 422
    assert client.post("/api/transcribe", content=b"sound", headers=WEBM).status_code == 413
    assert heard.calls == []


def test_a_server_refuses_another_site(client, heard, monkeypatch):
    save(OPENAI, key_for="openai")
    monkeypatch.setattr(runtime.settings, "public_host", "lumio.example.com")

    res = client.post("/api/transcribe", content=b"sound", headers=WEBM | {"Origin": "https://evil.test"})

    assert res.status_code == 403
    assert heard.calls == []

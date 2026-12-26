from types import SimpleNamespace

import httpx2
import pytest
from fake_upstream import IMAGE_FAILURES, IMAGE_REQUESTS, RECEIVED, app as upstream
from fastapi.testclient import TestClient
from conftest import BASE, PROFILE
from openai import OpenAI
from test_illustrate import events, generator, new_chat, post, reply_with, setup_profile, STORY, USER_IMG

from app import illustration, providers, routes_auth, runtime
from app.illustration import compose_prompt
from models import Profile, VisualBrief


def test_order_matching_and_empty_rows():
    brief = VisualBrief(style="ink", cast={"Ann": "red", "Jo": "tall", "Mira": "silver hair", "Anna": ""})
    assert compose_prompt("Anna, MIRA and jo's cat", brief) == "Anna, MIRA and jo's cat\nJo: tall\nMira: silver hair\nStyle: ink"


def test_markdown_and_whitespace():
    assert compose_prompt("# **Mira**   by [the _sea_](https://example.test)\n\n`at dawn`", VisualBrief()) == "Mira by the sea at dawn"


def test_missing_cast_and_empty_style():
    assert compose_prompt("A bridge", VisualBrief(cast={"Al": "hat"}, style="  ")) == "A bridge"
    assert compose_prompt("Al", VisualBrief(cast={"Al": "hat"})) == "Al\nAl: hat"
    assert compose_prompt("A bridge", VisualBrief(style="oil")) == "A bridge\nStyle: oil"


def test_a_long_directive_gives_way_to_cast_and_style(caplog):
    directive = "Mira " + "x" * 1495
    with caplog.at_level("DEBUG", logger="dolphinllm"):
        prompt = compose_prompt(directive, VisualBrief(cast={"Mira": "tall"}, style="y" * 200), 1500)
    look = "\nMira: tall\nStyle: " + "y" * 200
    full = directive + look
    assert len(prompt) == 1500 and prompt == directive[: 1500 - len(look)] + look
    assert f"dropped {len(full)-1500} characters" in caplog.text


def test_oversized_cast_and_style_share_the_space_and_leave_room_for_the_directive():
    brief = VisualBrief(cast={"Mira": "m" * 5000, "Jo": "tall"}, style="y" * 5000)
    text, mira, jo, style = compose_prompt("Mira and Jo " + "x" * 1488, brief, 1500).split("\n")
    assert len(text) == illustration.ROOM_KEPT_FOR_DIRECTIVE and jo == "Jo: tall"
    assert mira.startswith("Mira: mmm") and style.startswith("Style: yyy") and abs(len(mira) - len(style)) <= 1
    assert len("\n".join((text, mira, jo, style))) == 1500


def test_save_validates_before_writing_and_caches_for_ten_minutes(api, catalog, monkeypatch, memory_keyring):
    now = 100
    monkeypatch.setattr(illustration, "time", SimpleNamespace(monotonic=lambda: now))
    bad = api.post("/api/profiles", json={**PROFILE, "image_model": "typo", "key": "dummy"})
    assert bad.status_code == 422 and bad.json()["detail"][0]["loc"] == ["body", "image_model"]
    assert not memory_keyring.store
    good = api.post("/api/profiles", json={**PROFILE, "key": "dummy"}).json()["profiles"][-1]
    assert good["image_size"] == "1024x1024" and good["image_budget"] == 0 and good["image_moderation"] == "low"
    path = "/api/profiles/" + good["id"]
    now += 599
    assert api.patch(path, json={"image_model": "typo"}).status_code == 422
    assert len(catalog) == 1 and catalog[0][0] == BASE + "/models" and catalog[0][1]["params"] == {"type": "image"}
    now += 1
    assert api.patch(path, json={"image_budget": 4}).json()["profiles"][-1]["image_model"] == "seedream-v5-5"
    assert len(catalog) == 2


@pytest.mark.parametrize("bad", [{"image_size": "2K"}, {"image_budget": -1}, {"image_moderation": "high"}])
def test_bad_settings_rejected(api, bad):
    assert api.post("/api/profiles", json=PROFILE | bad).status_code == 422


def test_catalog_unavailable_warns_without_blocking(api, monkeypatch):
    def offline(*args, **kwargs):
        raise httpx2.ConnectError("offline")
    monkeypatch.setattr(httpx2, "get", offline)
    res = api.post("/api/profiles", json=PROFILE)
    assert res.status_code == 201 and res.json()["profiles"][-1]["image_warning"]


def test_other_providers_get_no_venice_fields(api, scene):
    post(api, scene, content="draw [[fake:visuals]]", illustrate=True)
    assert IMAGE_REQUESTS == [{"model": "seedream-v5-5", "prompt": "Mira by the lighthouse", "response_format": "b64_json"}]


def test_visuals_and_exact_wire_body(api, scene, monkeypatch):
    monkeypatch.setattr(providers, "VENICE_HOST", "fake-upstream.test")
    path = f"/api/chats/{scene}/visuals"
    assert api.get(path).json() == {"style": "", "cast": {}, "images_generated": 0, "estimated_spend": 0}
    api.put(path, json={"style": "ochre", "cast": {"Ana": "secret", "Mira": ""}})
    api.put(path + "/cast/Mira", json={"appearance": "black hat"})
    assert api.get(path).json()["cast"] == {"Ana": "secret", "Mira": "black hat"}
    active = api.get("/api/profiles").json()["active"]
    api.patch("/api/profiles/" + active, json={"image_size": "1024x1792", "image_moderation": "auto"})
    post(api, scene, content="draw [[fake:visuals]]", images=[USER_IMG], illustrate=True)
    assert IMAGE_REQUESTS == [{
        "model": "seedream-v5-5", "prompt": "Mira by the lighthouse\nMira: black hat\nStyle: ochre",
        "size": "1024x1792", "moderation": "auto", "response_format": "b64_json", "anon_user_id": "local",
    }]
    assert RECEIVED[-1]["messages"][-1]["content"][-1]["type"] == "image_url"
    assert api.get(path).json()["estimated_spend"] == 0.06
    post(api, scene, content="go on", illustrate=True)
    assert "black hat" not in str(RECEIVED[-1]) and "ochre" not in str(RECEIVED[-1])
    api.delete(f"/api/chats/{scene}")
    with runtime.db._read() as conn:
        assert not conn.execute("SELECT * FROM chat_visuals WHERE chat_id=?", (scene,)).fetchall()


@pytest.mark.parametrize(("status", "reason", "attempts"), [
    (401, "model needs a paid plan", 1), (402, "Out of credits", 1), (403, "ipAllowlist", 1),
    (422, "rejected", 2), (429, "rejected", 2), (503, "rejected", 2),
])
def test_error_cards_and_retry_ceiling(api, scene, monkeypatch, status, reason, attempts):
    waits = []
    monkeypatch.setattr(illustration, "time", SimpleNamespace(sleep=waits.append, monotonic=lambda: 0))
    body = {"error": {"message": "rejected", "code": "PRO_ONLY_MODEL", "retryable": True,
                      "suggested_prompt": "A calm sea", "recommended_model": "fake-image", "credits_refunded": False}}
    IMAGE_FAILURES.extend([(status, body)] * 3)
    evs = events(post(api, scene, content="draw [[fake:visuals]]", illustrate=True))
    card = evs[-1][1]["messages"][-1]["failed_images"][0]
    assert dict(evs)["illustration_failed"] == card and reason in card["detail"]
    assert len(IMAGE_REQUESTS) == attempts and IMAGE_REQUESTS == [IMAGE_REQUESTS[0]] * attempts
    assert waits == ([2] if status in (429, 503) else [])
    if status == 422:
        assert card["retryable"] and card["credits_refunded"] is False
        assert card["recommended_model"] == "fake-image" and card["suggested_prompt"] == "A calm sea"
        assert api.get(f"/api/chats/{scene}/visuals").json()["estimated_spend"] == 0.06


def test_nonretryable_suggestion_replaces_just_the_failed_image(api, scene):
    IMAGE_FAILURES.append((422, {"error": "policy", "retryable": False, "suggested_prompt": "Moonrise", "credits_refunded": True}))
    api.put(f"/api/chats/{scene}/visuals", json={"style": "watercolor"})
    post(api, scene, content="draw [[fake:visuals]]", illustrate=True)
    msg = api.get(f"/api/chats/{scene}").json()["messages"][-1]
    card = msg["failed_images"][0]
    assert len(IMAGE_REQUESTS) == 1 and f"[[img:{card['id']}]]" in msg["content"]
    path = f"/api/chats/{scene}/images/{card['id']}/retry"
    saved = api.post(path).json()["messages"]
    assert len(saved) == 2 and not saved[-1]["failed_images"] and saved[-1]["images"]
    assert IMAGE_REQUESTS[-1]["prompt"] == "Moonrise"
    assert api.post(path).status_code == 404 and len(IMAGE_REQUESTS) == 2


def test_a_suggestion_is_not_offered_once_the_budget_is_used_up(api, scene):
    IMAGE_FAILURES.append((422, {"error": "policy", "retryable": False, "suggested_prompt": "Moonrise"}))
    post(api, scene, content="draw [[fake:visuals]]", illustrate=True)
    post(api, scene, content="draw [[fake:visuals]]", illustrate=True)
    api.patch("/api/profiles/" + api.get("/api/profiles").json()["active"], json={"image_budget": 1})
    [card] = api.get(f"/api/chats/{scene}").json()["messages"][1]["failed_images"]
    path = f"/api/chats/{scene}/images/{card['id']}/retry?propose=true"
    refused = api.post(path)
    assert refused.status_code == 409 and "budget reached" in refused.json()["detail"]
    message = api.get(f"/api/chats/{scene}").json()["messages"][1]
    assert message["failed_images"] == [card] and not message["proposed_images"]
    api.patch("/api/profiles/" + api.get("/api/profiles").json()["active"], json={"image_budget": 2})
    assert api.post(path).json()["messages"][1]["proposed_images"][0]["prompt"] == "Moonrise"


def test_budget_parallel_slots_one_note_and_raise(api, fake_client, image_catalog):
    image_catalog[0]["model_spec"] = {"pricing": {"generation": {"usd": 0.04}}}
    pid = setup_profile(api)
    api.patch("/api/profiles/" + pid, json={"image_budget": 1})
    seen, requests = [], []
    reply_with(fake_client, STORY, seen)
    generator(fake_client, log=requests)
    cid = new_chat(api)
    for _ in range(2):
        chat = events(post(api, cid, content="go", illustrate=True))[-1][1]
    assert len(requests) == 1 and "End." in chat["messages"][-1]["content"]
    note = "Illustration budget reached (1). Raise it in Visuals to continue."
    assert [m["system_note"] for m in chat["messages"] if m["system_note"]] == [note]
    assert note not in str(seen)
    api.patch("/api/profiles/" + pid, json={"image_budget": 2})
    post(api, cid, content="more", illustrate=True)
    stats = api.get(f"/api/chats/{cid}/visuals").json()
    assert len(requests) == 2 and stats["images_generated"] == 2 and stats["estimated_spend"] == 0.08


def test_budget_releases_failed_slot_for_next_directive(api, fake_client):
    pid = setup_profile(api)
    api.patch("/api/profiles/" + pid, json={"image_budget": 1})
    reply_with(fake_client, STORY)
    generator(fake_client)
    succeed = fake_client.images.generate
    calls = []

    def fail_first(**kwargs):
        calls.append(kwargs)
        if len(calls) == 1:
            raise ValueError("unavailable")
        return succeed(**kwargs)

    fake_client.images.generate = fail_first
    saved = events(post(api, new_chat(api), content="go", illustrate=True))[-1][1]
    assert len(calls) == 2 and len(saved["messages"][-1]["images"]) == 1


def test_stopping_during_backoff_prevents_a_second_charge(monkeypatch):
    profile = Profile(id="p", **PROFILE)
    with OpenAI(base_url=BASE, api_key="stub", http_client=TestClient(upstream)) as sdk:
        worker = illustration.Illustrator(sdk, profile, None, "local", VisualBrief(), illustration.SessionUsage())
        monkeypatch.setattr(illustration, "time", SimpleNamespace(sleep=lambda _: worker.cancelled.set(), monotonic=lambda: 0))
        IMAGE_REQUESTS.clear()
        IMAGE_FAILURES.append((503, {"error": "busy"}))
        assert worker.generate("Lighthouse") is None
        assert len(IMAGE_REQUESTS) == 1


def test_deployed_account_id_and_session_isolation(signed_in, monkeypatch, catalog):
    monkeypatch.setattr(providers, "VENICE_HOST", "fake-upstream.test")
    client = signed_in("visuals")
    account = runtime.db.get_account("visuals")
    try:
        with OpenAI(base_url=BASE, api_key="stub", http_client=TestClient(upstream)) as sdk:
            monkeypatch.setattr(providers, "get_client", lambda profile, user: sdk)
            assert client.post("/api/profiles", json=PROFILE).status_code == 201
            cid = new_chat(client)
            path = f"/api/chats/{cid}/visuals"
            client.put(path, json={"style": "ink"})
            post(client, cid, content="draw [[fake:visuals]]", illustrate=True)
            assert IMAGE_REQUESTS[-1]["anon_user_id"] == account.id
            assert client.get(path).json()["images_generated"] == 1
            client.cookies.set("lumio_session", routes_auth.new_session(account.id))
            fresh = client.get(path).json()
            assert fresh["images_generated"] == 0 and fresh["style"] == "ink"
    finally:
        with runtime.db._tx() as conn:
            conn.execute("DELETE FROM users WHERE id=?", (account.id,))


def test_modelark_uses_a_separate_key_and_preserves_chat_and_venice(api, scene, catalog, monkeypatch, memory_keyring):
    active = api.get("/api/profiles").json()["active"]
    path = "/api/profiles/" + active
    assert api.patch(path, json={"key": "stub-chat"}).status_code == 200
    direct = {"image_provider": "modelark", "image_model": illustration.MODELARK_MODEL}
    response = api.patch(path, json={**direct, "modelark_key": "stub-direct"})
    assert response.status_code == 200, response.text
    saved = response.json()["profiles"][-1]
    assert saved["modelark_configured"] and saved["profile_image_model"] == "seedream-v5-5"
    assert saved["model"] == PROFILE["model"] and saved["base_url"] == BASE
    assert "stub-direct" not in response.text + runtime.settings.profiles_file.read_text()
    assert catalog[-1][0] == illustration.MODELARK_URL + "/models"
    assert catalog[-1][1]["headers"] == {"Authorization": "Bearer stub-direct"}
    assert catalog[-1][1]["params"] == {}
    connections = []

    def direct_client(url, key):
        connections.append((url, key))
        return sdk

    with OpenAI(base_url=BASE, api_key="stub-direct", http_client=TestClient(upstream)) as sdk:
        monkeypatch.setattr(providers, "client_for", direct_client)
        api.put(f"/api/chats/{scene}/visuals", json={"style": "gouache", "cast": {"Mira": "glass beads"}})
        post(api, scene, content="draw [[fake:visuals]]", illustrate=True)
        assert connections == [(illustration.MODELARK_URL, "stub-direct")]
        assert RECEIVED[-1]["model"] == PROFILE["model"]
        assert IMAGE_REQUESTS == [{"model": "dola-seedream-5-5-261028", "prompt": "Mira by the lighthouse\nMira: glass beads\nStyle: gouache",
                                   "size": "1024x1024", "response_format": "b64_json", "watermark": False}]
        assert api.get(f"/api/chats/{scene}/visuals").json()["estimated_spend"] == 0.02
        back = api.patch(path, json={"image_provider": "profile", "image_model": saved["profile_image_model"]})
        assert back.status_code == 200 and back.json()["profiles"][-1]["modelark_configured"]
        post(api, scene, content="draw [[fake:visuals]]", illustrate=True)
        assert len(connections) == 1 and IMAGE_REQUESTS[-1]["model"] == "seedream-v5-5"
        assert api.get(f"/api/chats/{scene}/visuals").json()["estimated_spend"] == 0.05
        assert api.patch(path, json=direct).status_code == 200
    assert set(memory_keyring.store.values()) == {"stub-direct", "stub-chat"}
    assert api.delete(path).status_code == 200 and not memory_keyring.store


def test_modelark_rejects_missing_key_wrong_size_and_unlisted_model(api, image_catalog, memory_keyring):
    direct = PROFILE | {"image_provider": "modelark", "image_model": illustration.MODELARK_MODEL, "key": "stub-chat"}
    assert "ModelArk API key" in api.post("/api/profiles", json=direct).text
    direct["modelark_key"] = "stub-direct"
    assert "fixed image size" in api.post("/api/profiles", json=direct | {"image_size": "512x512"}).text
    assert api.post("/api/profiles", json=direct | {"image_model": "seedream-v5-5"}).status_code == 422
    missing = api.post("/api/profiles", json=direct)
    assert missing.status_code == 422 and missing.json()["detail"][0]["loc"] == ["body", "image_model"]
    assert not memory_keyring.store


def test_modelark_bad_key_never_echoed_or_saved(api, memory_keyring, monkeypatch):
    def unauthorized(url, **kwargs):
        return httpx2.Response(401, text=kwargs["headers"]["Authorization"], request=httpx2.Request("GET", url))
    monkeypatch.setattr(httpx2, "get", unauthorized)
    direct = PROFILE | {"image_provider": "modelark", "image_model": illustration.MODELARK_MODEL}
    for key in ("stub-invalid", {"malformed": "stub-invalid"}):
        response = api.post("/api/profiles", json=direct | {"modelark_key": key})
        assert response.status_code == 422 and "stub-invalid" not in response.text
    assert not memory_keyring.store


def test_generate_image_accepts_large_2k_png_and_surfaces_item_errors():
    import base64
    from types import SimpleNamespace
    from models import MAX_IMAGE_BYTES, ImageData, Profile

    profile = Profile(id="p", name="P", base_url="https://api.example/v1", model="m", image_provider="modelark", image_model=illustration.MODELARK_MODEL)

    def client_returning(data):
        res = SimpleNamespace(data=data)
        images_api = SimpleNamespace(generate=lambda **_: res)
        return SimpleNamespace(with_options=lambda **_: SimpleNamespace(images=images_api))

    # Over the 5 MB browser upload limit (e.g. a detailed 2K Seedream PNG) must still succeed.
    large_png = b"\x89PNG\r\n\x1a\n" + (b"\x00" * (MAX_IMAGE_BYTES + 1024))
    encoded = base64.b64encode(large_png).decode()
    out = providers.generate_image(client_returning([SimpleNamespace(b64_json=encoded)]), profile, "hi", "local")
    assert isinstance(out, ImageData) and out.media_type == "image/png" and out.data == encoded

    # Empty data and nested item errors give clear ValueErrors instead of IndexError/TypeError.
    with pytest.raises(ValueError, match="no image data"):
        providers.generate_image(client_returning([]), profile, "hi", "local")
    with pytest.raises(ValueError, match="filtered by safety"):
        providers.generate_image(client_returning([SimpleNamespace(b64_json=None, error={"message": "filtered by safety"})]), profile, "hi", "local")

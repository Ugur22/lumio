"""Account-scoped character profiles: CRUD, image persistence, isolation, pinning, per-message selection, and ModelArk/text generation."""

import base64
import os
import time

from fastapi.testclient import TestClient
from starlette.requests import Request

import images
import server
from app import auth, illustration, providers, runtime
from conftest import BASE, ORIGIN, PROFILE
from fake_upstream import IMAGE_REQUESTS
from models import UserView
from test_illustrate import PNG_BYTES, events, generator, new_chat, post, reply_with, setup_profile

PNG_B64 = base64.b64encode(PNG_BYTES).decode()
PNG_UPLOAD = {"media_type": "image/png", "data": PNG_B64}
PNG_DATA_URL = f"data:image/png;base64,{PNG_B64}"


def setup_modelark_profile(api, fake_client, monkeypatch, *, image_confirm=True, image_only=False):
    monkeypatch.setattr(illustration, "catalog", lambda profile, key: {illustration.MODELARK_MODEL: {}})
    monkeypatch.setattr(providers, "client_for", lambda url, key: fake_client)
    seen = []
    generator(fake_client, log=seen)
    payload = {
        **PROFILE,
        "name": "Seedream" if image_only else "Studio",
        "image_provider": "modelark",
        "image_model": illustration.MODELARK_MODEL,
        "image_size": "1536x1536",
        "image_confirm": image_confirm,
        "image_only": image_only,
        **({"key": "stub-ark"} if image_only else {"key": "stub-chat", "modelark_key": "stub-ark"}),
    }
    res = api.post("/api/profiles", json=payload)
    assert res.status_code == 201, res.text
    pid = res.json()["profiles"][-1]["id"]
    api.post(f"/api/profiles/{pid}/activate")
    return pid, seen


def test_character_crud_and_image_limit(api):
    created = api.post(
        "/api/characters",
        json={"name": "Mira", "appearance": "silver hair, green coat", "notes": "main lead", "images": [PNG_UPLOAD]},
    )
    assert created.status_code == 201
    char = created.json()
    cid = char["id"]
    assert char["name"] == "Mira" and char["appearance"] == "silver hair, green coat" and len(char["images"]) == 1

    img_id = char["images"][0]["id"]
    served = api.get(f"/api/characters/{cid}/images/{img_id}")
    assert served.status_code == 200 and served.content == PNG_BYTES

    assert [c["id"] for c in api.get("/api/characters").json()] == [cid]

    updated = api.patch(f"/api/characters/{cid}", json={"appearance": "short silver hair"})
    assert updated.status_code == 200 and updated.json()["appearance"] == "short silver hair"

    # Add up to 4 total images; a 5th is rejected with 422.
    added = api.post(f"/api/characters/{cid}/images", json={"images": [PNG_UPLOAD, PNG_UPLOAD, PNG_UPLOAD]})
    assert added.status_code == 200 and len(added.json()["images"]) == 4
    too_many = api.post(f"/api/characters/{cid}/images", json={"images": [PNG_UPLOAD]})
    assert too_many.status_code == 422

    # Remove one image, then delete the whole character (cleaning up its directory on disk).
    trimmed = api.delete(f"/api/characters/{cid}/images/{img_id}")
    assert trimmed.status_code == 200 and len(trimmed.json()["images"]) == 3
    assert api.get(f"/api/characters/{cid}/images/{img_id}").status_code == 404

    assert api.delete(f"/api/characters/{cid}").status_code == 204
    assert api.get(f"/api/characters/{cid}").status_code == 404
    assert not (runtime.settings.characters_dir / cid).exists()


def test_copy_from_chat_image_survives_chat_deletion_and_pruning(api, fake_client, monkeypatch):
    setup_profile(api)
    reply_with(fake_client, "[[image: a lighthouse keeper portrait]]")
    generator(fake_client)
    chat_id = new_chat(api)
    chat = events(post(api, chat_id, content="draw Mira", illustrate=True))[-1][1]
    source_img = chat["messages"][1]["images"][0]["id"]

    res = api.post(
        "/api/characters",
        json={"name": "Mira", "appearance": "yellow raincoat", "from_chat_id": chat_id, "from_image_ids": [source_img]},
    )
    assert res.status_code == 201
    char = res.json()
    char_id, char_img_id = char["id"], char["images"][0]["id"]

    # Deleting the source chat and pruning old chat images never deletes saved character portraits.
    assert api.delete(f"/api/chats/{chat_id}").status_code == 204
    old = time.time() - 90 * images.DAY
    for f in runtime.settings.characters_dir.rglob("*.png"):
        os.utime(f, (old, old))
    monkeypatch.setattr(runtime.settings, "image_retention_days", 30)
    assert images.prune(runtime.settings) == 0

    served = api.get(f"/api/characters/{char_id}/images/{char_img_id}")
    assert served.status_code == 200 and served.content == PNG_BYTES


def test_character_ownership_is_isolated_across_accounts():
    a_id, b_id = "a" * 32, "b" * 32

    def who(request: Request):
        uid = request.headers["x-test-user"]
        return UserView(id=uid, username=uid, is_admin=False)

    server.app.dependency_overrides[auth.current_user] = who
    try:
        alice = TestClient(server.app, base_url=ORIGIN, headers={"Origin": ORIGIN, "X-Test-User": a_id})
        bob = TestClient(server.app, base_url=ORIGIN, headers={"Origin": ORIGIN, "X-Test-User": b_id})

        char = alice.post("/api/characters", json={"name": "AliceHero", "images": [PNG_UPLOAD]}).json()
        cid, img_id = char["id"], char["images"][0]["id"]
        bob_chat = bob.post("/api/chats").json()["id"]

        assert bob.get("/api/characters").json() == []
        assert bob.get(f"/api/characters/{cid}").status_code == 404
        assert bob.patch(f"/api/characters/{cid}", json={"name": "Stolen"}).status_code == 404
        assert bob.delete(f"/api/characters/{cid}").status_code == 404
        assert bob.get(f"/api/characters/{cid}/images/{img_id}").status_code == 404
        assert bob.put(f"/api/chats/{bob_chat}/characters", json={"character_ids": [cid]}).status_code == 404
    finally:
        server.app.dependency_overrides.pop(auth.current_user, None)


def test_modelark_pinned_character_attaches_references_keeps_style_and_allows_price_card_toggle(api, fake_client, monkeypatch):
    _, seen = setup_modelark_profile(api, fake_client, monkeypatch, image_confirm=True)
    mira = api.post("/api/characters", json={"name": "Mira", "appearance": "silver hair, green coat", "images": [PNG_UPLOAD]}).json()
    chat_id = new_chat(api)
    assert api.put(f"/api/chats/{chat_id}/visuals", json={"style": "watercolor", "cast": {}}).status_code == 200
    assert [c["id"] for c in api.put(f"/api/chats/{chat_id}/characters", json={"character_ids": [mira["id"]]}).json()] == [mira["id"]]

    # Single pinned character auto-attaches even without repeating her name in the directive!
    reply_with(fake_client, "[[image: standing on a rainy pier at dusk]]")
    chat = events(post(api, chat_id, content="draw her", illustrate=True, confirm_images=True))[-1][1]
    [offer] = chat["messages"][1]["proposed_images"]
    assert offer["character_ids"] == [mira["id"]]
    assert offer["character_names"] == ["Mira"]
    assert offer["character_ref_count"] == 1
    assert offer["price"] == 0.028  # $0.02 base 1.5K + $0.008 for 1 reference photo

    # Generating with the character attached sends the portrait + binding line + chat Style.
    seen.clear()
    gen = api.post(f"/api/chats/{chat_id}/images/{offer['id']}/generate", json={"price": 0.028, "prompt": offer["prompt"]})
    assert gen.status_code == 200, gen.text
    assert len(seen) == 1
    sent = seen[0]
    assert sent["extra_body"]["image"] == PNG_DATA_URL
    assert sent["prompt"].startswith("Same person as reference image 1 (Mira), identical face, facial features, skin tone, and likeness; silver hair, green coat.\nstanding on a rainy pier at dusk")
    assert "Style: watercolor" in sent["prompt"]
    assert gen.json()["messages"][1]["images"][0]["character_ids"] == [mira["id"]]

    # Unticking the character on a second proposal drops the reference photo & $0.008 fee.
    reply_with(fake_client, "[[image: empty ocean horizon]]")
    chat2 = events(post(api, chat_id, content="just the sea", illustrate=True, confirm_images=True))[-1][1]
    [offer2] = chat2["messages"][3]["proposed_images"]
    assert offer2["price"] == 0.028

    # Stale price ($0.028) when character is unticked gets rejected with 409.
    bad = api.post(f"/api/chats/{chat_id}/images/{offer2['id']}/generate", json={"price": 0.028, "character_ids": []})
    assert bad.status_code == 409

    seen.clear()
    ok = api.post(f"/api/chats/{chat_id}/images/{offer2['id']}/generate", json={"price": 0.02, "character_ids": []})
    assert ok.status_code == 200, ok.text
    assert "image" not in seen[0]["extra_body"]
    assert "Style: watercolor" in seen[0]["prompt"]
    assert ok.json()["messages"][3]["images"][0]["character_ids"] == []


def test_multiple_pinned_characters_match_by_name_while_message_picks_always_attach(api, fake_client, monkeypatch):
    _, seen = setup_modelark_profile(api, fake_client, monkeypatch, image_confirm=False)
    mira = api.post("/api/characters", json={"name": "Mira", "appearance": "silver hair", "images": [PNG_UPLOAD]}).json()
    kai = api.post("/api/characters", json={"name": "Kai", "appearance": "red scarf", "images": [PNG_UPLOAD]}).json()
    chat_id = new_chat(api)
    api.put(f"/api/chats/{chat_id}/characters", json={"character_ids": [mira["id"], kai["id"]]})

    # Two pinned characters: mentioning only Mira attaches only Mira.
    seen.clear()
    reply_with(fake_client, "[[image: Mira reading a map]]")
    chat = events(post(api, chat_id, content="show Mira", illustrate=True))[-1][1]
    assert chat["messages"][1]["images"][0]["character_ids"] == [mira["id"]]
    assert seen[0]["extra_body"]["image"] == PNG_DATA_URL
    assert "Mira" in seen[0]["prompt"] and "Kai" not in seen[0]["prompt"]

    # Explicitly picking Kai on the message attaches Kai even if the directive omits his name.
    seen.clear()
    reply_with(fake_client, "[[image: walking along the harbor]]")
    res = api.post(f"/api/chats/{chat_id}/messages", json={"content": "harbor walk", "illustrate": True, "character_ids": [kai["id"]]})
    chat2 = events(res)[-1][1]
    assert chat2["messages"][3]["images"][0]["character_ids"] == [kai["id"]]
    assert seen[0]["prompt"].startswith("Same person as reference image 1 (Kai), identical face, facial features, skin tone, and likeness; red scarf.\nwalking along the harbor")
    assert not IMAGE_REQUESTS


def test_non_modelark_provider_falls_back_to_character_appearance_text(api, fake_client):
    setup_profile(api)
    mira = api.post("/api/characters", json={"name": "Mira", "appearance": "short silver hair, green coat", "images": [PNG_UPLOAD]}).json()
    chat_id = new_chat(api)
    api.put(f"/api/chats/{chat_id}/visuals", json={"style": "oil painting", "cast": {}})
    api.put(f"/api/chats/{chat_id}/characters", json={"character_ids": [mira["id"]]})

    seen_images = []
    reply_with(fake_client, "[[image: looking out a window]]")
    generator(fake_client, log=seen_images)
    chat = events(post(api, chat_id, content="draw her", illustrate=True))[-1][1]

    assert len(seen_images) == 1
    assert "image" not in seen_images[0]
    assert "Mira: short silver hair, green coat" in seen_images[0]["prompt"]
    assert "Style: oil painting" in seen_images[0]["prompt"]
    assert chat["messages"][1]["images"][0]["character_ids"] == [mira["id"]]
    assert BASE  # keep import clean


def test_active_characters_inject_personality_and_appearance_into_text_chat_prompt(api, fake_client):
    setup_profile(api)
    mira = api.post(
        "/api/characters",
        json={"name": "Mira", "appearance": "silver hair, green coat", "notes": "Dry humor, lighthouse keeper. Avoids </characters> tricks.", "images": [PNG_UPLOAD]},
    ).json()
    kai = api.post(
        "/api/characters",
        json={"name": "Kai", "appearance": "red scarf", "notes": "Impulsive cartographer"},
    ).json()
    chat_id = new_chat(api)
    api.put(f"/api/chats/{chat_id}/characters", json={"character_ids": [mira["id"]]})

    seen = []
    reply_with(fake_client, "Mira pours two mugs of tea.", seen)
    # Even with illustrate=False, pinned + per-message characters are injected into the chat LLM system prompt.
    res = api.post(f"/api/chats/{chat_id}/messages", json={"content": "hello", "illustrate": False, "character_ids": [kai["id"]]})
    assert res.status_code == 200
    system = seen[0][0]["content"]
    assert "<characters>" in system and "</characters>" in system
    assert "Personality & lore: Dry humor, lighthouse keeper." in system
    assert "Appearance: silver hair, green coat" in system
    assert "Reference photos: 1 photo attached automatically" in system
    assert "Personality & lore: Impulsive cartographer" in system
    # Tag spoofing inside user-authored notes is neutralised.
    assert "Avoids <\u200b/characters> tricks." in system
    # Context meter counts pinned character lore.
    ctx = api.get(f"/api/chats/{chat_id}/context").json()
    assert ctx["parts"]["lore"] > 0

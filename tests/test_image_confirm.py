import pytest
from fake_upstream import IMAGE_FAILURES, IMAGE_REQUESTS, RECEIVED
from test_illustrate import STORY, events, new_chat, post, reply_with, setup_profile

from app import illustration, providers, runtime

MARK = "draw [[fake:visuals]]"


def active_path(api):
    return "/api/profiles/" + api.get("/api/profiles").json()["active"]


def propose(api, cid, mark=MARK):
    evs = events(post(api, cid, content=mark, illustrate=True, confirm_images=True))
    return evs[-1][1]["messages"][-1]


def generate(api, cid, offer, **body):
    return api.post(f"/api/chats/{cid}/images/{offer['id']}/generate", json={"price": offer["price"]} | body)


def test_nothing_is_generated_until_the_price_is_accepted(api, scene):
    message = propose(api, scene)
    [offer] = message["proposed_images"]
    assert not IMAGE_REQUESTS and not message["images"] and f"[[img:{offer['id']}]]" in message["content"]
    assert (offer["price"], offer["model"], offer["size"]) == (0.03, "seedream-v5-5", "1024x1024")
    assert api.get(f"/api/chats/{scene}").json()["messages"][-1]["proposed_images"] == [offer]
    assert api.get(f"/api/chats/{scene}/visuals").json()["estimated_spend"] == 0

    api.put(f"/api/chats/{scene}/visuals", json={"style": "ink"})
    response = generate(api, scene, offer)
    assert response.status_code == 200, response.text
    saved = response.json()["messages"][-1]
    assert not saved["proposed_images"] and f"[[img:{saved['images'][0]['id']}]]" in saved["content"]
    assert [r["prompt"] for r in IMAGE_REQUESTS] == ["Mira by the lighthouse\nStyle: ink"]
    assert api.get(f"/api/chats/{scene}/images/{saved['images'][0]['id']}").status_code == 200
    assert api.get(f"/api/chats/{scene}/visuals").json()["estimated_spend"] == 0.03
    assert generate(api, scene, offer).status_code == 404 and len(IMAGE_REQUESTS) == 1


@pytest.mark.parametrize("off", ["client", "profile"])
def test_older_clients_and_the_setting_keep_generating_directly(api, scene, off):
    if off == "profile":
        assert api.patch(active_path(api), json={"image_confirm": False}).json()["profiles"][-1]["image_confirm"] is False
    message = events(post(api, scene, content=MARK, illustrate=True, confirm_images=off == "profile"))[-1][1]["messages"][-1]
    assert len(IMAGE_REQUESTS) == 1 and message["images"] and not message["proposed_images"]


def test_a_changed_price_asks_again(api, scene):
    [offer] = propose(api, scene)["proposed_images"]
    api.patch(active_path(api), json={"image_size": "1792x1024"})
    assert generate(api, scene, offer).status_code == 409 and not IMAGE_REQUESTS
    [updated] = api.get(f"/api/chats/{scene}").json()["messages"][-1]["proposed_images"]
    assert updated == offer | {"size": "1792x1024", "price": 0.06}
    assert generate(api, scene, offer).status_code == 409 and not IMAGE_REQUESTS
    assert generate(api, scene, updated).status_code == 200


def test_an_unknown_price_can_be_accepted(api, scene, monkeypatch):
    monkeypatch.setattr(illustration, "price", lambda profile, key, edit=False: None)
    [offer] = propose(api, scene)["proposed_images"]
    assert offer["price"] is None
    assert generate(api, scene, offer).status_code == 200


def test_a_failed_attempt_keeps_the_card(api, scene, monkeypatch):
    monkeypatch.setattr(illustration.time, "sleep", lambda _: None)
    [offer] = propose(api, scene)["proposed_images"]
    IMAGE_FAILURES.extend([(429, {"error": {"message": "usage limit"}})] * 2)
    failed = generate(api, scene, offer)
    assert failed.status_code == 502 and "(429)" in failed.json()["detail"] and "usage limit" in failed.json()["detail"]
    assert api.get(f"/api/chats/{scene}").json()["messages"][-1]["proposed_images"] == [offer]
    assert generate(api, scene, offer).status_code == 200


def test_a_suggestion_is_priced_before_it_is_retried(api, scene):
    [offer] = propose(api, scene)["proposed_images"]
    IMAGE_FAILURES.append((422, {"error": "policy", "retryable": False, "suggested_prompt": "Moonrise"}))
    message = generate(api, scene, offer).json()["messages"][-1]
    [failure] = message["failed_images"]
    assert not message["proposed_images"]
    message = api.post(f"/api/chats/{scene}/images/{failure['id']}/retry?propose=true").json()["messages"][-1]
    [again] = message["proposed_images"]
    assert not message["failed_images"] and again["price"] == 0.03 and len(IMAGE_REQUESTS) == 1
    api.put(f"/api/chats/{scene}/visuals", json={"style": "ink"})
    assert generate(api, scene, again).status_code == 200
    assert IMAGE_REQUESTS[-1]["prompt"] == "Moonrise"


def test_skip_removes_the_card_and_its_marker(api, scene):
    [offer] = propose(api, scene)["proposed_images"]
    path = f"/api/chats/{scene}/images/{offer['id']}/proposal"
    message = api.delete(path).json()["messages"][-1]
    assert not message["proposed_images"] and "[[" not in message["content"] and "The end." in message["content"]
    assert api.delete(path).status_code == 404 and not IMAGE_REQUESTS


def test_the_model_still_sees_the_directive_it_wrote(api, scene):
    propose(api, scene)
    post(api, scene, content="go on", illustrate=True, confirm_images=True)
    assert "[[image: **Mira** by the lighthouse]]" in str(RECEIVED[-1]["messages"])


def test_budget_blocks_accepting_and_stops_new_offers(api, scene):
    api.patch(active_path(api), json={"image_budget": 1})
    [first] = propose(api, scene)["proposed_images"]
    [second] = propose(api, scene)["proposed_images"]
    assert generate(api, scene, first).status_code == 200
    refused = generate(api, scene, second)
    assert refused.status_code == 409 and "budget reached" in refused.json()["detail"]
    assert not propose(api, scene)["proposed_images"] and len(IMAGE_REQUESTS) == 1


def test_a_busy_chat_refuses_and_keeps_the_card(api, scene):
    [offer] = propose(api, scene)["proposed_images"]
    lease = runtime.db.acquire(scene, owner="local")
    try:
        assert generate(api, scene, offer).status_code == 409
    finally:
        lease.release()
    assert generate(api, scene, offer).status_code == 200


def test_ids_of_other_chats_are_not_found(api, scene):
    [offer] = propose(api, scene)["proposed_images"]
    assert generate(api, new_chat(api), offer).status_code == 404 and not IMAGE_REQUESTS


def test_a_failure_says_whether_it_was_charged(api, scene):
    [offer] = propose(api, scene)["proposed_images"]
    IMAGE_FAILURES.append((422, {"error": "policy", "retryable": False, "recommended_model": "other", "credits_refunded": False}))
    detail = generate(api, scene, offer).json()["detail"]
    assert "Credits were not refunded." in detail and "other" in detail


def test_an_unreachable_price_list_leaves_the_card_alone(api, scene, monkeypatch):
    [offer] = propose(api, scene)["proposed_images"]
    with monkeypatch.context() as offline:
        offline.setattr(illustration, "catalog", lambda profile, key: None)
        assert generate(api, scene, offer).status_code == 503 and not IMAGE_REQUESTS
    assert api.get(f"/api/chats/{scene}").json()["messages"][-1]["proposed_images"] == [offer]
    assert generate(api, scene, offer).status_code == 200


def test_one_reply_never_offers_more_than_the_budget(api, fake_client, image_catalog):
    pid = setup_profile(api)
    api.patch("/api/profiles/" + pid, json={"image_budget": 1})
    reply_with(fake_client, STORY)
    message = events(post(api, new_chat(api), content="go", illustrate=True, confirm_images=True))[-1][1]["messages"][-1]
    assert len(message["proposed_images"]) == 1


@pytest.mark.parametrize(("published", "sent"), [(None, 4000), (32_000, 4000), (1500, 1500), ("many", 4000), (0, 4000)])
def test_a_long_description_is_drawn_up_to_what_the_model_takes(api, scene, monkeypatch, published, sent):
    long = "x" * 4000
    monkeypatch.setattr("fake_upstream.ILLUSTRATE_PIECES", [f"[[image: {long}]]"])
    known = illustration.catalog
    monkeypatch.setattr(illustration, "catalog", lambda *a: {
        name: spec | {"constraints": {"promptCharacterLimit": published}} for name, spec in known(*a).items()})
    [offer] = propose(api, scene, "draw [[fake:illustrate]]")["proposed_images"]
    assert offer["prompt"] == "x" * sent and offer["max_chars"] == (1500 if published == 1500 else 5000)
    assert generate(api, scene, offer, prompt="x" * (offer["max_chars"] + 1)).status_code == 422 and not IMAGE_REQUESTS
    response = generate(api, scene, offer)
    assert response.status_code == 200, response.text
    assert IMAGE_REQUESTS[-1]["prompt"] == response.json()["messages"][-1]["images"][0]["prompt"] == offer["prompt"]


def test_a_description_over_the_limit_is_refused(api, scene):
    [offer] = propose(api, scene)["proposed_images"]
    assert generate(api, scene, offer, prompt="x" * 5001).status_code == 422 and not IMAGE_REQUESTS


def test_a_picked_shape_is_drawn_at_its_own_price(api, scene, monkeypatch):
    monkeypatch.setattr("app.providers.VENICE_HOST", "fake-upstream.test")
    [offer] = propose(api, scene)["proposed_images"]
    prices = {s["size"]: s["price"] for s in offer["sizes"]}
    assert prices == {"1792x1024": 0.06, "1536x1024": 0.04, "1024x1024": 0.03, "1024x1536": 0.04, "1024x1792": 0.06}
    assert generate(api, scene, offer, size="1792x1024").status_code == 409 and not IMAGE_REQUESTS
    assert generate(api, scene, offer, size="512x512", price=0.03).status_code == 422 and not IMAGE_REQUESTS
    assert generate(api, scene, offer, size="1792x1024", price=0.06).status_code == 200
    assert IMAGE_REQUESTS[-1]["size"] == "1792x1024"
    assert api.get(f"/api/chats/{scene}/visuals").json()["estimated_spend"] == 0.06
    assert api.get("/api/profiles").json()["profiles"][-1]["image_size"] == "1024x1024"


@pytest.mark.parametrize(("own", "sizes"), [("auto", ["auto", *illustration.CARD_SIZES]), ("512x512", ["1792x1024", "1536x1024", "512x512", "1024x1536", "1024x1792"])])
def test_the_size_set_in_providers_is_always_among_the_shapes(api, scene, monkeypatch, own, sizes):
    monkeypatch.setattr("app.providers.VENICE_HOST", "fake-upstream.test")
    api.patch(active_path(api), json={"image_size": own})
    [offer] = propose(api, scene)["proposed_images"]
    assert offer["size"] == own and [s["size"] for s in offer["sizes"]] == sizes


def test_no_shapes_for_a_provider_that_takes_no_size(api, scene):
    [offer] = propose(api, scene)["proposed_images"]
    assert offer["sizes"] == [] and generate(api, scene, offer, size="1792x1024", price=0.06).status_code == 422 and not IMAGE_REQUESTS


def test_a_card_from_before_the_shapes_can_still_be_accepted(api, scene, monkeypatch):
    [offer] = propose(api, scene)["proposed_images"]
    monkeypatch.setattr("app.providers.VENICE_HOST", "fake-upstream.test")
    assert generate(api, scene, offer).status_code == 200


def test_modelark_offers_1_5k_2k_and_3k_shapes_and_venice_refuses_them(api, scene, image_catalog, memory_keyring, monkeypatch):
    sdk = providers.get_client(None, None)
    monkeypatch.setattr(providers, "client_for", lambda url, key: sdk)
    monkeypatch.setattr("app.providers.VENICE_HOST", "fake-upstream.test")
    assert api.patch(active_path(api), json={"image_size": "2688x896"}).status_code == 422
    image_catalog.append({"id": illustration.MODELARK_MODEL})
    patch = api.patch(active_path(api), json={"image_provider": "modelark", "image_model": illustration.MODELARK_MODEL, "modelark_key": "stub-direct"})
    assert patch.status_code == 200, patch.text
    [offer] = propose(api, scene)["proposed_images"]
    assert offer["size"] == "1536x1536" and offer["price"] == 0.02
    prices = {s["size"]: s["price"] for s in offer["sizes"]}
    assert list(prices) == list(illustration.MODELARK_CARD_SIZES)
    assert all(prices[s] == 0.02 for s in illustration.MODELARK_STANDARD_SIZES)
    assert all(prices[s] == 0.035 for s in illustration.MODELARK_HD_SIZES)
    assert all(prices[s] == 0.079 for s in illustration.MODELARK_3K_SIZES)
    for size in illustration.MODELARK_3K_SIZES:
        width, height = map(int, size.split("x"))
        assert width * height <= 2880**2, f"{size} is over ModelArk's pixel limit"
    assert generate(api, scene, offer, size="3456x1152", price=0.035).status_code == 200
    assert IMAGE_REQUESTS[-1]["size"] == "3456x1152"
    assert api.get(f"/api/chats/{scene}/visuals").json()["estimated_spend"] == 0.035
    [offer] = propose(api, scene)["proposed_images"]
    assert generate(api, scene, offer, size="3840x2160", price=0.079).status_code == 200
    assert IMAGE_REQUESTS[-1]["size"] == "3840x2160"
    assert api.get(f"/api/chats/{scene}/visuals").json()["estimated_spend"] == 0.114

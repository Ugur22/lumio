"""The shared shot library: reusable scene texts, scoped to one account."""

import pytest
from fastapi.testclient import TestClient
from starlette.requests import Request

import server
import storage_shots
from app import auth, runtime
from conftest import ORIGIN
from models import MAX_PICTURE_CHARS, UserView

RAILING = {"name": "Railing, midday", "text": "Waist-up, both hands on hips. Behind: white metal railing."}


@pytest.fixture(autouse=True)
def empty_library():
    with runtime.db._tx() as conn:
        conn.execute("DELETE FROM shots")


def test_a_shot_can_be_saved_listed_changed_and_deleted(api):
    created = api.post("/api/shots", json=RAILING)
    assert created.status_code == 201
    shot = created.json()
    assert (shot["name"], shot["text"]) == (RAILING["name"], RAILING["text"])
    assert [s["id"] for s in api.get("/api/shots").json()] == [shot["id"]]

    renamed = api.patch(f"/api/shots/{shot['id']}", json={"name": "Balcony"})
    assert renamed.status_code == 200
    assert (renamed.json()["name"], renamed.json()["text"]) == ("Balcony", RAILING["text"])

    assert api.delete(f"/api/shots/{shot['id']}").status_code == 204
    assert api.get("/api/shots").json() == []
    assert api.delete(f"/api/shots/{shot['id']}").status_code == 404


def test_editing_a_shot_does_not_move_it_in_the_list(api):
    first = api.post("/api/shots", json=RAILING).json()["id"]
    second = api.post("/api/shots", json={"name": "Café", "text": "By the window."}).json()["id"]

    api.patch(f"/api/shots/{first}", json={"text": "Changed."})

    assert [s["id"] for s in api.get("/api/shots").json()] == [second, first]


@pytest.mark.parametrize("bad", [{"name": "  "}, {"text": " \n "}, {"name": "x" * 61}, {"text": "x" * (MAX_PICTURE_CHARS + 1)}])
def test_empty_or_oversized_shots_are_refused(api, bad):
    assert api.post("/api/shots", json={**RAILING, **bad}).status_code == 422
    assert api.get("/api/shots").json() == []


def test_the_library_has_a_limit(api, monkeypatch):
    monkeypatch.setattr(storage_shots, "MAX_SHOTS_PER_USER", 1)
    assert api.post("/api/shots", json=RAILING).status_code == 201
    assert api.post("/api/shots", json=RAILING).status_code == 409


def test_shots_are_isolated_across_accounts():
    def who(request: Request):
        uid = request.headers["x-test-user"]
        return UserView(id=uid, username=uid, is_admin=False)

    server.app.dependency_overrides[auth.current_user] = who
    try:
        alice, bob = (
            TestClient(server.app, base_url=ORIGIN, headers={"Origin": ORIGIN, "X-Test-User": uid * 32}) for uid in ("a", "b")
        )
        shot = alice.post("/api/shots", json=RAILING).json()["id"]

        assert bob.get("/api/shots").json() == []
        assert bob.patch(f"/api/shots/{shot}", json={"name": "Stolen"}).status_code == 404
        assert bob.delete(f"/api/shots/{shot}").status_code == 404
        assert alice.get("/api/shots").json()[0]["name"] == RAILING["name"]
    finally:
        server.app.dependency_overrides.pop(auth.current_user, None)

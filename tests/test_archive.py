"""Archive and restore chats: API, storage ordering, pin/send guards, DB upgrade, and migration."""

import sqlite3
import time

import pytest

import chat_migration
import storage
from models import LOCAL_USER, Chat


def new_chat(api, title: str | None = None) -> dict:
    chat = api.post("/api/chats").json()
    if title:
        chat = api.patch(f"/api/chats/{chat['id']}", json={"title": title}).json()
    return chat


def test_archive_and_restore_round_trip(api):
    first = new_chat(api, "Old scene")
    second = new_chat(api, "New scene")
    original_updated = first["updated"]

    archived = api.put(f"/api/chats/{first['id']}/archive", json={"archived": True})
    assert archived.status_code == 200
    body = archived.json()
    assert body["archived"] is True
    assert body["archived_at"] is not None
    # Archiving must not touch updated so restoring returns the chat to its original date group.
    assert body["updated"] == original_updated

    active_ids = [c["id"] for c in api.get("/api/chats").json()]
    assert active_ids == [second["id"]]

    archived_list = api.get("/api/chats?archived=true").json()
    assert [c["id"] for c in archived_list] == [first["id"]]
    assert archived_list[0]["archived"] is True
    assert archived_list[0]["archived_at"] is not None

    # Restoring puts it back in active chats without changing updated.
    restored = api.put(f"/api/chats/{first['id']}/archive", json={"archived": False})
    assert restored.status_code == 200
    assert restored.json()["archived"] is False
    assert restored.json()["archived_at"] is None
    assert restored.json()["updated"] == original_updated
    assert [c["id"] for c in api.get("/api/chats").json()] == [second["id"], first["id"]]
    assert api.get("/api/chats?archived=true").json() == []


def test_archived_chats_are_ordered_most_recently_archived_first(api):
    a = new_chat(api, "First")
    b = new_chat(api, "Second")
    api.put(f"/api/chats/{a['id']}/archive", json={"archived": True})
    time.sleep(0.01)
    api.put(f"/api/chats/{b['id']}/archive", json={"archived": True})

    listed = api.get("/api/chats?archived=true").json()
    assert [c["id"] for c in listed] == [b["id"], a["id"]]


def test_archiving_unpins_and_pinning_archived_chat_is_refused(api):
    chat = new_chat(api, "Pinned story")
    pinned = api.put(f"/api/chats/{chat['id']}/pin", json={"pinned": True})
    assert pinned.status_code == 200 and pinned.json()["pinned"] is True

    archived = api.put(f"/api/chats/{chat['id']}/archive", json={"archived": True})
    assert archived.status_code == 200
    assert archived.json()["archived"] is True
    assert archived.json()["pinned"] is False

    refused = api.put(f"/api/chats/{chat['id']}/pin", json={"pinned": True})
    assert refused.status_code == 409
    assert "Restore" in refused.json()["detail"]


def test_sending_message_to_archived_chat_returns_409(api, fake_client):
    chat = new_chat(api, "Archived tale")
    api.put(f"/api/chats/{chat['id']}/archive", json={"archived": True})

    res = api.post(f"/api/chats/{chat['id']}/messages", json={"content": "hello"})
    assert res.status_code == 409
    assert "Restore" in res.json()["detail"]


def test_archive_missing_chat_returns_404(api):
    res = api.put(f"/api/chats/{'a' * 32}/archive", json={"archived": True})
    assert res.status_code == 404


def test_archived_chats_still_count_toward_chat_limit(tmp_path):
    store = storage.Store(tmp_path / "chats.db")
    chat = store.create_chat(None, owner="u1", max_chats=1)
    store.set_archived(chat.id, True, owner="u1")

    with pytest.raises(storage.ChatLimit):
        store.create_chat(None, owner="u1", max_chats=1)


def test_database_without_archived_at_column_upgrades_cleanly(tmp_path):
    db_path = tmp_path / "legacy.db"
    store = storage.Store(db_path)
    chat = store.create_chat(None, owner=LOCAL_USER.id)

    # Simulate an older DB table lacking the archived_at column.
    conn = sqlite3.connect(db_path)
    conn.execute("ALTER TABLE chats DROP COLUMN archived_at")
    conn.commit()
    conn.close()

    upgraded = storage.Store(db_path)
    active = upgraded.list_chats(owner=LOCAL_USER.id)
    assert [c.id for c in active] == [chat.id]
    assert active[0].archived is False
    assert upgraded.list_chats(owner=LOCAL_USER.id, archived=True) == []

    archived = upgraded.set_archived(chat.id, True, owner=LOCAL_USER.id)
    assert archived.archived is True
    assert [c.id for c in upgraded.list_chats(owner=LOCAL_USER.id, archived=True)] == [chat.id]


def test_chat_migration_round_trips_archived_status(tmp_path):
    src_db = tmp_path / "src.db"
    export_dir = tmp_path / "exported"
    dst_db = tmp_path / "dst.db"

    store = storage.Store(src_db)
    chat = Chat(id="1" * 32, title="Tucked away")
    store.insert_chat(chat, owner=LOCAL_USER.id)
    archived = store.set_archived(chat.id, True, owner=LOCAL_USER.id)

    assert chat_migration.export_chats(src_db, export_dir) == 1
    report = chat_migration.import_chats(export_dir, dst_db, apply=True, owner=LOCAL_USER.id)
    assert report.ok
    assert report.imported == [chat.id]

    reloaded = storage.Store(dst_db).get_chat(chat.id, owner=LOCAL_USER.id)
    assert reloaded.archived is True
    assert reloaded.archived_at == archived.archived_at

"""Helpers shared by the storage modules."""

import sqlite3
from datetime import datetime, timezone

from models import Chat, utcnow


def _ts(value: datetime) -> str:
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)  # the app only ever wrote UTC; never guess the machine's zone
    return value.astimezone(timezone.utc).isoformat(timespec="microseconds")


def upgrade_pins(conn: sqlite3.Connection) -> None:
    if "pinned_at" not in {r["name"] for r in conn.execute("PRAGMA table_info(chats)")}:
        conn.execute("ALTER TABLE chats ADD COLUMN pinned_at TEXT")


class PinsMixin:
    def set_pinned(self, chat_id: str, pinned: bool, *, owner: str) -> Chat:
        """Pins or unpins a chat without altering `updated`, so unpinning returns it to its original date group."""
        from storage import ChatNotFound

        with self._tx() as conn:
            pinned_at = _ts(utcnow()) if pinned else None
            if conn.execute("UPDATE chats SET pinned_at=? WHERE id=? AND owner=?", (pinned_at, chat_id, owner)).rowcount == 0:
                raise ChatNotFound(chat_id)
            return self._load(conn, chat_id, owner)[0]

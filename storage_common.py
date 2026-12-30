"""Helpers and chat flag/settings mixins shared by the storage modules."""

import json
import sqlite3
from datetime import datetime, timezone

from models import Chat, ImageRef, LoreEntry, utcnow


class InvalidUpdate(Exception):
    """The update is not valid for the chat as it is now; the message is shown to the user."""


def _ts(value: datetime) -> str:
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)  # the app only ever wrote UTC; never guess the machine's zone
    return value.astimezone(timezone.utc).isoformat(timespec="microseconds")


def upgrade_pins(conn: sqlite3.Connection) -> None:
    if "pinned_at" not in {r["name"] for r in conn.execute("PRAGMA table_info(chats)")}:
        conn.execute("ALTER TABLE chats ADD COLUMN pinned_at TEXT")


def upgrade_archives(conn: sqlite3.Connection) -> None:
    if "archived_at" not in {r["name"] for r in conn.execute("PRAGMA table_info(chats)")}:
        conn.execute("ALTER TABLE chats ADD COLUMN archived_at TEXT")


class PinsMixin:
    def set_pinned(self, chat_id: str, pinned: bool, *, owner: str) -> Chat:
        """Pins or unpins a chat without altering `updated`, so unpinning returns it to its original date group."""
        from storage import ChatNotFound

        with self._tx() as conn:
            row = conn.execute("SELECT archived_at FROM chats WHERE id=? AND owner=?", (chat_id, owner)).fetchone()
            if row is None:
                raise ChatNotFound(chat_id)
            if pinned and row["archived_at"] is not None:
                raise InvalidUpdate("Restore this chat before pinning it")
            pinned_at = _ts(utcnow()) if pinned else None
            conn.execute("UPDATE chats SET pinned_at=? WHERE id=? AND owner=?", (pinned_at, chat_id, owner))
            return self._load(conn, chat_id, owner)[0]


class ArchivesMixin:
    def set_archived(self, chat_id: str, archived: bool, *, owner: str) -> Chat:
        """Archives or restores a chat without altering `updated`, so restoring returns it to its original date group."""
        from storage import ChatNotFound

        with self._tx() as conn:
            if archived:
                cursor = conn.execute(
                    "UPDATE chats SET archived_at=?, pinned_at=NULL WHERE id=? AND owner=?",
                    (_ts(utcnow()), chat_id, owner),
                )
            else:
                cursor = conn.execute(
                    "UPDATE chats SET archived_at=NULL WHERE id=? AND owner=?",
                    (chat_id, owner),
                )
            if cursor.rowcount == 0:
                raise ChatNotFound(chat_id)
            return self._load(conn, chat_id, owner)[0]


class ChatSettingsMixin:
    def update_story(self, chat_id: str, bible: str, lore: list[LoreEntry], *, owner: str) -> Chat:
        values = {
            "bible": bible,
            "lore": json.dumps([e.model_dump(mode="json") for e in lore], ensure_ascii=False),
            "last_usage": None,  # measured against the old prompt
        }
        with self._tx() as conn:
            self._update(conn, chat_id, owner, values, bump=True)
            return self._load(conn, chat_id, owner)[0]

    def update_behavior(self, chat_id: str, values: dict, set_profile: bool, profile_id: str | None, *, owner: str) -> Chat:
        """`values` are the sampling and prompt fields; the provider changes only when `set_profile`."""
        from storage import ChatNotFound

        with self._tx() as conn:
            current = conn.execute("SELECT profile_id FROM chats WHERE id=? AND owner=?", (chat_id, owner)).fetchone()
            if current is None:
                raise ChatNotFound(chat_id)
            values = {**values, "last_usage": None}
            if set_profile:
                if profile_id != current["profile_id"]:
                    values["model"] = values["context_window"] = None  # a model ID only makes sense on its own provider
                values["profile_id"] = profile_id
            self._update(conn, chat_id, owner, values, bump=True)
            return self._load(conn, chat_id, owner)[0]

    def update_model(self, chat_id: str, model: str | None, context_window: int | None, pin_profile: str | None, *, owner: str) -> Chat:
        """`pin_profile` is stored only if the chat still follows the default provider."""
        from storage import ChatNotFound

        with self._tx() as conn:
            current = conn.execute("SELECT profile_id FROM chats WHERE id=? AND owner=?", (chat_id, owner)).fetchone()
            if current is None:
                raise ChatNotFound(chat_id)
            values = {"model": model, "context_window": context_window if model else None, "last_usage": None}
            if model and pin_profile and current["profile_id"] is None:
                values["profile_id"] = pin_profile
            self._update(conn, chat_id, owner, values, bump=True)
            return self._load(conn, chat_id, owner)[0]

    def update_summary(self, chat_id: str, summary: str, upto: int, *, owner: str) -> Chat:
        from storage import ChatNotFound

        with self._tx() as conn:
            # First, so a validation error never tells another user that the chat exists.
            if conn.execute("SELECT 1 FROM chats WHERE id=? AND owner=?", (chat_id, owner)).fetchone() is None:
                raise ChatNotFound(chat_id)
            count = conn.execute("SELECT COUNT(*) FROM messages WHERE chat_id=?", (chat_id,)).fetchone()[0]
            if upto > count:
                raise InvalidUpdate("summary_upto is beyond the end of the chat")
            if upto and not summary.strip():
                raise InvalidUpdate("Write a summary before hiding earlier messages")
            self._update(conn, chat_id, owner, {"summary": summary, "summary_upto": upto, "last_usage": None}, bump=True)
            return self._load(conn, chat_id, owner)[0]


class UnscopedMixin:
    """Internal unscoped/lookup helpers for chat_migration, startup claims, and tests (never exposed directly to routes)."""

    def chat_ids(self) -> set[str]:
        with self._read() as conn:
            return {r["id"] for r in conn.execute("SELECT id FROM chats")}

    def get_chat_unscoped(self, chat_id: str) -> Chat:
        from storage import ChatNotFound

        with self._read() as conn:
            row = conn.execute("SELECT * FROM chats WHERE id=?", (chat_id,)).fetchone()
            if row is None:
                raise ChatNotFound(chat_id)
            return self._build(conn, row)[0]

    def count_unowned(self) -> int:
        with self._read() as conn:
            return conn.execute("SELECT COUNT(*) FROM chats WHERE owner IS NULL").fetchone()[0]

    def claim_unowned(self, owner: str) -> int:
        """Gives every chat that has no owner to `owner`; the only way a NULL owner is ever replaced."""
        with self._tx() as conn:
            return conn.execute("UPDATE chats SET owner=? WHERE owner IS NULL", (owner,)).rowcount

    def find_image(self, chat_id: str, image_id: str, *, owner: str) -> ImageRef | None:
        from storage import ChatNotFound

        with self._read() as conn:
            if conn.execute("SELECT 1 FROM chats WHERE id=? AND owner=?", (chat_id, owner)).fetchone() is None:
                raise ChatNotFound(chat_id)
            rows = conn.execute("SELECT images FROM messages WHERE chat_id=? AND instr(images, ?) > 0", (chat_id, image_id))
            for row in rows:
                for ref in json.loads(row["images"]):
                    if ref["id"] == image_id:
                        return ImageRef(**ref)
        return None

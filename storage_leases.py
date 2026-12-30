"""Generation leases and key-value metadata for SQLite storage."""

import logging
import os
import sqlite3
import threading
import time
import uuid

log = logging.getLogger("dolphinllm")

# A generation lease that is not renewed for this long is treated as left behind by a crashed process.
LEASE_TTL = 60.0
LEASE_BEAT = 15.0


class ChatBusy(Exception):
    """A reply is already being generated in this chat."""


class LeaseLost(Exception):
    """The generation no longer holds its chat's lease (it expired or another request took over), so its reply is not saved."""


class Lease:
    """The right to generate in one chat. Renewed by a thread until released, so a slow web lookup,
    a long stream or a stalled event loop cannot let it lapse; a crashed process stops renewing and it expires."""

    def __init__(self, store, chat_id: str, token: str, owner: str):
        self.chat_id = chat_id
        self.owner = owner  # whoever acquired it; the save re-checks that this user still owns the chat
        self._store = store
        self._token = token
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._beat, name=f"lease-{chat_id[:8]}", daemon=True)

    def _beat(self) -> None:
        while not self._stop.wait(self._store.lease_beat):
            try:
                if not self._store._renew(self.chat_id, self._token):
                    log.warning("Generation lease for chat %s was lost", self.chat_id)
                    return
            except sqlite3.Error:
                log.warning("Could not renew the generation lease for chat %s", self.chat_id)

    def holds(self, conn: sqlite3.Connection) -> bool:
        """Whether this lease is still the chat's live one. Only meaningful inside the transaction that acts on it."""
        row = conn.execute("SELECT token, expires FROM generations WHERE chat_id=?", (self.chat_id,)).fetchone()
        return row is not None and row["token"] == self._token and row["expires"] > time.time()

    def release(self) -> None:
        """Idempotent and safe after the lease expired or was taken over: only deletes its own row."""
        if self._stop.is_set():
            return
        self._stop.set()
        try:
            self._store._release(self.chat_id, self._token)
        except sqlite3.Error:
            log.warning("Could not release the generation lease for chat %s; it expires on its own", self.chat_id)


class LeasesMixin:
    def get_meta(self, key: str) -> str | None:
        with self._read() as conn:
            row = conn.execute("SELECT value FROM meta WHERE key=?", (key,)).fetchone()
        return row["value"] if row else None

    def set_meta(self, key: str, value: str) -> None:
        with self._tx() as conn:
            conn.execute("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", (key, value))

    def acquire(self, chat_id: str, *, owner: str) -> Lease:
        """Takes the chat's generation lease, waiting up to `acquire_wait` seconds, or raises ChatBusy.
        Another user's chat raises ChatNotFound, before anything about its lease is revealed."""
        deadline = time.monotonic() + self.acquire_wait
        while True:
            try:
                return self._try_acquire(chat_id, owner)
            except ChatBusy:
                if time.monotonic() >= deadline:
                    raise
                time.sleep(0.05)

    def _try_acquire(self, chat_id: str, owner: str) -> Lease:
        """One attempt. An expired lease (crashed owner) is taken over."""
        from storage import ChatNotFound

        token = uuid.uuid4().hex
        with self._tx() as conn:
            if conn.execute("SELECT 1 FROM chats WHERE id=? AND owner=?", (chat_id, owner)).fetchone() is None:
                raise ChatNotFound(chat_id)
            now = time.time()
            held = conn.execute("SELECT expires FROM generations WHERE chat_id=?", (chat_id,)).fetchone()
            if held is not None and held["expires"] > now:
                raise ChatBusy(chat_id)
            conn.execute(
                "INSERT OR REPLACE INTO generations (chat_id, token, pid, expires) VALUES (?,?,?,?)",
                (chat_id, token, os.getpid(), now + self.lease_ttl),
            )
        lease = Lease(self, chat_id, token, owner)
        lease._thread.start()
        return lease

    def _renew(self, chat_id: str, token: str) -> bool:
        # An expired lease stays expired: another request may already be deciding to take it over.
        with self._tx() as conn:
            now = time.time()
            cursor = conn.execute(
                "UPDATE generations SET expires=? WHERE chat_id=? AND token=? AND expires>?",
                (now + self.lease_ttl, chat_id, token, now),
            )
            return cursor.rowcount > 0

    def _release(self, chat_id: str, token: str) -> None:
        with self._tx() as conn:
            conn.execute("DELETE FROM generations WHERE chat_id=? AND token=?", (chat_id, token))

    def count_chats(self, *, owner: str) -> int:
        with self._read() as conn:
            return conn.execute("SELECT COUNT(*) FROM chats WHERE owner=?", (owner,)).fetchone()[0]

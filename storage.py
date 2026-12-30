"""SQLite storage for chats.

Accounts and trials live in storage_accounts.py and storage_trials.py as mixins of Store; their public names are re-exported here.

Every operation opens its own connection and runs one short transaction, so nothing here is ever held
open across an LLM call or a stream. Writers touch only the columns they mean to change and messages are
appended, so concurrent requests (threads or Uvicorn workers) cannot overwrite each other's work.
"""

import json
import sqlite3
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

from models import Chat, ChatSummary, Message, Usage, utcnow
from storage_accounts import (  # noqa: F401  re-exported: callers use storage.<name>
    ANCHOR_DAYS,
    INVITE_DAYS,
    POOLS,
    UNUSABLE_PASSWORD,
    Account,
    AccountsMixin,
    IdentityExists,
    InvalidInvite,
    SignupFull,
    SignupThrottled,
    UsernameTaken,
)
from storage_characters import (  # noqa: F401
    CharacterImageLimit,
    CharacterLimit,
    CharacterNotFound,
    CharactersMixin,
    upgrade_characters,
)
from storage_common import (  # noqa: F401  re-exported: callers use storage.<name>
    ArchivesMixin,
    ChatSettingsMixin,
    InvalidUpdate,
    PinsMixin,
    UnscopedMixin,
    _ts,
    upgrade_archives,
    upgrade_pins,
)
from storage_invites import InvitesMixin, upgrade_invites
from storage_leases import (  # noqa: F401  re-exported: callers use storage.<name>
    LEASE_BEAT,
    LEASE_TTL,
    ChatBusy,
    Lease,
    LeaseLost,
    LeasesMixin,
)
from storage_schema import _INDEXES, _SCHEMA, _UPDATABLE
from storage_shots import ShotLimit, ShotNotFound, ShotsMixin, upgrade_shots  # noqa: F401
from storage_trials import Trial, TrialCall, TrialExhausted, TrialFull, TrialsMixin, upgrade_pools  # noqa: F401  re-exported like the above
from storage_visuals import VisualsMixin, message_visuals, upgrade_visuals

# 2: accounts (users, sessions, invites, login_attempts tables and chats.owner). The release before accounts understands 1
# and refuses a newer file, so rolling back onto this database fails loudly instead of serving every user's chats unscoped.
# 3: free trials (identities, trial_anchors, trials, trial_usage). Builds before it refuse a version-3 file for the same reason.
# 4: trial pools (trials.pool, trial_usage per (day, pool), invites.kind). Builds before it would accept a trial invite for a
# password registration and count every pool's calls as one, so they refuse a version-4 file too.
# 5: revocable invites (invites.id, note, created_by, revoked_at). Builds before it would redeem a revoked invite.
SCHEMA_VERSION = 5
DEFAULT_TITLE = "New chat"
BUSY_SECONDS = 10.0


class ChatNotFound(Exception):
    pass


class ChatLimit(Exception):
    """The owner already has max_chats chats."""


class Store(
    AccountsMixin,
    InvitesMixin,
    TrialsMixin,
    VisualsMixin,
    PinsMixin,
    ArchivesMixin,
    ChatSettingsMixin,
    UnscopedMixin,
    LeasesMixin,
    CharactersMixin,
    ShotsMixin,
):
    def __init__(self, path: Path, lease_ttl: float = LEASE_TTL, lease_beat: float = LEASE_BEAT, acquire_wait: float = 0.0):
        self.path = Path(path)
        # How long acquire() waits for a held lease before giving up: Stop followed by an instant resend
        # reaches the server while the stopped request is still saving its partial reply.
        self.acquire_wait = acquire_wait
        self.lease_ttl = lease_ttl
        self.lease_beat = lease_beat
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._init()

    # --- connections ------------------------------------------------------------------------

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.path, timeout=BUSY_SECONDS, isolation_level=None)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys=ON")
        return conn

    @contextmanager
    def _tx(self) -> Iterator[sqlite3.Connection]:
        """One write transaction. IMMEDIATE takes the write lock up front, so a read-then-write never deadlocks."""
        conn = self._connect()
        try:
            conn.execute("BEGIN IMMEDIATE")
            try:
                yield conn
            except BaseException:
                conn.execute("ROLLBACK")
                raise
            conn.execute("COMMIT")
        finally:
            conn.close()

    @contextmanager
    def _read(self) -> Iterator[sqlite3.Connection]:
        """A snapshot, so a chat and its messages are read consistently."""
        conn = self._connect()
        try:
            conn.execute("BEGIN")
            yield conn
        finally:
            conn.close()

    def _init(self) -> None:
        conn = self._connect()
        try:
            conn.execute("PRAGMA journal_mode=WAL")  # persistent: readers never block the writer
            conn.execute("BEGIN IMMEDIATE")
            version = conn.execute("PRAGMA user_version").fetchone()[0]
            if version > SCHEMA_VERSION:
                conn.execute("ROLLBACK")
                raise RuntimeError(f"{self.path} has schema version {version}; this build understands {SCHEMA_VERSION}")
            for statement in _SCHEMA:
                conn.execute(statement)
            if "owner" not in {r["name"] for r in conn.execute("PRAGMA table_info(chats)")}:
                conn.execute("ALTER TABLE chats ADD COLUMN owner TEXT")  # chats from before accounts stay NULL until claimed at startup
            upgrade_pools(conn)
            upgrade_invites(conn)
            upgrade_visuals(conn); upgrade_pins(conn); upgrade_archives(conn); upgrade_characters(conn); upgrade_shots(conn)
            for statement in _INDEXES:
                conn.execute(statement)
            conn.execute(f"PRAGMA user_version={SCHEMA_VERSION}")
            conn.execute("COMMIT")
        finally:
            conn.close()

    @staticmethod
    def _load(conn: sqlite3.Connection, chat_id: str, owner: str | None) -> tuple[Chat, int]:
        """`owner` None matches nothing (SQL NULL never equals), so a missing owner can never read another user's chat.
        Another user's chat is reported exactly like a missing one."""
        row = conn.execute("SELECT * FROM chats WHERE id=? AND owner=?", (chat_id, owner)).fetchone()
        if row is None:
            raise ChatNotFound(chat_id)
        return Store._build(conn, row)

    @staticmethod
    def _build(conn: sqlite3.Connection, row: sqlite3.Row) -> tuple[Chat, int]:
        chat_id = row["id"]
        messages = [
            Message(
                role=m["role"],
                content=m["content"],
                created=m["created"],
                images=json.loads(m["images"]),
                sources=json.loads(m["sources"]),
                query=m["query"],
                **json.loads(m["visuals"]),
            )
            for m in conn.execute("SELECT * FROM messages WHERE chat_id=? ORDER BY seq", (chat_id,))
        ]
        chat = Chat(
            id=row["id"],
            title=row["title"],
            created=row["created"],
            updated=row["updated"],
            messages=messages,
            bible=row["bible"],
            lore=json.loads(row["lore"]),
            summary=row["summary"],
            summary_upto=row["summary_upto"],
            last_usage=None if row["last_usage"] is None else Usage(prompt_tokens=row["last_usage"]),
            system_prompt=row["system_prompt"],
            temperature=row["temperature"],
            top_p=row["top_p"],
            frequency_penalty=row["frequency_penalty"],
            max_tokens=row["max_tokens"],
            profile_id=row["profile_id"],
            model=row["model"],
            context_window=row["context_window"],
            pinned=bool(row["pinned_at"]),
            archived=bool(row["archived_at"]),
            archived_at=row["archived_at"],
        )
        return chat, row["settings_rev"]

    def get_chat(self, chat_id: str, *, owner: str) -> Chat:
        return self.get_chat_rev(chat_id, owner=owner)[0]

    def get_chat_rev(self, chat_id: str, *, owner: str) -> tuple[Chat, int]:
        """The chat plus its settings revision, which a generation keeps to tell later settings edits from its own."""
        with self._read() as conn:
            return self._load(conn, chat_id, owner)

    def list_chats(self, *, owner: str, archived: bool = False) -> list[ChatSummary]:
        if archived:
            where = "c.owner=? AND c.archived_at IS NOT NULL"
            order = "c.archived_at DESC, c.updated DESC"
        else:
            where = "c.owner=? AND c.archived_at IS NULL"
            order = "(c.pinned_at IS NOT NULL) DESC, c.pinned_at DESC, c.updated DESC"
        with self._read() as conn:
            rows = conn.execute(
                "SELECT c.id, c.title, c.updated, c.pinned_at, c.archived_at, "
                "(SELECT COUNT(*) FROM messages m WHERE m.chat_id = c.id) AS n "
                f"FROM chats c WHERE {where} ORDER BY {order}",
                (owner,),
            ).fetchall()
        return [
            ChatSummary(
                id=r["id"],
                title=r["title"],
                updated=r["updated"],
                message_count=r["n"],
                pinned=bool(r["pinned_at"]),
                archived=bool(r["archived_at"]),
                archived_at=r["archived_at"],
            )
            for r in rows
        ]

    @staticmethod
    def _insert_message(conn: sqlite3.Connection, chat_id: str, seq: int, m: Message) -> None:
        conn.execute(
            "INSERT INTO messages (chat_id, seq, role, content, created, images, sources, query, visuals) VALUES (?,?,?,?,?,?,?,?,?)",
            (
                chat_id,
                seq,
                m.role,
                m.content,
                _ts(m.created),
                json.dumps([i.model_dump(mode="json") for i in m.images], ensure_ascii=False),
                json.dumps([s.model_dump(mode="json") for s in m.sources], ensure_ascii=False),
                m.query, message_visuals(m),
            ),
        )

    def insert_chat(self, chat: Chat, *, owner: str | None = None, max_chats: int | None = None) -> bool:
        """Stores a chat exactly as given (timestamps included). False when the id already exists, so imports can be re-run.

        `owner` is None only for imports, whose chats stay invisible to everyone until the startup claim gives them one."""
        with self._tx() as conn:
            # Counted in the transaction that inserts (BEGIN IMMEDIATE), so parallel creations cannot all pass the check.
            if max_chats is not None and conn.execute("SELECT COUNT(*) FROM chats WHERE owner=?", (owner,)).fetchone()[0] >= max_chats:
                raise ChatLimit(owner)
            pinned_at = _ts(chat.updated) if chat.pinned else None
            archived_at = _ts(chat.archived_at) if chat.archived_at else (_ts(chat.updated) if chat.archived else None)
            try:
                conn.execute(
                    "INSERT INTO chats (id, title, created, updated, bible, lore, summary, summary_upto, last_usage, system_prompt, "
                    "temperature, top_p, frequency_penalty, max_tokens, profile_id, model, context_window, owner, pinned_at, archived_at) "
                    "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                    (
                        chat.id,
                        chat.title,
                        _ts(chat.created),
                        _ts(chat.updated),
                        chat.bible,
                        json.dumps([e.model_dump(mode="json") for e in chat.lore], ensure_ascii=False),
                        chat.summary,
                        chat.summary_upto,
                        chat.last_usage.prompt_tokens if chat.last_usage else None,
                        chat.system_prompt,
                        chat.temperature,
                        chat.top_p,
                        chat.frequency_penalty,
                        chat.max_tokens,
                        chat.profile_id,
                        chat.model,
                        chat.context_window,
                        owner,
                        pinned_at,
                        archived_at,
                    ),
                )
            except sqlite3.IntegrityError:
                return False
            for seq, message in enumerate(chat.messages):
                self._insert_message(conn, chat.id, seq, message)
        return True

    @staticmethod
    def _update(conn: sqlite3.Connection, chat_id: str, owner: str, values: dict, bump: bool = False) -> None:
        """Sets only the given columns (names come from this module, never from a request)."""
        values = {**values, "updated": _ts(utcnow())}
        assert values.keys() <= _UPDATABLE, values.keys() - _UPDATABLE
        sets = ", ".join(f"{column}=?" for column in values) + (", settings_rev=settings_rev+1" if bump else "")
        if conn.execute(f"UPDATE chats SET {sets} WHERE id=? AND owner=?", [*values.values(), chat_id, owner]).rowcount == 0:
            raise ChatNotFound(chat_id)

    def create_chat(self, profile_id: str | None, *, owner: str, max_chats: int | None = None) -> Chat:
        if not owner:
            raise ValueError("a chat needs an owner")
        chat = Chat(id=uuid.uuid4().hex, profile_id=profile_id)
        self.insert_chat(chat, owner=owner, max_chats=max_chats)
        return chat

    def delete_chat(self, chat_id: str, *, owner: str) -> None:
        with self._tx() as conn:
            if conn.execute("DELETE FROM chats WHERE id=? AND owner=?", (chat_id, owner)).rowcount == 0:
                raise ChatNotFound(chat_id)

    def rename(self, chat_id: str, title: str, *, owner: str) -> Chat:
        with self._tx() as conn:
            self._update(conn, chat_id, owner, {"title": title})
            return self._load(conn, chat_id, owner)[0]

    def append_messages(
        self,
        chat_id: str,
        messages: list[Message],
        *,
        owner: str,
        title: str | None = None,
        usage: Usage | None = None,
        rev: int | None = None,
    ) -> Chat:
        """Adds messages at the end for callers that are not generating a reply (imports, seeding); a reply is saved with append_generated.

        `title` only applies to a still-empty chat that has its default title, so it never replaces a rename.
        `usage` is recorded only if no settings changed since `rev`: it was measured against an older prompt otherwise.
        Raises ChatNotFound when the chat was deleted meanwhile, so a finished reply cannot bring it back.
        """
        with self._tx() as conn:
            return self._append(conn, chat_id, owner, messages, title, usage, rev)

    def append_generated(
        self,
        lease: Lease,
        messages: list[Message],
        *,
        title: str | None = None,
        usage: Usage | None = None,
        rev: int | None = None,
    ) -> Chat:
        """append_messages for a generation: the same transaction checks that `lease` is still the chat's live lease.

        Raises LeaseLost before writing anything when it expired or another request took over, and ChatNotFound
        when the chat is gone or no longer belongs to the lease's owner (a deleted chat takes its lease row with it,
        so that is checked first).
        """
        with self._tx() as conn:
            return self._append(conn, lease.chat_id, lease.owner, messages, title, usage, rev, lease)

    def _append(
        self,
        conn: sqlite3.Connection,
        chat_id: str,
        owner: str,
        messages: list[Message],
        title: str | None,
        usage: Usage | None,
        rev: int | None,
        lease: Lease | None = None,
    ) -> Chat:
        row = conn.execute(
            "SELECT title, settings_rev, (SELECT COALESCE(MAX(seq), -1) + 1 FROM messages WHERE chat_id = ?) AS next_seq "
            "FROM chats WHERE id = ? AND owner = ?",
            (chat_id, chat_id, owner),
        ).fetchone()
        if row is None:
            raise ChatNotFound(chat_id)
        if lease is not None and not lease.holds(conn):
            raise LeaseLost(chat_id)
        for offset, message in enumerate(messages):
            self._insert_message(conn, chat_id, row["next_seq"] + offset, message)
        values: dict = {}
        if title and row["next_seq"] == 0 and row["title"] == DEFAULT_TITLE:
            values["title"] = title
        if usage is not None and (rev is None or rev == row["settings_rev"]):
            values["last_usage"] = usage.prompt_tokens
        self._update(conn, chat_id, owner, values)
        return self._load(conn, chat_id, owner)[0]

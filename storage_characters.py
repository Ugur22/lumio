import sqlite3
import uuid

from models import (
    MAX_CHARACTER_IMAGES,
    MAX_CHARACTERS_PER_USER,
    MAX_CHAT_CHARACTERS,
    Character,
    CharacterImage,
    utcnow,
)
from storage_common import _ts


class CharacterNotFound(Exception):
    pass


class CharacterLimit(Exception):
    pass


class CharacterImageLimit(Exception):
    pass


def upgrade_characters(conn: sqlite3.Connection) -> None:
    conn.execute("""CREATE TABLE IF NOT EXISTS characters (
        id TEXT PRIMARY KEY,
        owner TEXT NOT NULL,
        name TEXT NOT NULL,
        appearance TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        created TEXT NOT NULL,
        updated TEXT NOT NULL
    )""")
    conn.execute("CREATE INDEX IF NOT EXISTS characters_owner_updated ON characters(owner, updated DESC)")
    conn.execute("""CREATE TABLE IF NOT EXISTS character_images (
        id TEXT PRIMARY KEY,
        character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
        media_type TEXT NOT NULL,
        position INTEGER NOT NULL,
        created TEXT NOT NULL
    )""")
    conn.execute("CREATE INDEX IF NOT EXISTS character_images_char ON character_images(character_id, position)")
    conn.execute("""CREATE TABLE IF NOT EXISTS chat_characters (
        chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
        character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
        position INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (chat_id, character_id)
    )""")


class CharactersMixin:
    @staticmethod
    def _build_characters(conn: sqlite3.Connection, rows: list[sqlite3.Row]) -> list[Character]:
        if not rows:
            return []
        ids = [r["id"] for r in rows]
        placeholders = ",".join("?" * len(ids))
        img_rows = conn.execute(
            f"SELECT id, character_id, media_type, created FROM character_images "
            f"WHERE character_id IN ({placeholders}) ORDER BY position, created",
            ids,
        ).fetchall()
        by_char: dict[str, list[CharacterImage]] = {cid: [] for cid in ids}
        for ir in img_rows:
            by_char[ir["character_id"]].append(
                CharacterImage(id=ir["id"], media_type=ir["media_type"], created=ir["created"])
            )
        return [
            Character(
                id=r["id"],
                name=r["name"],
                appearance=r["appearance"],
                notes=r["notes"],
                images=by_char[r["id"]],
                created=r["created"],
                updated=r["updated"],
            )
            for r in rows
        ]

    def list_characters(self, *, owner: str) -> list[Character]:
        with self._read() as conn:
            rows = conn.execute(
                "SELECT * FROM characters WHERE owner=? ORDER BY updated DESC, created DESC",
                (owner,),
            ).fetchall()
            return self._build_characters(conn, rows)

    def get_character(self, character_id: str, *, owner: str) -> Character:
        with self._read() as conn:
            row = conn.execute(
                "SELECT * FROM characters WHERE id=? AND owner=?",
                (character_id, owner),
            ).fetchone()
            if row is None:
                raise CharacterNotFound(character_id)
            return self._build_characters(conn, [row])[0]

    def get_characters_by_ids(self, character_ids: list[str], *, owner: str) -> list[Character]:
        ordered = list(dict.fromkeys(character_ids))
        if not ordered:
            return []
        with self._read() as conn:
            placeholders = ",".join("?" * len(ordered))
            rows = conn.execute(
                f"SELECT * FROM characters WHERE owner=? AND id IN ({placeholders})",
                [owner, *ordered],
            ).fetchall()
            found = {c.id: c for c in self._build_characters(conn, rows)}
            return [found[cid] for cid in ordered if cid in found]

    def create_character(
        self,
        *,
        owner: str,
        name: str,
        appearance: str = "",
        notes: str = "",
        image_refs: list[CharacterImage] = (),
        character_id: str | None = None,
    ) -> Character:
        now = utcnow()
        cid = character_id or uuid.uuid4().hex
        with self._tx() as conn:
            count = conn.execute("SELECT COUNT(*) FROM characters WHERE owner=?", (owner,)).fetchone()[0]
            if count >= MAX_CHARACTERS_PER_USER:
                raise CharacterLimit(f"At most {MAX_CHARACTERS_PER_USER} characters per account.")
            if len(image_refs) > MAX_CHARACTER_IMAGES:
                raise CharacterImageLimit(f"At most {MAX_CHARACTER_IMAGES} images per character.")
            conn.execute(
                "INSERT INTO characters(id, owner, name, appearance, notes, created, updated) VALUES(?,?,?,?,?,?,?)",
                (cid, owner, name, appearance, notes, _ts(now), _ts(now)),
            )
            for pos, ref in enumerate(image_refs):
                conn.execute(
                    "INSERT INTO character_images(id, character_id, media_type, position, created) VALUES(?,?,?,?,?)",
                    (ref.id, cid, ref.media_type, pos, _ts(ref.created)),
                )
            row = conn.execute("SELECT * FROM characters WHERE id=?", (cid,)).fetchone()
            return self._build_characters(conn, [row])[0]

    def update_character(
        self,
        character_id: str,
        *,
        owner: str,
        name: str | None = None,
        appearance: str | None = None,
        notes: str | None = None,
    ) -> Character:
        now = utcnow()
        with self._tx() as conn:
            row = conn.execute(
                "SELECT * FROM characters WHERE id=? AND owner=?",
                (character_id, owner),
            ).fetchone()
            if row is None:
                raise CharacterNotFound(character_id)
            conn.execute(
                "UPDATE characters SET name=?, appearance=?, notes=?, updated=? WHERE id=? AND owner=?",
                (
                    row["name"] if name is None else name,
                    row["appearance"] if appearance is None else appearance,
                    row["notes"] if notes is None else notes,
                    _ts(now),
                    character_id,
                    owner,
                ),
            )
            updated = conn.execute("SELECT * FROM characters WHERE id=?", (character_id,)).fetchone()
            return self._build_characters(conn, [updated])[0]

    def delete_character(self, character_id: str, *, owner: str) -> None:
        with self._tx() as conn:
            cur = conn.execute("DELETE FROM characters WHERE id=? AND owner=?", (character_id, owner))
            if cur.rowcount == 0:
                raise CharacterNotFound(character_id)

    def add_character_images(self, character_id: str, refs: list[CharacterImage], *, owner: str) -> Character:
        now = utcnow()
        with self._tx() as conn:
            row = conn.execute(
                "SELECT * FROM characters WHERE id=? AND owner=?",
                (character_id, owner),
            ).fetchone()
            if row is None:
                raise CharacterNotFound(character_id)
            existing = conn.execute(
                "SELECT COUNT(*), COALESCE(MAX(position), -1) FROM character_images WHERE character_id=?",
                (character_id,),
            ).fetchone()
            count, max_pos = existing[0], existing[1]
            if count + len(refs) > MAX_CHARACTER_IMAGES:
                raise CharacterImageLimit(f"A character can have at most {MAX_CHARACTER_IMAGES} reference images.")
            for offset, ref in enumerate(refs, 1):
                conn.execute(
                    "INSERT INTO character_images(id, character_id, media_type, position, created) VALUES(?,?,?,?,?)",
                    (ref.id, character_id, ref.media_type, max_pos + offset, _ts(ref.created)),
                )
            conn.execute("UPDATE characters SET updated=? WHERE id=?", (_ts(now), character_id))
            updated = conn.execute("SELECT * FROM characters WHERE id=?", (character_id,)).fetchone()
            return self._build_characters(conn, [updated])[0]

    def delete_character_image(self, character_id: str, image_id: str, *, owner: str) -> tuple[Character, CharacterImage]:
        now = utcnow()
        with self._tx() as conn:
            row = conn.execute(
                "SELECT * FROM characters WHERE id=? AND owner=?",
                (character_id, owner),
            ).fetchone()
            if row is None:
                raise CharacterNotFound(character_id)
            img = conn.execute(
                "SELECT id, media_type, created FROM character_images WHERE id=? AND character_id=?",
                (image_id, character_id),
            ).fetchone()
            if img is None:
                raise CharacterNotFound(image_id)
            conn.execute("DELETE FROM character_images WHERE id=? AND character_id=?", (image_id, character_id))
            conn.execute("UPDATE characters SET updated=? WHERE id=?", (_ts(now), character_id))
            updated = conn.execute("SELECT * FROM characters WHERE id=?", (character_id,)).fetchone()
            removed = CharacterImage(id=img["id"], media_type=img["media_type"], created=img["created"])
            return self._build_characters(conn, [updated])[0], removed

    def find_character_image(self, character_id: str, image_id: str, *, owner: str) -> CharacterImage | None:
        with self._read() as conn:
            row = conn.execute(
                "SELECT ci.id, ci.media_type, ci.created FROM character_images ci "
                "JOIN characters c ON c.id = ci.character_id "
                "WHERE ci.character_id=? AND ci.id=? AND c.owner=?",
                (character_id, image_id, owner),
            ).fetchone()
            if row is None:
                return None
            return CharacterImage(id=row["id"], media_type=row["media_type"], created=row["created"])

    def get_chat_characters(self, chat_id: str, *, owner: str) -> list[Character]:
        from storage import ChatNotFound

        with self._read() as conn:
            if conn.execute("SELECT 1 FROM chats WHERE id=? AND owner=?", (chat_id, owner)).fetchone() is None:
                raise ChatNotFound(chat_id)
            rows = conn.execute(
                "SELECT c.* FROM characters c "
                "JOIN chat_characters cc ON cc.character_id = c.id "
                "WHERE cc.chat_id=? AND c.owner=? ORDER BY cc.position, c.created",
                (chat_id, owner),
            ).fetchall()
            return self._build_characters(conn, rows)

    def set_chat_characters(self, chat_id: str, character_ids: list[str], *, owner: str) -> list[Character]:
        from storage import ChatNotFound

        ordered = list(dict.fromkeys(character_ids))
        if len(ordered) > MAX_CHAT_CHARACTERS:
            raise CharacterLimit(f"At most {MAX_CHAT_CHARACTERS} characters can be pinned to a chat.")
        with self._tx() as conn:
            if conn.execute("SELECT 1 FROM chats WHERE id=? AND owner=?", (chat_id, owner)).fetchone() is None:
                raise ChatNotFound(chat_id)
            if ordered:
                placeholders = ",".join("?" * len(ordered))
                owned = {
                    r["id"]
                    for r in conn.execute(
                        f"SELECT id FROM characters WHERE owner=? AND id IN ({placeholders})",
                        [owner, *ordered],
                    )
                }
                missing = [cid for cid in ordered if cid not in owned]
                if missing:
                    raise CharacterNotFound(missing[0])
            conn.execute("DELETE FROM chat_characters WHERE chat_id=?", (chat_id,))
            for pos, cid in enumerate(ordered):
                conn.execute(
                    "INSERT INTO chat_characters(chat_id, character_id, position) VALUES(?,?,?)",
                    (chat_id, cid, pos),
                )
            rows = conn.execute(
                "SELECT c.* FROM characters c "
                "JOIN chat_characters cc ON cc.character_id = c.id "
                "WHERE cc.chat_id=? AND c.owner=? ORDER BY cc.position, c.created",
                (chat_id, owner),
            ).fetchall()
            return self._build_characters(conn, rows)

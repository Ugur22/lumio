import sqlite3
import uuid

from models import MAX_SHOTS_PER_USER, Shot, utcnow
from storage_common import _ts


class ShotNotFound(Exception):
    pass


class ShotLimit(Exception):
    pass


def upgrade_shots(conn: sqlite3.Connection) -> None:
    conn.execute("""CREATE TABLE IF NOT EXISTS shots (
        id TEXT PRIMARY KEY,
        owner TEXT NOT NULL,
        name TEXT NOT NULL,
        text TEXT NOT NULL,
        created TEXT NOT NULL,
        updated TEXT NOT NULL
    )""")
    conn.execute("CREATE INDEX IF NOT EXISTS shots_owner_created ON shots(owner, created DESC)")


def _shot(row: sqlite3.Row) -> Shot:
    return Shot(id=row["id"], name=row["name"], text=row["text"], created=row["created"], updated=row["updated"])


class ShotsMixin:
    def list_shots(self, *, owner: str) -> list[Shot]:
        # By creation, not last edit, so the chips keep their place while someone tweaks a shot.
        with self._read() as conn:
            rows = conn.execute("SELECT * FROM shots WHERE owner=? ORDER BY created DESC, id", (owner,)).fetchall()
            return [_shot(r) for r in rows]

    def create_shot(self, *, owner: str, name: str, text: str) -> Shot:
        now = utcnow()
        shot = Shot(id=uuid.uuid4().hex, name=name, text=text, created=now, updated=now)
        with self._tx() as conn:
            count = conn.execute("SELECT COUNT(*) FROM shots WHERE owner=?", (owner,)).fetchone()[0]
            if count >= MAX_SHOTS_PER_USER:
                raise ShotLimit(f"At most {MAX_SHOTS_PER_USER} shots per account.")
            conn.execute(
                "INSERT INTO shots(id, owner, name, text, created, updated) VALUES(?,?,?,?,?,?)",
                (shot.id, owner, name, text, _ts(now), _ts(now)),
            )
        return shot

    def update_shot(self, shot_id: str, *, owner: str, name: str | None = None, text: str | None = None) -> Shot:
        with self._tx() as conn:
            conn.execute(
                "UPDATE shots SET name=COALESCE(?, name), text=COALESCE(?, text), updated=? WHERE id=? AND owner=?",
                (name, text, _ts(utcnow()), shot_id, owner),
            )
            row = conn.execute("SELECT * FROM shots WHERE id=? AND owner=?", (shot_id, owner)).fetchone()
            if row is None:
                raise ShotNotFound(shot_id)
            return _shot(row)

    def delete_shot(self, shot_id: str, *, owner: str) -> None:
        with self._tx() as conn:
            if conn.execute("DELETE FROM shots WHERE id=? AND owner=?", (shot_id, owner)).rowcount == 0:
                raise ShotNotFound(shot_id)

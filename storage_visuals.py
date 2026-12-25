"""Visual briefs and image retry updates, scoped to the chat owner."""

import json
import sqlite3

from models import Chat, FailedImage, ImageRef, Message, ProposedImage, VisualBrief


def upgrade_visuals(conn: sqlite3.Connection) -> None:
    conn.execute("""CREATE TABLE IF NOT EXISTS chat_visuals (
        chat_id TEXT PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
        style TEXT NOT NULL DEFAULT '',
        "cast" TEXT NOT NULL DEFAULT '{}'
    )""")
    if "visuals" not in {r["name"] for r in conn.execute("PRAGMA table_info(messages)")}:
        conn.execute("ALTER TABLE messages ADD COLUMN visuals TEXT NOT NULL DEFAULT '{}'")


def message_visuals(message: Message) -> str:
    return message.model_dump_json(include={"failed_images", "proposed_images", "system_note"}, exclude_defaults=True)


class VisualsMixin:
    @staticmethod
    def _brief(conn, chat_id: str, owner: str) -> VisualBrief:
        from storage import ChatNotFound

        row = conn.execute(
            'SELECT v.style, v."cast" FROM chats c LEFT JOIN chat_visuals v ON v.chat_id=c.id WHERE c.id=? AND c.owner=?',
            (chat_id, owner),
        ).fetchone()
        if row is None:
            raise ChatNotFound(chat_id)
        return VisualBrief(style=row["style"] or "", cast=json.loads(row["cast"] or "{}"))

    def get_visuals(self, chat_id: str, *, owner: str) -> VisualBrief:
        with self._read() as conn:
            return self._brief(conn, chat_id, owner)

    def save_visuals(self, chat_id: str, brief: VisualBrief, *, owner: str, merge_cast: bool = False) -> VisualBrief:
        with self._tx() as conn:
            old = self._brief(conn, chat_id, owner)
            if merge_cast:
                brief = VisualBrief(style=old.style, cast=old.cast | brief.cast)
            conn.execute(
                'INSERT INTO chat_visuals(chat_id, style, "cast") VALUES(?,?,?) '
                'ON CONFLICT(chat_id) DO UPDATE SET style=excluded.style, "cast"=excluded."cast"',
                (chat_id, brief.style, json.dumps(brief.cast)),
            )
            return brief

    def replace_placeholder(
        self, lease, seq: int, image_id: str, result: ImageRef | FailedImage | ProposedImage | None, note: str | None = None, *, remove: bool = False,
    ) -> Chat:
        """Swaps a failed or proposed image for what came of it. Without a `result` it stays, unless `remove` is set."""
        from storage import LeaseLost

        with self._tx() as conn:
            chat, _ = self._load(conn, lease.chat_id, lease.owner)
            if not lease.holds(conn):
                raise LeaseLost()
            msg = chat.messages[seq]
            if result or remove:
                msg.failed_images = [f for f in msg.failed_images if f.id != image_id]
                msg.proposed_images = [p for p in msg.proposed_images if p.id != image_id]
                msg.content = msg.content.replace(f"[[img:{image_id}]]", f"[[img:{result.id}]]" if result else "")
                if isinstance(result, ImageRef):
                    msg.images.append(result)
                elif isinstance(result, FailedImage):
                    msg.failed_images.append(result)
                elif result:
                    msg.proposed_images.append(result)
            if note:
                msg.system_note = note
            self._save_pictures(conn, chat.id, seq, msg)
            return chat

    @staticmethod
    def _save_pictures(conn, chat_id: str, seq: int, msg: Message) -> None:
        conn.execute(
            "UPDATE messages SET content=?, images=?, visuals=? WHERE chat_id=? AND seq=?",
            (msg.content, json.dumps([i.model_dump(mode="json") for i in msg.images]), message_visuals(msg), chat_id, seq),
        )

    def add_proposal(self, lease, seq: int, offer: ProposedImage) -> Chat:
        """Puts a new price card at the end of message `seq`."""
        from storage import LeaseLost

        with self._tx() as conn:
            chat, _ = self._load(conn, lease.chat_id, lease.owner)
            if not lease.holds(conn):
                raise LeaseLost()
            msg = chat.messages[seq]
            msg.content = f"{msg.content.rstrip()}\n\n[[img:{offer.id}]]"
            msg.proposed_images.append(offer)
            self._save_pictures(conn, chat.id, seq, msg)
            return chat

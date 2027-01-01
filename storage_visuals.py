import json
import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime, timezone

from models import (
    Brainstorm, Chat, FailedImage, FailedVideo, ImageRef, MediaFilter, MediaItem, MediaKind, MediaLibraryPage,
    MediaSort, MediaStats, Message, ProposedImage, ProposedVideo, VideoRef, VisualBrief,
)


def _parse_dt(value: str) -> datetime:
    dt = datetime.fromisoformat(value)
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)


def _matches_query(item: MediaItem, needle: str) -> bool:
    if not needle:
        return True
    return any(
        needle in field.lower()
        for field in (item.prompt or "", item.chat_title, item.model or "", item.filename or "")
    )


def upgrade_visuals(conn: sqlite3.Connection) -> None:
    conn.execute("""CREATE TABLE IF NOT EXISTS chat_visuals (
        chat_id TEXT PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
        style TEXT NOT NULL DEFAULT '',
        "cast" TEXT NOT NULL DEFAULT '{}'
    )""")
    if "visuals" not in {r["name"] for r in conn.execute("PRAGMA table_info(messages)")}:
        conn.execute("ALTER TABLE messages ADD COLUMN visuals TEXT NOT NULL DEFAULT '{}'")


def message_visuals(message: Message) -> str:
    return message.model_dump_json(
        include={"failed_images", "proposed_images", "videos", "failed_videos", "proposed_videos", "system_note", "brainstorm"},
        exclude_defaults=True,
    )


def append_card(msg: Message, offer: ProposedImage) -> None:
    msg.content = f"{msg.content.rstrip()}\n\n[[img:{offer.id}]]"
    msg.proposed_images.append(offer)


def drop_waiting_card(msg: Message, offer_id: str) -> None:
    cards = len(msg.proposed_images) + len(msg.failed_images)
    msg.proposed_images = [p for p in msg.proposed_images if p.id != offer_id]
    msg.failed_images = [f for f in msg.failed_images if f.id != offer_id]
    if len(msg.proposed_images) + len(msg.failed_images) < cards:
        msg.content = msg.content.replace(f"[[img:{offer_id}]]", "").rstrip()


def drop_media(msg: Message, kind: MediaKind, media_id: str) -> list[ImageRef] | list[VideoRef]:
    """Takes a stored picture or video and its marker out of a message and returns the records it held. Cards stay."""
    field, tag = ("images", "img") if kind == "image" else ("videos", "vid")
    refs = getattr(msg, field)
    dropped = [r for r in refs if r.id == media_id]
    if dropped:
        setattr(msg, field, [r for r in refs if r.id != media_id])
    marker = f"[[{tag}:{media_id}]]"
    if marker in msg.content:
        msg.content = msg.content.replace(marker, "").rstrip().lstrip("\n")
    if kind == "image" and msg.brainstorm and msg.brainstorm.offer_id == media_id:
        msg.brainstorm = msg.brainstorm.model_copy(update={"offer_id": msg.brainstorm.id})  # as when its proposal is turned down
    return dropped


def store_message(conn: sqlite3.Connection, chat_id: str, seq: int, msg: Message) -> None:
    conn.execute(
        "UPDATE messages SET content=?, images=?, visuals=? WHERE chat_id=? AND seq=?",
        (msg.content, json.dumps([i.model_dump(mode="json") for i in msg.images]), message_visuals(msg), chat_id, seq),
    )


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

    @contextmanager
    def _edit_message(self, lease, seq: int) -> Iterator[tuple[Chat, Message]]:
        from storage import LeaseLost

        with self._tx() as conn:
            chat, _ = self._load(conn, lease.chat_id, lease.owner)
            if not lease.holds(conn):
                raise LeaseLost()
            msg = chat.messages[seq]
            yield chat, msg
            store_message(conn, chat.id, seq, msg)

    def delete_media(self, lease, kind: MediaKind, media_id: str) -> tuple[Chat, list[ImageRef] | list[VideoRef]]:
        """Removes a stored picture or video from every message of the chat. Messages stay, so positions do not shift.

        Returns the records removed, whose files the caller unlinks; none means the chat holds no such picture or video."""
        from storage import LeaseLost

        removed = []
        with self._tx() as conn:
            chat, _ = self._load(conn, lease.chat_id, lease.owner)
            if not lease.holds(conn):
                raise LeaseLost()
            if any(ref.id == media_id for m in chat.messages for ref in (m.images if kind == "image" else m.videos)):
                for seq, msg in enumerate(chat.messages):
                    before = msg.model_copy()
                    removed += drop_media(msg, kind, media_id)
                    if msg != before:
                        store_message(conn, chat.id, seq, msg)
        return chat, removed

    def replace_placeholder(
        self, lease, seq: int, image_id: str, result: ImageRef | FailedImage | ProposedImage | None, note: str | None = None, *, remove: bool = False,
    ) -> Chat:
        with self._edit_message(lease, seq) as (chat, msg):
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
                if msg.brainstorm and msg.brainstorm.offer_id == image_id:
                    msg.brainstorm = msg.brainstorm.model_copy(update={"offer_id": result.id if result else msg.brainstorm.id})
            if note:
                msg.system_note = note
        return chat

    def add_proposal(self, lease, seq: int, offer: ProposedImage) -> Chat:
        with self._edit_message(lease, seq) as (chat, msg):
            append_card(msg, offer)
        return chat

    def save_brainstorm(self, lease, seq: int, storm: Brainstorm, offer: ProposedImage | None = None) -> Chat:
        with self._edit_message(lease, seq) as (chat, msg):
            if storm.description_due and storm.offer_id:
                drop_waiting_card(msg, storm.offer_id)
            if offer:
                append_card(msg, offer)
                storm = storm.model_copy(update={"offer_id": offer.id, "description_due": False})
            msg.brainstorm = storm
        return chat

    def find_video(self, chat_id: str, video_id: str, *, owner: str) -> VideoRef | None:
        from storage import ChatNotFound

        with self._read() as conn:
            if conn.execute("SELECT 1 FROM chats WHERE id=? AND owner=?", (chat_id, owner)).fetchone() is None:
                raise ChatNotFound(chat_id)
            rows = conn.execute("SELECT visuals FROM messages WHERE chat_id=? AND instr(visuals, ?) > 0", (chat_id, video_id))
            for row in rows:
                for ref in json.loads(row["visuals"]).get("videos", ()):
                    if ref.get("id") == video_id:
                        return VideoRef(**ref)
        return None

    def media_stats(self, *, owner: str) -> MediaStats:
        """Counts what Lumio made for this user: only replies, because pictures on a user message are uploads."""
        with self._read() as conn:
            images, videos = (
                conn.execute(
                    f"SELECT COUNT(DISTINCT json_extract(ref.value, '$.id')) FROM chats c "
                    f"JOIN messages m ON m.chat_id = c.id AND m.role = 'assistant', json_each({refs}) ref WHERE c.owner = ?",
                    (owner,),
                ).fetchone()[0]
                for refs in ("m.images", "m.visuals, '$.videos'")
            )
        return MediaStats(images=images, videos=videos)

    def list_media(
        self,
        *,
        owner: str,
        kind: MediaFilter = "all",
        sort: MediaSort = "newest",
        q: str = "",
        limit: int = 60,
        offset: int = 0,
    ) -> MediaLibraryPage:
        """Returns all images and videos stored across the caller's chats, filtered and paginated."""
        needle = q.strip().lower()
        entries: list[tuple[tuple[datetime, str, int, int], MediaItem]] = []
        with self._read() as conn:
            rows = conn.execute(
                "SELECT c.id AS chat_id, c.title AS chat_title, c.archived_at, "
                "m.seq, m.role, m.created, m.images, m.visuals "
                "FROM chats c JOIN messages m ON m.chat_id = c.id "
                "WHERE c.owner = ? AND (m.images != '[]' OR instr(m.visuals, '\"videos\"') > 0)",
                (owner,),
            ).fetchall()

        for row in rows:
            chat_id = row["chat_id"]
            chat_title = row["chat_title"]
            archived = bool(row["archived_at"])
            seq = row["seq"]
            role = row["role"]
            msg_created = row["created"]
            order = 0

            for ref in json.loads(row["images"] or "[]"):
                created = _parse_dt(ref.get("created") or msg_created)
                item = MediaItem(
                    id=ref["id"],
                    kind="image",
                    chat_id=chat_id,
                    chat_title=chat_title,
                    archived=archived,
                    role=role,
                    message_index=seq,
                    media_type=ref.get("media_type", "image/png"),
                    created=created,
                    prompt=ref.get("prompt"),
                    model=ref.get("model"),
                    size=ref.get("size"),
                    edit_of=ref.get("edit_of"),
                    edit_sources=ref.get("edit_sources") or [],
                )
                if _matches_query(item, needle):
                    entries.append(((created, chat_id, seq, order), item))
                order += 1

            visuals = json.loads(row["visuals"] or "{}")
            for ref in visuals.get("videos", ()):
                created = _parse_dt(ref.get("created") or msg_created)
                item = MediaItem(
                    id=ref["id"],
                    kind="video",
                    chat_id=chat_id,
                    chat_title=chat_title,
                    archived=archived,
                    role=role,
                    message_index=seq,
                    media_type=ref.get("media_type", "video/mp4"),
                    created=created,
                    prompt=ref.get("prompt"),
                    model=ref.get("model"),
                    resolution=ref.get("resolution"),
                    ratio=ref.get("ratio"),
                    duration=ref.get("duration"),
                    audio=ref.get("audio"),
                    filename=ref.get("filename"),
                )
                if _matches_query(item, needle):
                    entries.append(((created, chat_id, seq, order), item))
                order += 1

        entries.sort(key=lambda pair: pair[0], reverse=(sort == "newest"))
        matched = [item for _, item in entries]
        images_count = sum(1 for item in matched if item.kind == "image")
        videos_count = len(matched) - images_count
        filtered = matched if kind == "all" else [item for item in matched if item.kind == kind]
        total = len(filtered)
        page = filtered[offset : offset + limit]
        return MediaLibraryPage(
            items=page,
            total=total,
            images=images_count,
            videos=videos_count,
            has_more=offset + len(page) < total,
        )

    def replace_video_placeholder(
        self, lease, seq: int, video_id: str, result: VideoRef | FailedVideo | ProposedVideo | None, note: str | None = None, *, remove: bool = False,
    ) -> Chat:
        with self._edit_message(lease, seq) as (chat, msg):
            if result or remove:
                msg.failed_videos = [f for f in msg.failed_videos if f.id != video_id]
                msg.proposed_videos = [p for p in msg.proposed_videos if p.id != video_id]
                msg.content = msg.content.replace(f"[[vid:{video_id}]]", f"[[vid:{result.id}]]" if result else "").rstrip()
                if isinstance(result, VideoRef):
                    msg.videos.append(result)
                elif isinstance(result, FailedVideo):
                    msg.failed_videos.append(result)
                elif result:
                    msg.proposed_videos.append(result)
            if note:
                msg.system_note = note
        return chat

    def add_video_proposal(self, lease, seq: int, offer: ProposedVideo) -> Chat:
        with self._edit_message(lease, seq) as (chat, msg):
            msg.content = f"{msg.content.rstrip()}\n\n[[vid:{offer.id}]]".lstrip()
            msg.proposed_videos.append(offer)
        return chat

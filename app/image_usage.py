import threading
from dataclasses import dataclass, field

from fastapi import HTTPException

from models import VisualBrief, Visuals

BUDGET_REACHED = "Illustration budget reached. Raise it in Visuals to continue."


@dataclass
class SessionUsage:
    count: int = 0
    pending: int = 0
    spent: float | None = 0
    notified: int = 0
    changed: threading.Condition = field(default_factory=threading.Condition)

    def view(self, brief: VisualBrief) -> Visuals:
        with self.changed:
            return Visuals(**brief.model_dump(), images_generated=self.count, estimated_spend=self.spent)

    def wait_for_slot(self, limit: int) -> bool:
        with self.changed:
            while self.count < limit <= self.count + self.pending:
                self.changed.wait()
            if limit and self.count >= limit:
                return False
            self.pending += 1
            return True

    def release(self) -> None:
        with self.changed:
            self.pending -= 1
            self.changed.notify_all()

    def charge(self, cost: float | None, generated: bool) -> None:
        with self.changed:
            self.count += int(generated)
            self.spent = None if cost is None or self.spent is None else round(self.spent + cost, 8)

    def full(self, limit: int, extra: int = 0) -> bool:
        with self.changed:
            return bool(limit) and self.count + extra >= limit

    def require_room(self, limit: int) -> None:
        if self.full(limit):
            raise HTTPException(409, BUDGET_REACHED)

    def note(self, limit: int) -> str | None:
        with self.changed:
            if limit and self.count >= limit and self.notified != limit:
                return f"Illustration budget reached ({limit}). Raise it in Visuals to continue."
        return None


_sessions: dict[tuple[str, str], SessionUsage] = {}


def session(chat_id: str, session_id: str) -> SessionUsage:
    return _sessions.setdefault((chat_id, session_id), SessionUsage())


def forget(chat_id: str) -> None:
    for key in list(_sessions):
        if key[0] == chat_id:
            _sessions.pop(key, None)

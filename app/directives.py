"""Filtering picture directives out of streamed text."""

from app.story import OPENER, scan_directives

_PARTIAL = tuple(OPENER[:n] for n in range(len(OPENER) - 1, 0, -1))


class DirectiveFilter:
    """Keeps [[image: ...]] directives out of the text streamed when no pictures are being made, so a client never
    shows a skeleton for one. It uses the same scan as the saved text (app/story.py), so what is streamed equals what is
    saved apart from tidy(). Holds back only what could still turn into a directive: a partial `[[image:` at the end of a
    chunk, or an opened directive until it closes or is known never to (blank line, second opener, length cap)."""

    def __init__(self) -> None:
        self.held = ""

    def feed(self, text: str) -> str:
        buf = self.held + text
        events, pending = scan_directives(buf, final=False)
        out, last = [], 0
        for start, end, _prompt in events:
            out.append(buf[last:start])
            last = end
        if pending is not None:
            out.append(buf[last:pending])
            self.held = buf[pending:]
            return "".join(out)
        rest = buf[last:]
        keep = next((len(p) for p in _PARTIAL if rest.endswith(p)), 0)
        out.append(rest[: len(rest) - keep])
        self.held = rest[len(rest) - keep :]
        return "".join(out)

    def finish(self) -> str:
        """The held tail at the end of the reply: a cut-off directive goes as strip_directives drops it from the saved text; a stray `[` stays."""
        held, self.held = self.held, ""
        if not held.startswith(OPENER):
            return held
        events, _ = scan_directives(held)
        out, last = [], 0
        for start, end, _prompt in events:
            out.append(held[last:start])
            last = end
        return "".join(out) + held[last:]

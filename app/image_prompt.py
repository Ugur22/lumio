"""Fitting a picture description, the chat's style and its cast into the image model's prompt limit."""

import re

from markdown_it import MarkdownIt

from app import story
from app.image_pricing import PROMPT_LIMIT
from app.logs import log
from models import VisualBrief

_SEP = r"(?:\s*,\s*(?:and\s+)?|\s+(?:and|\+|&)\s+|\s*[+&]\s*)"
_HASH_NUMBERS = rf"(#\s*\d{{1,6}}(?:(?:{_SEP}|\s+)#\s*\d{{1,6}})*)\b[\s:;,.–—-]*"
_BARE_NUMBERS_WITH_COLON = rf"(\d{{1,6}}(?:{_SEP}\d{{1,6}})*)\s*:\s*"
EDIT = re.compile(rf"edit\s*(?:{_HASH_NUMBERS}|{_BARE_NUMBERS_WITH_COLON})(.*)", re.I | re.S)
DIGITS = re.compile(r"\d{1,6}")
ROOM_KEPT_FOR_DIRECTIVE = 600
_markdown = MarkdownIt().enable("strikethrough")


def fit(lines: list[str], room: int) -> list[str]:
    room -= len(lines)
    sizes = {}
    for done, i in enumerate(sorted(range(len(lines)), key=lambda i: len(lines[i]))):
        sizes[i] = min(len(lines[i]), max(room, 0) // (len(lines) - done))
        room -= sizes[i]
    return [line[: sizes[i]] for i, line in enumerate(lines)]


def compose_prompt(
    directive: str,
    brief: VisualBrief,
    limit: int = PROMPT_LIMIT,
    extra_lines: list[str] = (),
    prefix_lines: list[str] = (),
) -> str:
    pieces = []
    for token in _markdown.parse(directive):
        if token.type in ("fence", "code_block"):
            pieces.append(token.content)
        if token.type == "inline":
            pieces.append("".join(
                " " if t.type in ("softbreak", "hardbreak") else t.content
                for t in token.children if t.type in ("text", "code_inline", "image", "softbreak", "hardbreak")
            ))
    text = " ".join(" ".join(pieces).split())
    prefixes = [line for line in prefix_lines if line.strip()]
    look = list(extra_lines)
    for name, appearance in brief.cast.items():
        if appearance.strip() and story.lore_matches(name, text):
            look.append(f"{name}: {appearance.strip()}")
    if brief.style.strip():
        look.append(f"Style: {brief.style.strip()}")
    all_meta = [*prefixes, *look]
    full = len("\n".join([*prefixes, text, *look]))
    fitted_meta = fit(all_meta, limit - min(len(text), ROOM_KEPT_FOR_DIRECTIVE))
    fitted_prefixes = fitted_meta[: len(prefixes)]
    fitted_look = fitted_meta[len(prefixes) :]
    text = text[: limit - sum(len(line) + 1 for line in fitted_meta)]
    if full > limit:
        log.debug("Illustration prompt truncated, dropped %d characters", full - limit)
    return "\n".join([*fitted_prefixes, text, *fitted_look])

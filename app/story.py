"""Builds what the model is sent: the system prompt, story canon, lore, summary and history, and the size of that context."""

import re

from pydantic import TypeAdapter

import images
import web
from app import runtime
from app.story_prompts import (
    BRAINSTORM_EDIT_NOTE as BRAINSTORM_EDIT_NOTE,
    BRAINSTORM_NOTE as BRAINSTORM_NOTE,
    BRAINSTORM_REMINDER as BRAINSTORM_REMINDER,
    CHARACTERS_NOTE as CHARACTERS_NOTE,
    EDIT_NOTE as EDIT_NOTE,
    FORMAT_NOTE as FORMAT_NOTE,
    HTML_NOTE as HTML_NOTE,
    ILLUSTRATE_NOTE as ILLUSTRATE_NOTE,
    NO_IMAGES_NOTE as NO_IMAGES_NOTE,
    ON_REQUEST_BRAINSTORM_NOTE as ON_REQUEST_BRAINSTORM_NOTE,
    ON_REQUEST_NOTE as ON_REQUEST_NOTE,
    ON_REQUEST_REMINDER as ON_REQUEST_REMINDER,
    PICTURE_LIMIT_NOTE as PICTURE_LIMIT_NOTE,
    SCENES_REMINDER as SCENES_REMINDER,
    STORY_NOTE as STORY_NOTE,
    SUMMARY_PROMPT as SUMMARY_PROMPT,
    SYSTEM_PROMPT as SYSTEM_PROMPT,
    TALK_REMINDER as TALK_REMINDER,
    WEB_NOTE as WEB_NOTE,
)
from models import MAX_PICTURE_CHARS, Brainstorm, Character, Chat, ContentPart, ContextInfo, ContextParts, ImagePart, ImageRef, ImageUrl, TextPart

_IMG_REF = re.compile(r"\[\[img:([0-9a-f]{32})\]\]")
_VID_REF = re.compile(r"\[\[vid:[0-9a-f]{32}\]\]")
OPENER = "[[image:"
MAX_DIRECTIVE_CHARS = MAX_PICTURE_CHARS
MAX_LISTED_PICTURES = 20
LISTED_PICTURE_CHARS = 300


def prompt_line(text: str) -> str:
    return " ".join(text.replace("[[", "").replace("]]", "").split())


def brainstorm_text(storm: Brainstorm) -> str:
    idea = f"{storm.idea.rstrip('.')}." if storm.idea else ""
    return " ".join(filter(None, [idea, *(f"{s.topic}: {', '.join(s.answers)}." for s in storm.steps if s.answers)]))


def tidy(text: str) -> str:
    return re.sub(r"\n{3,}", "\n\n", text)


def scan_directives(text: str, pos: int = 0, final: bool = True) -> tuple[list[tuple[int, int, str | None]], int | None]:
    """Finds picture directives as (start, end, prompt) in text order; prompt is None for one that never closed.

    A directive is `[[image:` up to the first `]]`, with newlines and a single `]` allowed, but only when that closing comes
    within MAX_DIRECTIVE_CHARS and before any blank line or second opener. Anything else is unclosed and is cut at the
    end of its line (or at a second opener, or at the length cap), so the prose after it is kept. The web and mobile
    clients' regex is broader (it runs to any later `]]`); that is fine, because the text the server saves is what they end
    up showing. Each opener looks at most MAX_DIRECTIVE_CHARS ahead, so a hostile reply cannot make this quadratic.

    With final=False an opener whose fate is not known yet (no closing, blank line or second opener, and the cap not reached) is
    left out and its index returned as the second value, to be scanned again once more text has arrived."""
    events: list[tuple[int, int, str | None]] = []
    while (start := text.find(OPENER, pos)) >= 0:
        lo, hard = start + len(OPENER), start + MAX_DIRECTIVE_CHARS
        close = text.find("]]", lo, hard)
        stop = close if close >= 0 else hard
        blank, second = text.find("\n\n", lo, stop), text.find(OPENER, lo, stop)
        if close >= 0 and blank < 0 and second < 0:
            events.append((start, close + 2, " ".join(text[lo:close].split())))
            pos = close + 2
            continue
        if close < 0 and blank < 0 and second < 0 and len(text) < hard and not final:
            return events, start
        eol = text.find("\n", start)
        cut = min(len(text) if eol < 0 else eol, hard, second if second >= 0 else hard)
        events.append((start, cut, None))
        pos = cut
    return events, None


def unclosed_reason(text: str, start: int, cut_off: bool) -> str:
    """Why the directive at start never closed, in the order scan_directives gives up on one."""
    lo, hard = start + len(OPENER), start + MAX_DIRECTIVE_CHARS
    if text.find("\n\n", lo, hard) >= 0:
        why = "it contains a blank line"
    elif text.find(OPENER, lo, hard) >= 0:
        why = "another picture started before it ended"
    elif len(text) >= hard:
        why = f"it is longer than {MAX_DIRECTIVE_CHARS:,} characters"
    elif cut_off:
        why = "the reply hit its length limit"
    else:
        why = "the reply ended without the closing ]]"
    return f"the picture description was never closed: {why}"


def strip_directives(text: str) -> str:
    """Removes every directive, closed or not: raw `[[image: ...]]` is never shown as text."""
    if OPENER not in text:
        return text
    events, _ = scan_directives(text)
    out, last = [], 0
    for start, end, _prompt in events:
        out.append(text[last:start])
        last = end
    return tidy("".join(out) + text[last:])


def has_picture_markers(chat: Chat) -> bool:
    return any(m.role == "assistant" and (m.images or "[[img:" in m.content or "[[image:" in m.content) for m in chat.messages)


# Lore is matched against this many recent messages plus the text being sent.
LORE_WINDOW = 6
SUMMARY_KEEP = 6
SUMMARY_MESSAGE_CHARS = 6_000

# Every tag the prompt gives meaning to: user text may not open or close any of them.
_TAG = re.compile(r"<(?=\s*/?\s*(?:story_bible|lore|story_so_far|web_source|web_note|pictures_in_chat|characters)\b)", re.IGNORECASE)

# Older turns keep their pages in the prompt until this many characters are used, newest first.
HISTORY_WEB_CHARS = 24_000
# Vision providers cap total images per request (some at 12); older uploads degrade to a placeholder, newest first.
MAX_REQUEST_IMAGES = 12

IMAGE_GONE = "[image no longer available]"
ATTACHMENT_DELETED = "[attachment deleted by the user]"
VIDEO_ATTACHED = "[video attached]"
IMAGE_OMITTED = "[earlier image omitted]"
IMAGE_UNSUPPORTED = "[image omitted: this provider cannot read images]"
_parts = TypeAdapter(list[ContentPart])


def content_for(text: str, urls: list[str | None], vision: bool) -> str | list[dict]:
    """Plain text, or an OpenAI content-parts array when the turn has readable images.

    A None url is an image pruned from disk, IMAGE_OMITTED is an older image past the per-request cap, and a non-vision
    profile never receives image parts, so chats started on a vision model stay usable after switching away from it.
    """
    if not urls:
        return text
    if not vision:
        return "\n\n".join(filter(None, [text, *[IMAGE_UNSUPPORTED] * len(urls)]))
    parts: list[TextPart | ImagePart] = [TextPart(text=text)] if text else []
    for url in urls:
        if url is None:
            parts.append(TextPart(text=IMAGE_GONE))
        elif url == IMAGE_OMITTED:
            parts.append(TextPart(text=IMAGE_OMITTED))
        else:
            parts.append(ImagePart(image_url=ImageUrl(url=url)))
    return [p.model_dump() for p in _parts.validate_python(parts)]


def neutralise(text: str) -> str:
    # A zero-width space after "<" keeps the text readable but stops it parsing as one of our tags.
    return _TAG.sub("<\u200b", text)


def lore_matches(key: str, text: str) -> bool:
    return re.search(rf"(?<!\w){re.escape(key)}(?!\w)", text, re.IGNORECASE) is not None


def triggered_lore(chat: Chat, new_input: str = "") -> list:
    recent = "\n".join([*(m.content for m in chat.messages[-LORE_WINDOW:]), new_input])
    return [e for e in chat.lore if e.enabled and e.content.strip() and any(lore_matches(k, recent) for k in e.keys)]


def tagged(tag: str, body: str) -> str:
    return f"<{tag}>\n{neutralise(body)}\n</{tag}>" if body else ""


def system_parts(chat: Chat, new_input: str = "", illustrate: bool = False) -> dict[str, str]:
    lore = "\n\n".join(f"{' '.join(e.name.split())}\n{e.content.strip()}" for e in triggered_lore(chat, new_input))
    blocks = {
        "bible": tagged("story_bible", chat.bible.strip()),
        "lore": tagged("lore", lore),
        "summary": tagged("story_so_far", chat.summary.strip()),
    }
    system = (FORMAT_NOTE + WEB_NOTE if illustrate else SYSTEM_PROMPT) + (" " + STORY_NOTE if any(blocks.values()) else "")
    # The author's own instructions lead, so the formatting notes can't be read as overriding them.
    if chat.system_prompt.strip():
        system = chat.system_prompt.strip() + "\n\n" + system
    return {"system": system, **blocks}


def pictures(chat: Chat, pending: list[ImageRef] | tuple[ImageRef, ...] = ()) -> list[ImageRef]:
    refs: list[ImageRef] = []
    for m in chat.messages:
        if m.role == "assistant":
            refs.extend(sorted(m.images, key=lambda r: m.content.find(f"[[img:{r.id}]]")))
        elif m.role == "user":
            refs.extend(m.images)
    refs.extend(pending)
    return refs


def latest_picture(chat: Chat, pending: list[ImageRef] | tuple[ImageRef, ...] = ()) -> ImageRef | None:
    if pending:
        return pending[-1]
    made = {ref.id: ref.created or m.created for m in chat.messages if m.role in ("user", "assistant") for ref in m.images}
    return max(reversed(pictures(chat)), key=lambda ref: made[ref.id], default=None)


def picture_list(chat: Chat, pending: list[ImageRef] | tuple[ImageRef, ...] = ()) -> str:
    refs = pictures(chat, pending)
    numbers = {ref.id: n for n, ref in enumerate(refs, 1)}
    uploaded_ids = {ref.id for m in chat.messages if m.role == "user" for ref in m.images} | {ref.id for ref in pending}
    latest = latest_picture(chat, pending)
    lines = []
    for n, ref in enumerate(refs, 1):
        if n <= len(refs) - MAX_LISTED_PICTURES and ref is not latest:
            continue
        if ref.id in uploaded_ids:
            about = "a photo uploaded by the user"
        elif ref.scene or not ref.prompt:
            about = "a picture the user made separately"
        else:
            about = neutralise(prompt_line(ref.prompt)[:LISTED_PICTURE_CHARS])
        src_ids = ref.edit_sources or ([ref.edit_of] if ref.edit_of else [])
        src_nums = [numbers[sid] for sid in src_ids if sid in numbers]
        if len(src_nums) > 1:
            changed = f"based on {', '.join(f'#{s}' for s in src_nums)}: "
        elif len(src_nums) == 1:
            changed = f"#{src_nums[0]} changed: "
        else:
            changed = ""
        lines.append(f"#{n}{' (latest)' if ref is latest else ''}: {changed}{about}")
    return "\n".join(lines)


def with_pictures(content: str, listed: str) -> str:
    """Attaches the dynamic picture list to the latest user turn so message #0 stays prefix-cacheable."""
    if not listed:
        return content
    block = f"<pictures_in_chat>\nPictures in this chat:\n{listed}\n</pictures_in_chat>"
    return f"{block}\n\n{content}" if content else block


def characters_block(active_characters: list[Character] | tuple[Character, ...] = ()) -> str:
    if not active_characters:
        return ""
    from app.characters import format_chat_context

    return tagged("characters", format_chat_context(active_characters))


def system_for(
    chat: Chat,
    new_input: str = "",
    illustrate: bool = False,
    *,
    on_request: bool = False,
    edits: bool = False,
    brainstorm: bool = False,
    pending: list[ImageRef] | tuple[ImageRef, ...] = (),
    active_characters: list[Character] | tuple[Character, ...] = (),
) -> str:
    parts = system_parts(chat, new_input, illustrate)
    chars_xml = characters_block(active_characters)
    if chars_xml:
        parts["system"] += " " + CHARACTERS_NOTE
        parts["characters"] = chars_xml
    if illustrate:
        notes = [ILLUSTRATE_NOTE]
        if on_request:
            notes = [ON_REQUEST_BRAINSTORM_NOTE if brainstorm else ON_REQUEST_NOTE]
            parts["reminder"] = ON_REQUEST_REMINDER
        if brainstorm:
            notes.append(BRAINSTORM_NOTE)
            parts["reminder"] = BRAINSTORM_REMINDER + (TALK_REMINDER if on_request else SCENES_REMINDER)
        if edits and pictures(chat, pending):
            notes += [EDIT_NOTE, BRAINSTORM_EDIT_NOTE] if brainstorm else [EDIT_NOTE]
        parts["system"] += " " + " ".join([*notes, PICTURE_LIMIT_NOTE])
    elif has_picture_markers(chat):
        # The history this chat sends shows no markers when illustrating is off, but say it outright: a model that
        # wrote them in earlier chapters keeps the habit otherwise.
        parts["system"] += " " + NO_IMAGES_NOTE
    return "\n\n".join(filter(None, parts.values()))


def history_for(
    chat: Chat,
    vision: bool = False,
    illustrate: bool = True,
    edits: bool = False,
    brainstorm: bool = False,
    *,
    image_budget: int | None = None,
) -> list[dict]:
    budget = HISTORY_WEB_CHARS
    remaining_images = MAX_REQUEST_IMAGES if image_budget is None else max(image_budget, 0)
    numbers = {ref.id: n for n, ref in enumerate(pictures(chat), 1)} if edits else {}
    history = []
    # Messages the summary stands in for stay stored but are not sent.
    for m in reversed(chat.messages[chat.summary_upto :]):
        content = m.content
        if m.role == "assistant":
            content = _VID_REF.sub("", content)
            # Generated pictures are not re-sent; the model sees the directive it wrote, so it
            # keeps using that form rather than inventing its own text for an image.
            prompts = {ref.id: f"edit #{numbers[ref.edit_of]}: {ref.prompt}" if ref.edit_of in numbers else ref.prompt
                       for ref in (*m.images, *m.proposed_images) if not ref.scene}
            if illustrate:
                shown = {i: f"[[image: {prompt}]]" for i, prompt in prompts.items() if prompt}
                if brainstorm and (storm := m.brainstorm):
                    about = f"edit #{numbers[storm.edit_of]}: " if storm.edit_of in numbers else ""
                    shown[storm.id] = f"[[image: brainstorm: {about}{storm.idea}]]"
                if edits:
                    shown |= {f.id: f"(This picture was asked for but could not be made: {prompt_line(f.prompt)})" for f in m.failed_images}
                content = _IMG_REF.sub(lambda g: shown.get(g.group(1), ""), content)
            else:
                # Not illustrating: a model shown directives in its own earlier turns writes more of them.
                content = tidy(strip_directives(_IMG_REF.sub("", content))).strip()
            if m.brainstorm and (note := neutralise(prompt_line(brainstorm_text(m.brainstorm)))):
                content = f"{content.rstrip()}\n\n(Picture worked out with the user so far: {note})".strip()
            history.append({"role": m.role, "content": content})
            continue
        if not content.strip() and not m.images:
            # Sent without text, and providers refuse an empty message. Videos themselves never go to the chat model.
            content = VIDEO_ATTACHED if m.videos else ATTACHMENT_DELETED
        if m.sources:
            cost = len(web.build_context(m.sources))
            if cost <= budget:
                budget -= cost
                content = web.with_context(content, m.sources)
        if not vision:
            urls: list[str | None] = [None] * len(m.images)
        else:
            urls_rev: list[str | None] = []
            for ref in reversed(m.images):
                if remaining_images <= 0:
                    urls_rev.append(IMAGE_OMITTED)
                    continue
                url = images.data_url(runtime.settings, chat.id, ref)
                if url is not None:
                    remaining_images -= 1
                urls_rev.append(url)
            urls = urls_rev[::-1]
        history.append({"role": m.role, "content": content_for(content, urls, vision)})
    return history[::-1]


RECENT_MESSAGES = 4
RECENT_CHARS = 300


def recent_for(chat: Chat) -> list[dict]:
    """Plain text of the last few messages for the query rewriter: no pages, no images."""
    return [
        {"role": m.role, "content": web.clip(m.content.strip(), RECENT_CHARS)}
        for m in chat.messages[-RECENT_MESSAGES:]
        if m.content.strip()
    ]


def tokens(chars: int) -> int:
    return (chars + 3) // 4


def context_info(chat: Chat, window: int | None, active_characters: list[Character] | tuple[Character, ...] = ()) -> ContextInfo:
    parts = system_parts(chat)
    sizes = {k: tokens(len(v)) for k, v in parts.items()}
    if chars_xml := characters_block(active_characters):
        sizes["lore"] += tokens(len(chars_xml))
    sizes["history"] = tokens(sum(len(m["content"]) for m in history_for(chat)))
    if chat.last_usage:
        used, source = chat.last_usage.prompt_tokens, "provider"
    else:
        used, source = sum(sizes.values()), "estimate"
    return ContextInfo(used=used, window=window, source=source, parts=ContextParts(**sizes))

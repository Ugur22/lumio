"""Selecting saved characters for an illustration and binding their reference photos into prompts."""

import images
from app import runtime, story
from app.image_pricing import REFERENCE_PROVIDERS
from models import MAX_EDIT_SOURCES, Character, Profile, VisualBrief


def select_for_directive(
    directive: str,
    pinned: list[Character],
    picked: list[Character],
    *,
    image_only: bool = False,
    is_edit: bool = False,
) -> list[Character]:
    """Decides which saved characters anchor this illustration.

    - Characters explicitly picked on the message always attach.
    - Pinned characters attach whenever their name appears in the directive.
    - If none of the pinned characters are named and nothing was explicitly picked:
      in image-only mode all pinned characters attach; in a chat with a single pinned
      character and a new scene (not editing an existing image), that character attaches too.
    """
    selected: list[Character] = list(picked)
    seen = {c.id for c in selected}
    remaining = [c for c in pinned if c.id not in seen]
    matched = [c for c in remaining if story.lore_matches(c.name, directive)]
    if matched:
        selected.extend(matched)
    elif not selected and remaining:
        if image_only:
            selected.extend(remaining)
        elif not is_edit and len(remaining) == 1:
            selected.append(remaining[0])
    return selected


def reference_image_count(characters: list[Character], profile: Profile, existing_sources: int = 0) -> int:
    """How many character portrait images will be sent to the image provider (0 when it does not accept references)."""
    if profile.image_provider not in REFERENCE_PROVIDERS or not characters:
        return 0
    room = max(MAX_EDIT_SOURCES - existing_sources, 0)
    total = sum(len(c.images) for c in characters)
    return min(total, room)


def collect_reference_images(
    characters: list[Character],
    *,
    start_index: int = 1,
    max_refs: int = MAX_EDIT_SOURCES,
) -> tuple[list[str], list[tuple[Character, list[int]]]]:
    """Loads character portrait data URLs up to `max_refs` and records which 1-based image indices belong to each character."""
    urls: list[str] = []
    bindings: list[tuple[Character, list[int]]] = []
    room = max(max_refs, 0)
    idx = start_index
    for char in characters:
        char_indices: list[int] = []
        for ref in char.images:
            if room <= 0:
                break
            url = images.character_image_data_url(runtime.settings, char.id, ref)
            if url is None:
                continue
            urls.append(url)
            char_indices.append(idx)
            idx += 1
            room -= 1
        bindings.append((char, char_indices))
    return urls, bindings


def character_lines(bindings: list[tuple[Character, list[int]]]) -> list[str]:
    """Builds Seedream-ready identity-lock instructions mapping reference image indices to saved characters."""
    with_refs = [(char, indices) for char, indices in bindings if indices]
    lines: list[str] = []
    if len(with_refs) == 1:
        char, indices = with_refs[0]
        ref_label = f"reference image {indices[0]}" if len(indices) == 1 else f"reference images {', '.join(str(i) for i in indices)}"
        look = char.appearance.strip()
        lead = f"Same person as {ref_label} ({char.name}), identical face, facial features, skin tone, and likeness"
        lines.append(f"{lead}; {look}." if look else f"{lead}.")
    elif len(with_refs) > 1:
        parts = []
        for char, indices in with_refs:
            ref_label = f"Reference image {indices[0]}" if len(indices) == 1 else f"Reference images {', '.join(str(i) for i in indices)}"
            look = char.appearance.strip()
            parts.append(f"{ref_label} is {char.name} ({look})" if look else f"{ref_label} is {char.name}")
        lines.append(
            "Same people as the reference images, preserving identical faces, facial features, skin tones, and likenesses. "
            + "; ".join(parts)
            + "."
        )
    for char, indices in bindings:
        if not indices and (look := char.appearance.strip()):
            lines.append(f"{char.name}: {look}")
    return lines


def brief_with_characters(brief: VisualBrief, characters: list[Character]) -> VisualBrief:
    """Adds character appearances into the cast dict for providers without visual reference support."""
    if not characters:
        return brief
    cast = dict(brief.cast)
    existing_lower = {k.lower() for k in cast}
    for char in characters:
        if char.appearance.strip() and char.name.lower() not in existing_lower:
            cast[char.name] = char.appearance.strip()
            existing_lower.add(char.name.lower())
    return VisualBrief(style=brief.style, cast=cast)


def format_chat_context(chars: list[Character] | tuple[Character, ...]) -> str:
    """Formats active characters' name, appearance, and personality/lore for the chat LLM system prompt."""
    blocks: list[str] = []
    for char in chars:
        lines = [" ".join(char.name.split())]
        if char.notes.strip():
            lines.append(f"Personality & lore: {char.notes.strip()}")
        if char.appearance.strip():
            lines.append(f"Appearance: {char.appearance.strip()}")
        if char.images:
            count = len(char.images)
            lines.append(f"Reference photos: {count} {'photo' if count == 1 else 'photos'} attached automatically to generated images")
        blocks.append("\n".join(lines))
    return "\n\n".join(blocks)

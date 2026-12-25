import argparse
import os
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))


def use_throwaway_database() -> str:
    scratch = tempfile.mkdtemp(prefix="lumio-try-")
    os.environ["DOLPHINLLM_DATA_DIR"] = os.path.join(scratch, "chats")
    os.environ["DOLPHINLLM_DB_FILE"] = os.path.join(scratch, "chats", "lumio.db")
    return scratch


scratch = use_throwaway_database()

from app import brainstorm, illustration, providers, runtime, story  # noqa: E402
from models import Chat, ImageRef, Message, UserView  # noqa: E402

PICTURE = "a" * 32
LIGHTHOUSE = [("user", "Draw an old lighthouse keeper on the rocks at noon."), ("assistant", f"Here he is.\n\n[[img:{PICTURE}]]")]
PLOT = [("user", "My novel is about a baker who finds a map."), ("assistant", "Lovely. Where does the map lead?")]

ASK, DRAW, TALK = "questions", "picture", "talk"
EXAMPLES = [
    (ASK, [], "I want to brainstorm a picture for my living room"),
    (ASK, [], "I need some kind of cover for my novel but I have no idea what should be on it"),
    (ASK, [], "Something with a dragon would be cool as a poster"),
    (ASK, [], "Ik wil een afbeelding voor de verjaardag van mijn zus, maar ik weet nog niet wat"),
    (ASK, LIGHTHOUSE, "Hmm, it's not quite there yet. Can we look at it together, how to fix this?"),
    (ASK, LIGHTHOUSE, "I don't love the mood of that one"),
    (DRAW, [], "Draw a red fox asleep in fresh snow at dawn, soft watercolor, seen from above"),
    (DRAW, [], "Just make me a picture of a cat on a windowsill, no questions, you decide the rest"),
    (DRAW, LIGHTHOUSE, "Make his coat yellow and keep the rest"),
    (TALK, PLOT, "I want to brainstorm what happens in chapter two"),
    (TALK, [], "My Python script crashes with a KeyError. Can we look at it together, how to fix this?"),
    (TALK, [], "I keep imagining an old lighthouse keeper on the rocks at noon, he's quite a character"),
    (TALK, LIGHTHOUSE, "He reminds me of my grandfather, who always wore a grey wool coat and smoked a pipe"),
    (TALK, [], "What makes a good photograph?"),
]


def decision(profile, client, turns, content) -> str:
    chat = Chat(id="b" * 32, messages=[
        Message(role=role, content=text, images=[ImageRef(id=PICTURE, media_type="image/png", prompt="an old lighthouse keeper on the rocks at noon")]
                if PICTURE in text else []) for role, text in turns])
    edits = illustration.can_edit(profile)
    system = story.system_for(chat, content, True, on_request=profile.image_on_request, edits=edits, brainstorm=True)
    messages = [{"role": "system", "content": system}, *story.history_for(chat, profile.vision, True, edits, True), {"role": "user", "content": content}]
    reply = "".join(c.choices[0].delta.content or "" for c in providers.open_stream(client, profile, messages) if c.choices)
    prompts = [prompt for _, _, prompt in story.scan_directives(reply)[0] if prompt]
    if any(brainstorm.idea_of(p) is not None for p in prompts):
        return ASK
    return DRAW if prompts else TALK


def main(name: str) -> int:
    user = UserView(id="local", username="local", is_admin=True)
    store = providers.user_store(user)
    profile = next((p for p in store.profiles if (p.name.lower() == name.lower() if name else p.id == store.active)), None)
    if profile is None or profile.image_only:
        print("Give the name of a chat provider:", ", ".join(p.name for p in store.profiles if not p.image_only))
        return 2
    client = providers.get_client(profile, user)
    print(f"{profile.name} ({profile.model}), pictures {'only when asked' if profile.image_on_request else 'at any scene'}\n")

    def attempt(example):
        try:
            return decision(profile, client, *example[1:])
        except Exception as e:
            return f"failed: {providers.client_error(e, providers.profile_key(profile, user))}"

    right = 0
    with ThreadPoolExecutor(3) as pool:
        for (want, _, content), got in zip(EXAMPLES, pool.map(attempt, EXAMPLES)):
            right += got == want
            print(f"{'ok  ' if got == want else 'MISS'} {got:<10} {'' if got == want else f'(wanted {want}) '}{content}")
    print(f"\n{right} of {len(EXAMPLES)} as intended")
    return 0


if __name__ == "__main__":
    assert runtime.settings.database.is_relative_to(scratch)
    parser = argparse.ArgumentParser(description=f"Checks when a real chat model starts the picture questions. Sends {len(EXAMPLES)} short "
                                     "messages with your saved key, which the provider may charge for. Makes no pictures.")
    parser.add_argument("provider", nargs="*", help="provider name (default: the active one)")
    sys.exit(main(" ".join(parser.parse_args().provider)))

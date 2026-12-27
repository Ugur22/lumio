from fastapi import APIRouter, Depends, HTTPException
from openai import OpenAIError

from app import auth, brainstorm, illustration, providers, runtime, scene, story
from app.routes_chats import ChatId, CurrentUser, SessionId, load_chat
from app.routes_visuals import chat_edit, illustrator, picture_profile, require_editable, write_description
from models import Brainstorm, BrainstormAnswer, Chat, Profile, UserView, VisualBrief

router = APIRouter(dependencies=[Depends(auth.require_same_origin)])

OWN_ANSWERS = ("The writer model gave no usable description, so this is your idea and your answers. Edit it before you generate, "
               "or choose another Scene writer in Providers.")
KEEP_THE_REST = " Keep everything else the same."


def ask(storm: Brainstorm, chat: Chat, seq: int, profile: Profile, user: UserView) -> bool:
    try:
        step = brainstorm.next_step(providers.get_client(profile, user), profile.model, chat, scene.scene_text(chat, seq), storm)
    except OpenAIError as e:
        raise HTTPException(502, f"{profile.name} could not write the next question: {providers.client_error(e, providers.profile_key(profile, user))}")
    except ValueError:
        raise HTTPException(502, f"{profile.name} gave no usable question. Try again.")
    if step:
        storm.steps.append(step)
    return step is not None


@router.post("/api/chats/{chat_id}/brainstorm")
def answer_brainstorm(chat_id: ChatId, body: BrainstormAnswer, user: CurrentUser, session: SessionId) -> Chat:
    """Saves an answer, then adds the next question or, once enough is settled, a priced proposal. Without an answer it only
    does the second part, which is how a step that failed is tried again. With `stepwise`, the call that settles the last
    question returns before the description is written, and the next call without an answer writes it."""
    with chat_edit(chat_id, user) as lease:
        chat = load_chat(chat_id, user)
        storm = chat.messages[body.seq].brainstorm if body.seq < len(chat.messages) else None
        if not storm or storm.id != body.id:
            raise HTTPException(404, "This brainstorm is no longer in the chat. Reload it.")
        profile = picture_profile(chat, user)
        providers.require_chat_model(profile, "ask about a picture")
        sources = illustration.source_ids(storm.edit_of, storm.edit_sources)
        if sources:
            require_editable(profile, chat, sources)
        was_due = storm.description_due
        if body.step is not None:
            if body.step >= len(storm.steps):
                raise HTTPException(409, "This question has changed. Reload the chat.")
            answers = list(dict.fromkeys(filter(None, map(story.prompt_line, body.answers))))
            if not answers:
                raise HTTPException(422, "Choose an answer first.")
            storm.steps[body.step].answers = answers
        if body.finish:
            storm.steps = [s for s in storm.steps if s.answers]
            if not storm.steps:
                raise HTTPException(422, "Choose an answer first.")
        if body.step is None and not body.finish and not storm.description_due and storm.offer_id:
            return chat
        unanswered = any(not s.answers for s in storm.steps)
        storm.description_due = (storm.description_due or body.finish or storm.offer_id is not None
                                 or (not unanswered and len(storm.steps) >= brainstorm.MAX_STEPS))
        chat = runtime.db.save_brainstorm(lease, body.seq, storm)
        if unanswered:
            return chat
        illustration.session(chat_id, session).require_room(profile.image_budget)
        if not storm.description_due:
            storm.description_due = not ask(storm, chat, body.seq, profile, user)
            chat = runtime.db.save_brainstorm(lease, body.seq, storm)
            if not storm.description_due:
                return chat
        if body.stepwise and not was_due:
            return chat
        worker = illustrator(chat_id, profile, user, session, VisualBrief())
        wish = story.brainstorm_text(storm)
        note = None
        if sources:
            prompt = wish[: illustration.PROMPT_LIMIT - len(KEEP_THE_REST)] + KEEP_THE_REST
        else:
            prompt = write_description(profile, user, f"{scene.scene_text(chat, body.seq)}\nuser: Make this picture: {wish}")
            if not prompt:
                prompt, note = wish, OWN_ANSWERS
        offer = illustration.proposal(profile, worker.key, prompt[: illustration.PROMPT_LIMIT], edit_sources=sources).model_copy(
            update={"note": note, "scene": True})
        return runtime.db.save_brainstorm(lease, body.seq, storm, offer)

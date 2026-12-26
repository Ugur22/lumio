import json
import re
import uuid

from openai import OpenAI, OpenAIError
from pydantic import BaseModel, ConfigDict

import web
from app import scene
from app.logs import log
from app.story import pictures, prompt_line
from models import Brainstorm, Chat
from models_visuals import BrainstormOption, BrainstormStep

MAX_STEPS = 5
MAX_OPTIONS = 4
_DIRECTIVE = re.compile(r"brainstorm\s*(?::(.*))?", re.I | re.S)

QUESTION_PROMPT = f"""You help a user work out a picture before it is made, by asking multiple-choice questions, one at a time.

You get the end of their conversation, their idea and the questions they already answered. Write the next question as a JSON object:
done: true when the answers already settle the picture well enough, otherwise false. Three or four questions are usually enough, {MAX_STEPS} is the most.
topic: one or two words that name what the question settles, such as "Moment" or "Style"
question: one short question
multi: true when several options can be chosen together, such as extra things in the picture, otherwise false
options: {MAX_OPTIONS} options, each with a label of at most five words and a hint of at most eight words on what it adds to the picture

Rules:
- Ask about what changes the picture most and is still open: the moment, the subject, the setting, what else is there, the mood or light, the style.
- Build on the earlier answers. Never ask again about something the idea, the conversation or an answer already settles.
- When the user is improving an existing picture, ask only what to change about it, starting with what bothers them most, and offer changes as options. Everything else stays as it is.
- Make the options clearly different from each other and specific to this idea. No "other" option: the app adds one.
- Write in the language the user writes in.

Answer with the JSON object only."""


class Question(BaseModel):
    model_config = ConfigDict(extra="forbid")

    done: bool
    topic: str
    question: str
    multi: bool
    options: list[BrainstormOption]


def _schema() -> dict:
    schema = Question.model_json_schema()
    # Strict mode wants every object closed, and does not know length limits.
    option = schema["$defs"]["BrainstormOption"]
    option["additionalProperties"] = False
    option["required"] = list(option["properties"])
    option["properties"]["hint"].pop("default")
    return {"type": "json_schema", "json_schema": {"name": "picture_question", "strict": True, "schema": schema}}


RESPONSE_FORMAT = _schema()


def idea_of(directive: str) -> str | None:
    match = _DIRECTIVE.fullmatch(directive.strip())
    return prompt_line(match[1] or "") if match else None


def existing_picture(chat: Chat, storm: Brainstorm) -> str:
    made = {ref.id: ref for ref in pictures(chat)}
    prompts, ref = [], made.pop(storm.edit_of, None)
    while ref:
        prompts.append(prompt_line(ref.prompt or ""))
        ref = made.pop(ref.edit_of, None)
    return ", then changed: ".join(filter(None, reversed(prompts)))


def next_step(client: OpenAI, model: str, chat: Chat, context: str, storm: Brainstorm) -> BrainstormStep | None:
    asked = "\n".join(f"Q: {s.question}\nA: {', '.join(s.answers)}" for s in storm.steps if s.answers)
    existing = f"The existing picture they want to improve: {existing_picture(chat, storm) or 'see the conversation'}" if storm.edit_of else ""
    text = "\n\n".join(filter(None, [context, existing, f"Picture idea: {storm.idea or 'see the conversation'}", asked]))
    # Room for models that think first.
    answer = scene.ask_json(client, model, QUESTION_PROMPT, text, RESPONSE_FORMAT, max_tokens=2000)
    try:
        fields = json.loads(answer)
        if fields.get("done") is True and asked:
            return None
        question = Question.model_validate({"done": False, "multi": False, "topic": "Picture"} | fields)
    except (AttributeError, ValueError):
        raise ValueError("no usable question") from None
    options = {label: BrainstormOption(label=label, hint=prompt_line(o.hint)[:160]) for o in question.options if (label := prompt_line(o.label)[:120])}
    asks = prompt_line(question.question)[:300]
    if not asks or len(options) < 2:
        raise ValueError("no usable question")
    return BrainstormStep(topic=prompt_line(question.topic)[:40].rstrip(":") or "Picture", question=asks, multi=question.multi,
                          options=list(options.values())[:MAX_OPTIONS])


def start(client: OpenAI, model: str, chat: Chat, content: str, idea: str, edit_of: str | None = None,
          edit_sources: list[str] | tuple[str, ...] = ()) -> Brainstorm:
    sources = list(dict.fromkeys([*([edit_of] if edit_of else []), *edit_sources]))
    storm = Brainstorm(id=uuid.uuid4().hex, idea=idea[:500], edit_of=sources[0] if sources else None, edit_sources=sources)
    context = "\n".join(filter(None, [scene.scene_text(chat, len(chat.messages) - 1), f"user: {web.clip(scene.clean_markers(content), scene.SCENE_CHARS)}"]))
    try:
        if step := next_step(client, model, chat, context, storm):
            storm.steps.append(step)
    except (OpenAIError, ValueError):
        log.warning("The model %s gave no first question for a picture brainstorm", model)
    return storm

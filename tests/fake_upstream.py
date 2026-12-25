"""Offline stand-in for an OpenAI-compatible provider.

Run standalone:  python -m tests.fake_upstream --port 9999   (then use http://127.0.0.1:9999/v1 as a base URL)
Or import `app` in pytest and drive it through a Starlette TestClient.

The scenario comes from the `X-Fake-Scenario` header, else from a `[[fake:NAME]]` marker in the last
user message (chat) or in the prompt (images). It needs no network and ignores the Authorization
header; nothing from a request body or header is ever logged.

Scenarios: plain (default), error (chat 500), illustrate (reply with an [[image: ...]] directive),
image-error (directive whose image call returns 500), code (reply with a runnable JavaScript block that
logs CODE_OUTPUT), reasoning (only reasoning_content deltas, then finish_reason "length": a thinking model that ran out
of max_tokens). Request bodies of chat calls are kept in RECEIVED for tests to inspect. The images endpoint always succeeds unless
the prompt contains FAILING_PROMPT or the header is `error`.
"""

import argparse
import json
import re
import time

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, StreamingResponse

# A real 1x1 PNG: a browser reports one it cannot decode as failed, and the app then hides its Download link.
PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVQI12Pw768CAAKJAVkvaBT0AAAAAElFTkSuQmCC"
PLAIN_PIECES = ["Hello ", "from the ", "fake upstream."]
BRIEF = {"verdict": "ok", "subject": "A keeper", "action": "lighting a lamp", "clothing": "wool coat, maybe grey", "setting": "lighthouse at dusk",
         "framing": "wide shot", "light": "warm lamp glow", "style": "watercolor"}
WRITER_REPLIES: list[str | int] = []
QUESTIONS = [
    {"done": False, "topic": "Moment", "question": "What moment are we in?", "multi": False, "options": [
        {"label": "A storm is arriving", "hint": "Dark sky, rising sea"}, {"label": "The morning after", "hint": "Calm water, soft light"}]},
    {"done": False, "topic": "Also there", "question": "What else belongs in it?", "multi": True, "options": [
        {"label": "Gulls in the wind", "hint": "Movement"}, {"label": "A ship far out", "hint": "Something to watch"}]},
    {"done": True, "topic": "", "question": "", "multi": False, "options": []},
]
QUESTION_REPLIES: list[str | int] = []
BRAINSTORM_PIECES = ["Good idea, let's work it out.\n\n[[image: brain", "storm: a lighthouse keeper]]"]
ILLUSTRATE_PIECES = ["A barn at dawn.\n\n", "[[image: a red barn at dawn]]\n\n", "The end."]
FAILING_PROMPT = "fake-image-error"  # an image prompt containing this gets a 500
IMAGE_ERROR_PIECES = [f"A barn.\n\n[[image: {FAILING_PROMPT} barn]]\n\n", "The end."]
CODE_OUTPUT = "fake-code-output"
CODE_PIECES = ["Run this:\n\n", f"```js\nconsole.log(\"{CODE_OUTPUT}\");\n```\n"]
ERROR_BODY = {"error": {"message": "fake upstream failure", "type": "server_error"}}

IMAGE_REQUESTS: list[dict] = []
IMAGE_FAILURES: list[tuple[int, dict]] = []
RECEIVED: list[dict] = []  # chat request bodies, newest last (in memory only, never logged)
REASONING_PIECES = ["Let me think ", "about this."]

_MARKER = re.compile(r"\[\[fake:([a-z-]+)\]\]")

app = FastAPI(title="fake-upstream")


def _text(content) -> str:
    if isinstance(content, list):
        return " ".join(p.get("text", "") for p in content if isinstance(p, dict))
    return content if isinstance(content, str) else ""


def _scenario(request: Request, text: str) -> str:
    header = request.headers.get("x-fake-scenario")
    if header:
        return header
    found = _MARKER.search(text)
    return found.group(1) if found else "plain"


def _chunk(delta: dict, finish: str | None = None) -> str:
    body = {"id": "chatcmpl-fake", "object": "chat.completion.chunk", "created": 0, "model": "fake",
            "choices": [{"index": 0, "delta": delta, "finish_reason": finish}]}
    return f"data: {json.dumps(body)}\n\n"


def _sse(pieces: list[str], usage: bool, reasoning: bool = False):
    yield _chunk({"role": "assistant", "content": ""})
    for piece in pieces:
        yield _chunk({"reasoning_content": piece} if reasoning else {"content": piece})
    yield _chunk({}, "length" if reasoning else "stop")
    if usage:
        yield "data: " + json.dumps({"id": "chatcmpl-fake", "object": "chat.completion.chunk", "created": 0, "model": "fake", "choices": [], "usage": {"prompt_tokens": 7, "completion_tokens": 3, "total_tokens": 10}}) + "\n\n"
    yield "data: [DONE]\n\n"


@app.post("/v1/chat/completions")
async def chat_completions(request: Request):
    body = await request.json()
    RECEIVED.append(body)
    users = [m for m in body.get("messages", []) if m.get("role") == "user"]
    scenario = _scenario(request, _text(users[-1].get("content")) if users else "")
    if scenario == "error":
        return JSONResponse(ERROR_BODY, status_code=500)
    reasoning = scenario == "reasoning"
    pieces = REASONING_PIECES if reasoning else {"illustrate": ILLUSTRATE_PIECES, "image-error": IMAGE_ERROR_PIECES, "code": CODE_PIECES, "brainstorm": BRAINSTORM_PIECES}.get(scenario, PLAIN_PIECES)
    if scenario == "visuals":
        pieces = ["At dawn.\n\n[[image: **Mira** by the lighthouse]]\n\nThe end."]
    if schema := (body.get("response_format") or {}).get("json_schema"):
        answered_questions = _text(users[-1]["content"]).count("\nQ: ")
        replies, default = ((QUESTION_REPLIES, QUESTIONS[min(answered_questions, len(QUESTIONS) - 1)]) if schema["name"] == "picture_question"
                            else (WRITER_REPLIES, BRIEF))
        reply = replies.pop(0) if replies else json.dumps(default)
        if isinstance(reply, int):
            return JSONResponse(ERROR_BODY, status_code=reply)
        pieces = [reply]
    if not body.get("stream"):
        return {"id": "chatcmpl-fake", "object": "chat.completion", "created": 0, "model": "fake",
                "choices": [{"index": 0, "message": {"role": "assistant", "content": "".join(pieces)}, "finish_reason": "stop"}]}
    usage = bool((body.get("stream_options") or {}).get("include_usage"))
    return StreamingResponse(_sse(pieces, usage, reasoning), media_type="text/event-stream")


@app.post("/v1/images/generations")
async def image_generations(request: Request):
    body = await request.json()
    IMAGE_REQUESTS.append(body)
    if IMAGE_FAILURES:
        status, error = IMAGE_FAILURES.pop(0)
        return JSONResponse(error, status_code=status)
    if request.headers.get("x-fake-scenario") == "error" or FAILING_PROMPT in str(body.get("prompt", "")):
        return JSONResponse(ERROR_BODY, status_code=500)
    return {"created": int(time.time()), "data": [{"b64_json": PNG_B64}]}


@app.get("/last-image")
async def last_image():
    return IMAGE_REQUESTS[-1] if IMAGE_REQUESTS else {}


@app.get("/v1/models")
async def models(type: str = "text"):
    if type == "image":
        spec = {"pricing": {"resolutions": {"1K": {"usd": 0.03}, "1.5K": {"usd": 0.04}, "2K": {"usd": 0.06}}}}
        return {"object": "list", "data": [{"id": name, "model_spec": spec} for name in ("seedream-v5-5", "fake-image")]}
    return {"object": "list", "data": [{"id": "fake", "object": "model", "owned_by": "fake"}]}


if __name__ == "__main__":
    import uvicorn

    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--port", type=int, default=9999)
    parser.add_argument("--host", default="127.0.0.1")
    args = parser.parse_args()
    uvicorn.run(app, host=args.host, port=args.port, log_level="warning")

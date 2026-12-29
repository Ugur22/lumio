"""Turning a failed provider call into text that is safe and useful to show: redacted, with the upstream reason dug out."""

import json

from openai import APIStatusError, OpenAIError
from pydantic import ValidationError


def redact(message: str, key: str | None) -> str:
    return message.replace(key, "…") if key else message


def provider_error_parts(e: Exception, key: str | None, limit: int = 500) -> tuple[int | None, str]:
    """HTTP status and whitespace-collapsed, redacted body of a failed provider call: the SDK's own message drops both when the body is not OpenAI-shaped."""
    status = getattr(e, "status_code", None)
    if not isinstance(status, int) or isinstance(status, bool):
        status = None
    if isinstance(e, ValueError) and not isinstance(e, ValidationError):
        body = str(e)
    elif isinstance(e, OpenAIError):
        body = getattr(getattr(e, "response", None), "text", "") or getattr(e, "message", str(e))
    else:
        # Parsing errors can echo the provider payload; give a fixed reason instead.
        body = "the provider returned an unusable image response"
    return status, redact(" ".join(str(body).split()), key)[:limit]


def error_text(e: Exception) -> str:
    """The message for a failed chat call, with the upstream reason OpenRouter nests under metadata.raw ("Provider returned error" alone hides it)."""
    message = getattr(e, "message", str(e))
    body = getattr(e, "body", None)
    meta = body.get("metadata") if isinstance(body, dict) else None
    if not isinstance(meta, dict):
        return upstream_reason(e, message)
    raw = meta.get("raw")
    if not isinstance(raw, str):
        raw = json.dumps(raw) if raw else ""
    reason = " ".join(readable_reason(raw.strip()).split())[:500]
    provider = meta.get("provider_name")
    inner = body.get("message")
    head = inner if isinstance(inner, str) and inner else message
    detail = f"{provider}: {reason}" if provider and reason else reason or (provider or "")
    return f"{head} ({detail})" if detail else head


HINTS = {
    401: "The provider rejected the API key. Check the key in the Providers dialog.",
    402: "The provider account is out of credits.",
    403: "The provider refused the request. This usually means a spending limit or used-up credits, or a key without access to this model.",
    429: "The provider is rate limiting or the usage limit is reached. Wait a while or switch to another provider.",
}


def upstream_reason(e: Exception, message: str) -> str:
    """The SDK message is a bare "Error code: 403" when the body is not OpenAI-shaped (xAI sends {"code": ..., "error": "..."}).
    The response text has the reason, which is clearer than any hint; a hint is only for a status with no reason at all."""
    if not isinstance(e, APIStatusError) or " - " in message:
        return message
    reason = readable_reason(" ".join((e.response.text or "")[:2000].split()))[:500]
    if reason:
        return f"{e.status_code}: {reason}"
    hint = HINTS.get(e.status_code)
    return f"{hint} ({e.status_code})" if hint else message


def describe_provider_error(e: Exception, key: str | None) -> str:
    status, detail = provider_error_parts(e, key)
    return f"{status or type(e).__name__}: {detail}"


def readable_reason(detail: str) -> str:
    """The message inside a JSON error body ({"error": "..."} or {"error": {"message": "..."}}), else the text as is."""
    try:
        body = json.loads(detail)
    except ValueError:
        return detail
    err = body.get("error") if isinstance(body, dict) else None
    if isinstance(err, dict):
        err = err.get("message")
    return " ".join(err.split()) if isinstance(err, str) and err.strip() else detail

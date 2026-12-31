"""Fetching a finished picture or video from the provider's file server."""

from urllib.parse import urljoin

import httpx2

from app import providers

MAX_REDIRECTS = 3


def fetch(url: str, limit: int, error_cls: type[Exception], kind: str) -> bytes:
    """The file's bytes. Not authenticated, and every hop is checked to be a public address."""
    current = url
    for _ in range(MAX_REDIRECTS + 1):
        providers.ensure_public_url(current)
        with httpx2.stream("GET", current, timeout=60, follow_redirects=False) as resp:
            if resp.status_code in (301, 302, 303, 307, 308):
                location = resp.headers.get("location")
                if not location:
                    raise error_cls(f"{kind.capitalize()} download redirect was missing a destination.", status=502)
                current = urljoin(current, location)
                continue
            if resp.status_code >= 400:
                raise error_cls(f"Could not download the generated {kind} (HTTP {resp.status_code}).", status=502)
            buf = bytearray()
            for chunk in resp.iter_bytes():
                buf.extend(chunk)
                if len(buf) > limit:
                    raise error_cls(f"The generated {kind} exceeded {limit // (1024 * 1024)} MB.", status=502)
            return bytes(buf)
    raise error_cls(f"Too many redirects while downloading the generated {kind}.", status=502)

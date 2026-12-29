"""Stopping a reply while a thread is still reading it must not free the connection's file descriptor under that thread:
the number went to the SQLite file and the TLS layer wrote into the database."""

import json
import socket
import ssl
import threading
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import httpx2
import pytest
from conftest import FakeStream
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from httpcore2._backends import sync as backend
from openai import OpenAI

from app import providers
from app.safe_stream import SafeStream
from models import Profile

WAIT = 5


class HeldStream:
    """Blocks in a socket read like the SDK's stream, then holds the reader so the test can look at the socket."""

    def __init__(self):
        self.sock, self.peer = socket.socketpair()
        self.sock.settimeout(WAIT)
        self.reading, self.woken, self.release = threading.Event(), threading.Event(), threading.Event()
        self.response = SimpleNamespace(extensions={"network_stream": SimpleNamespace(get_extra_info=lambda _: self.sock)})

    def __iter__(self):
        self.reading.set()
        self.data = self.sock.recv(10)
        self.woken.set()
        assert self.release.wait(WAIT)
        return iter(())

    def close(self):
        self.sock.close()


def read_in_thread(stream) -> tuple[threading.Thread, list]:
    outcome = []

    def read():
        try:
            outcome.append(next(stream, None))
        except Exception as e:
            outcome.append(e)

    thread = threading.Thread(target=read, daemon=True)
    thread.start()
    return thread, outcome


def test_close_during_a_read_keeps_the_descriptor_until_the_reader_is_done():
    held = HeldStream()
    stream = SafeStream(held)
    thread, _ = read_in_thread(stream)
    assert held.reading.wait(WAIT)
    fd = held.sock.fileno()

    stream.close()

    assert held.woken.wait(WAIT), "close() did not wake the blocked reader"
    assert held.data == b""
    assert held.sock.fileno() == fd, "the descriptor was freed while the reader still used it"
    held.release.set()
    thread.join(WAIT)
    assert held.sock.fileno() == -1
    held.peer.close()


def test_close_without_a_reader_closes_at_once_and_ends_the_stream():
    inner = FakeStream(["a", "b"])
    stream = SafeStream(inner)
    assert next(stream).choices[0].delta.content == "a"
    stream.close()
    assert inner.closed
    assert next(stream, None) is None


def test_chunks_and_errors_pass_through():
    stream = SafeStream(FakeStream(["a", "b"], error="boom"))
    assert [next(stream).choices[0].delta.content for _ in range(2)] == ["a", "b"]
    with pytest.raises(Exception, match="boom"):
        next(stream)


@pytest.fixture
def tls(tmp_path):
    key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME, "localhost")])
    now = datetime.now(timezone.utc)
    cert = (
        x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(key.public_key())
        .serial_number(x509.random_serial_number()).not_valid_before(now - timedelta(days=1)).not_valid_after(now + timedelta(days=1))
        .add_extension(x509.SubjectAlternativeName([x509.DNSName("localhost")]), critical=False).sign(key, hashes.SHA256())
    )
    pem = tmp_path / "server.pem"
    pem.write_bytes(
        key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
        + cert.public_bytes(serialization.Encoding.PEM)
    )
    server = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    server.load_cert_chain(pem)
    trust = ssl.create_default_context(cadata=cert.public_bytes(serialization.Encoding.PEM).decode())
    return server, trust


def test_open_stream_wakes_a_real_tls_read(monkeypatch, tls):
    """The real SDK, HTTP client and TLS, so an upgrade that moves the socket out of our reach fails here."""
    server, trust = tls
    ours, theirs = socket.socketpair()
    done = threading.Event()

    def serve():
        with server.wrap_socket(theirs, server_side=True) as conn:
            conn.recv(65536)
            chunk = {"id": "x", "object": "chat.completion.chunk", "created": 1, "model": "m",
                     "choices": [{"index": 0, "delta": {"content": "a"}, "finish_reason": None}]}
            conn.sendall(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\n\r\ndata: " + json.dumps(chunk).encode() + b"\n\n")
            done.wait(WAIT * 2)  # then silence, like a model that is thinking

    server_thread = threading.Thread(target=serve, daemon=True)
    server_thread.start()
    monkeypatch.setattr(backend.SyncBackend, "connect_tcp", lambda self, *a, **kw: backend.SyncStream(ours))
    http = httpx2.Client(verify=trust, trust_env=False)
    client = OpenAI(base_url="https://localhost/v1", api_key="k", max_retries=0, http_client=http)
    stream = providers.open_stream(client, Profile(id="p", name="P", model="m", base_url="https://localhost/v1"), [])
    assert next(stream).choices[0].delta.content == "a"
    sock = stream._stream.response.extensions["network_stream"].get_extra_info("socket")

    thread, outcome = read_in_thread(stream)
    thread.join(0.2)
    assert thread.is_alive(), "the reader should be waiting for the next chunk"
    stream.close()
    thread.join(2)

    assert not thread.is_alive(), "close() did not wake the reader"
    assert outcome and not hasattr(outcome[0], "choices")
    assert sock.fileno() == -1
    done.set()
    server_thread.join(WAIT)
    client.close()

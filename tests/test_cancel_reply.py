"""Cancelling a reply while it is still preparing, and bounding upstream client timeouts."""

import asyncio
import threading

import pytest
from conftest import FakeStream
from test_generation import WAIT, leases
from test_illustrate import new_chat, setup_profile
from test_jobs import asgi

from app import jobs, providers


@pytest.fixture(autouse=True)
def clean_jobs():
    jobs._jobs.clear()
    jobs._preparing.clear()
    yield
    jobs._jobs.clear()
    jobs._preparing.clear()


def test_cancel_during_prepare_closes_stream_and_releases_lease(api, fake_client):
    setup_profile(api)
    cid = new_chat(api)
    entered, release = threading.Event(), threading.Event()
    closed = []

    class TrackedStream(FakeStream):
        def close(self):
            closed.append(True)

    def slow_create(**_):
        entered.set()
        assert release.wait(WAIT), "test never released open_stream"
        return TrackedStream(["should never be saved"])

    fake_client.chat.completions.create = slow_create

    async def scenario():
        send = asyncio.create_task(asgi("POST", f"/api/chats/{cid}/messages", {"content": "hello"}))
        assert await asyncio.to_thread(entered.wait, WAIT)
        status, _ = await asgi("POST", f"/api/chats/{cid}/messages/cancel")
        assert status == 204
        release.set()
        return await send

    status, body = asyncio.run(scenario())
    assert status == 200
    assert "stopped before anything was written" in body
    assert closed == [True]
    assert leases() == 0
    assert api.get(f"/api/chats/{cid}").json()["messages"] == []


def test_provider_client_sets_bounded_timeout(api):
    providers._clients.clear()
    client = providers.client_for("https://api.example.com/v1", "k")
    assert client.timeout == providers.PROVIDER_TIMEOUT
    assert client.timeout.connect == 15.0
    assert client.timeout.read == 90.0
    assert client.max_retries == 0


def test_stopped_does_not_overwrite_running_job():
    async def never():
        await asyncio.sleep(60)
        yield ""

    async def scenario():
        live = jobs.start("c1", "local", never())
        finished = jobs.stopped("c1", "local")
        assert jobs.find("c1", "local") is live
        assert not finished.running
        live.cancel()
        await asyncio.gather(live.task, return_exceptions=True)

    asyncio.run(scenario())

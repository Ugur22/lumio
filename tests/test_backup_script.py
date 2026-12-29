"""Runs deploy/backup/backup.sh against a throwaway data folder, with curl replaced by a stub that records the ping."""

import os
import shutil
import sqlite3
import subprocess
from datetime import datetime, timezone
from pathlib import Path

import pytest

from storage import Store

SCRIPT = Path(__file__).parent.parent / "deploy" / "backup" / "backup.sh"
URL = "https://ping.example/abc"

pytestmark = pytest.mark.skipif(not shutil.which("sqlite3"), reason="needs the sqlite3 command")


class Box:
    def __init__(self, root: Path):
        self.root, self.data, self.dest = root, root / "data", root / "dest"
        self.pings = root / "pings"
        (self.data / "profiles").mkdir(parents=True)
        self.dest.mkdir()
        (self.data / "profiles" / "a.json").write_text("[]")
        (self.data / "secrets.json").write_text('{"v": 2, "secrets": {}}')
        self.db = self.data / "lumio.db"
        Store(self.db)
        self.add_chat("one", "2026-12-29T10:00:00+00:00")
        curl = root / "bin" / "curl"
        curl.parent.mkdir()
        curl.write_text(f'#!/bin/sh\nfor last; do :; done\necho "$last" >> "{self.pings}"\n')
        curl.chmod(0o755)

    def add_chat(self, chat_id: str, updated: str) -> None:
        conn = sqlite3.connect(self.db)
        conn.execute("INSERT INTO chats (id, title, created, updated) VALUES (?, 't', ?, ?)", (chat_id, updated, updated))
        conn.commit()
        conn.close()

    def run(self) -> subprocess.CompletedProcess[str]:
        env = {"PATH": f"{self.root / 'bin'}:{os.environ['PATH']}", "DATA": str(self.data), "DEST": str(self.dest), "PING_URL": URL}
        return subprocess.run(["sh", str(SCRIPT)], env=env, capture_output=True, text=True, timeout=30)

    def names(self) -> set[str]:
        return {p.name for p in self.dest.iterdir()}


@pytest.fixture
def box(tmp_path):
    return Box(tmp_path)


def today() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def test_copies_everything_and_reports_success(box):
    result = box.run()

    assert result.returncode == 0, result.stderr
    assert box.names() == {today()}
    copy = box.dest / today()
    assert (copy / "secrets.json").read_text() == (box.data / "secrets.json").read_text()
    assert (copy / "profiles" / "a.json").exists()
    assert box.pings.read_text().split() == [URL]


def test_includes_rows_still_in_the_wal(box):
    conn = sqlite3.connect(box.db)
    conn.execute("INSERT INTO chats (id, title, created, updated) VALUES ('two', 't', '2026-12-29', '2026-12-29T11:00:00+00:00')")
    conn.commit()
    try:
        assert box.run().returncode == 0
    finally:
        conn.close()

    copy = sqlite3.connect(box.dest / today() / "lumio.db")
    assert copy.execute("SELECT count(*) FROM chats").fetchone()[0] == 2
    copy.close()


def test_second_run_on_a_day_replaces_the_first(box):
    box.run()
    box.add_chat("two", "2026-12-29T12:00:00+00:00")
    result = box.run()

    assert "2 chats" in result.stdout
    assert box.names() == {today()}


def test_keeps_14_days_and_leaves_other_folders_alone(box):
    for day in range(1, 21):
        (box.dest / f"2020-01-{day:02}").mkdir()
    others = {"repair-20261229-142604", "2020-01-01-1448", "manual"}
    for name in others:
        (box.dest / name).mkdir()

    assert box.run().returncode == 0
    assert box.names() == others | {today()} | {f"2020-01-{day:02}" for day in range(8, 21)}


def damage_header(box):
    with open(box.db, "r+b") as f:
        f.seek(5)
        f.write(b"\x15" * 24)


def empty_database(box):
    conn = sqlite3.connect(box.db)
    conn.execute("DELETE FROM chats")
    conn.commit()
    conn.close()


def break_secrets(box):
    (box.data / "secrets.json").write_text('{"v": 2, "sec')


def remove_secrets(box):
    (box.data / "secrets.json").unlink()


@pytest.mark.parametrize("harm", [damage_header, empty_database, break_secrets, remove_secrets])
def test_a_bad_source_fails_loudly_and_prunes_nothing(box, harm):
    old = {f"2020-01-{day:02}" for day in range(1, 21)}
    for name in old:
        (box.dest / name).mkdir()
    harm(box)

    assert box.run().returncode != 0
    assert box.names() == old
    assert box.pings.read_text().split() == [f"{URL}/fail"]

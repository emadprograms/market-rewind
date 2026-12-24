"""tools/mac/backend_watchdog.py: restart the backend when it stops answering (O2)."""
import importlib.util
import json
from pathlib import Path
from types import SimpleNamespace

import pytest

_PATH = Path(__file__).resolve().parents[3] / "tools" / "mac" / "backend_watchdog.py"
_spec = importlib.util.spec_from_file_location("backend_watchdog", _PATH)
wd = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(wd)


def test_three_unanswered_checks_in_a_row_restart():
    state, now = {}, 1000.0
    state, restart = wd.decide(state, False, now)
    assert not restart and state["fails"] == 1
    state, restart = wd.decide(state, False, now + 60)
    assert not restart and state["fails"] == 2
    state, restart = wd.decide(state, False, now + 120)
    assert restart and state["fails"] == 0 and state["restarted_at"] == now + 120


def test_an_answer_resets_the_count():
    state, _ = wd.decide({"fails": 2}, True, 1000.0)
    assert state["fails"] == 0
    state, restart = wd.decide(state, False, 1060.0)
    assert not restart and state["fails"] == 1


def test_no_counting_while_a_restart_is_starting_up():
    state = {"fails": 0, "restarted_at": 1000.0}
    for t in (1030.0, 1060.0, 1090.0, 1110.0):
        state, restart = wd.decide(state, False, t)
        assert not restart and state["fails"] == 0
    state, restart = wd.decide(state, False, 1000.0 + wd.GRACE_SECONDS + 1)
    assert state["fails"] == 1


def test_main_restarts_only_a_loaded_agent(monkeypatch, tmp_path):
    calls = []

    def fake_run(args, **_kw):
        calls.append(args[:2])
        return SimpleNamespace(returncode=0)

    monkeypatch.setattr(wd, "STATE_FILE", tmp_path / "state.json")
    monkeypatch.setattr(wd, "LOG_FILE", tmp_path / "watchdog.log")
    monkeypatch.setattr(wd.subprocess, "run", fake_run)
    monkeypatch.setattr(wd, "backend_answers", lambda *a, **k: False)
    # Bind the defaults again so the fake is used.
    monkeypatch.setattr(wd, "agent_loaded", lambda label=wd.BACKEND_LABEL: fake_run(["launchctl", "print"]).returncode == 0)
    monkeypatch.setattr(wd, "restart_backend", lambda label=wd.BACKEND_LABEL: fake_run(["launchctl", "kickstart"]).returncode == 0)

    for i in range(3):
        wd.main(now=1000.0 + 60 * i)
    assert ["launchctl", "kickstart"] in calls
    assert "restart sent" in (tmp_path / "watchdog.log").read_text()
    assert json.loads((tmp_path / "state.json").read_text())["fails"] == 0


def test_main_does_nothing_when_the_agent_is_not_loaded(monkeypatch, tmp_path):
    monkeypatch.setattr(wd, "STATE_FILE", tmp_path / "state.json")
    monkeypatch.setattr(wd, "LOG_FILE", tmp_path / "watchdog.log")
    monkeypatch.setattr(wd, "agent_loaded", lambda label=wd.BACKEND_LABEL: False)
    monkeypatch.setattr(wd, "backend_answers", lambda *a, **k: pytest.fail("must not check"))
    assert wd.main(now=1000.0) == 0
    assert not (tmp_path / "watchdog.log").exists()


def test_backend_answers_is_false_when_nothing_listens():
    assert wd.backend_answers("http://127.0.0.1:9/api/status", timeout=0.5) is False

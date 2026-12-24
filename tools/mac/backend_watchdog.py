#!/usr/bin/env python3
"""Restart the Market Rewind backend when it hangs.

launchd's KeepAlive restarts the backend only when the process exits. A backend that is
still running but no longer answers (ISSUES-2026-12-18 O2) stays stuck. This watchdog is
run by launchd every minute (com.marketrewind.watchdog, see install-startup.sh). Each run
asks the backend for /api/status; after FAILS_BEFORE_RESTART unanswered checks in a row it
restarts the backend agent with `launchctl kickstart -k`, then waits GRACE_SECONDS for it
to come back before checking again.

It is Python, not a shell script, on purpose: macOS blocks a launchd-spawned /bin/bash
from running a script under ~/Documents (see install-startup.sh), while the backend's own
Python runs from there fine.

Uses only the standard library. Log: ~/Library/Logs/MarketRewind/watchdog.log.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import time
import urllib.request
from pathlib import Path
from typing import Callable, Optional

BACKEND_LABEL = "com.marketrewind.backend"
STATUS_URL = os.environ.get("MARKET_REWIND_STATUS_URL", "http://127.0.0.1:8765/api/status")
TIMEOUT_SECONDS = 5
FAILS_BEFORE_RESTART = 3
GRACE_SECONDS = 120

LOG_DIR = Path.home() / "Library" / "Logs" / "MarketRewind"
STATE_FILE = LOG_DIR / "watchdog.state.json"
LOG_FILE = LOG_DIR / "watchdog.log"


def backend_answers(url: str = STATUS_URL, timeout: float = TIMEOUT_SECONDS) -> bool:
    try:
        with urllib.request.urlopen(url, timeout=timeout) as resp:  # noqa: S310 - local URL
            return 200 <= resp.status < 500
    except Exception:
        return False


def decide(state: dict, answered: bool, now: float) -> tuple[dict, bool]:
    """The next state, and whether to restart the backend now.

    `state` holds `fails` (unanswered checks in a row) and `restarted_at` (epoch seconds).
    Within GRACE_SECONDS of a restart nothing is counted, so a slow start is not a hang.
    """
    fails = int(state.get("fails", 0))
    restarted_at = state.get("restarted_at")
    if restarted_at is not None and now - float(restarted_at) < GRACE_SECONDS:
        return ({"fails": 0, "restarted_at": restarted_at}, False)
    if answered:
        return ({"fails": 0, "restarted_at": restarted_at}, False)
    fails += 1
    if fails >= FAILS_BEFORE_RESTART:
        return ({"fails": 0, "restarted_at": now}, True)
    return ({"fails": fails, "restarted_at": restarted_at}, False)


def agent_loaded(label: str = BACKEND_LABEL, run: Callable = subprocess.run) -> bool:
    target = f"gui/{os.getuid()}/{label}"
    result = run(["launchctl", "print", target], capture_output=True, text=True)
    return result.returncode == 0


def restart_backend(label: str = BACKEND_LABEL, run: Callable = subprocess.run) -> bool:
    target = f"gui/{os.getuid()}/{label}"
    result = run(["launchctl", "kickstart", "-k", target], capture_output=True, text=True)
    return result.returncode == 0


def load_state(path: Optional[Path] = None) -> dict:
    path = path or STATE_FILE
    try:
        return json.loads(path.read_text())
    except Exception:
        return {}


def save_state(state: dict, path: Optional[Path] = None) -> None:
    path = path or STATE_FILE
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(state))


def log(message: str, path: Optional[Path] = None) -> None:
    path = path or LOG_FILE
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a") as fh:
        fh.write(f"{time.strftime('%Y-%m-%d %H:%M:%S')} {message}\n")


def main(now: Optional[float] = None) -> int:
    now = time.time() if now is None else now
    if not agent_loaded():
        # The backend is not under launchd (stopped, or run by hand): nothing to restart.
        save_state({})
        return 0
    answered = backend_answers()
    state, restart = decide(load_state(), answered, now)
    if not answered and not restart:
        log(f"backend did not answer {STATUS_URL} ({state.get('fails', 0)} of {FAILS_BEFORE_RESTART})")
    if restart:
        ok = restart_backend()
        log(f"backend stopped answering {FAILS_BEFORE_RESTART} checks in a row; restart {'sent' if ok else 'FAILED'}")
    save_state(state)
    return 0


if __name__ == "__main__":
    sys.exit(main())

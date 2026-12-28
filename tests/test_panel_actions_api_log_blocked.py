"""While the action log cannot be read, no action writes (Deniz 2026-12-11, condition of plan r2; also for P7).

"Solange das Protokoll wegen eines Lesefehlers nicht lesbar ist, schreibt keine Aktion hinein und
\N{LATIN SMALL LETTER U WITH DIAERESIS}berschreibt es nicht; Schreibaktionen werden mit klarer Meldung abgelehnt,
bis es wieder lesbar ist."

Each cause that leaves the log unreadable in place (a read error, a log of a newer HAGHS, a log that could not be
renamed) refuses every action with `log_unreadable` before its check: the registry, the file and the log stay as
they are. Each refused command reads the file once more; once it can be read, the next action runs and is logged.
"""

from __future__ import annotations

import json
import logging
from collections.abc import Iterator
from contextlib import ExitStack, contextmanager
from datetime import timedelta
from pathlib import Path
from typing import Any
from unittest.mock import Mock, patch

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.helpers import issue_registry as ir
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util
from pytest_homeassistant.common import MockConfigEntry, async_fire_time_changed

from custom_components.haghs.const import DOMAIN
from custom_components.haghs.panel import action_log
from tests.test_panel import _patches
from tests.test_panel_actions_api import ZOMBIE, _call, _do, _labels, _setup
from tests.test_panel_api import _client

CAUSES = ["read-error", "newer-version", "not-moved"]
ON_DISK = b'{"version": 1, "data": "kept as it is"}'
GOOD = {
    "entries": [
        {"id": "0", "ts": "2026-12-10T12:00:00+00:00", "action": "recalculate", "result": "ok"}
    ]
}
REFUSED = {"code": "log_unreadable", "message": "log_unreadable"}


@pytest.fixture
def storage_dir(hass: HomeAssistant, tmp_path: Path) -> Path:
    """The config directory in a temporary folder, so the file the log would read is really on disk."""
    hass.config.config_dir = str(tmp_path)
    folder = tmp_path / ".storage"
    folder.mkdir()
    return folder


@pytest.fixture
async def client(hass: HomeAssistant, hass_ws_client, storage_dir: Path) -> Any:
    psi_sync, psi_async, disk = _patches()
    with psi_sync, psi_async, disk:
        yield await _client(hass, hass_ws_client)


def _envelope(key: str, data: Any, version: int = 1) -> dict[str, Any]:
    return {"version": version, "key": key, "data": data}


@contextmanager
def _blocked(
    hass_storage: dict[str, Any], folder: Path, key: str, cause: str
) -> Iterator[Mock | None]:
    """The log of `key` on disk and in the (mocked) store, unreadable in place for `cause` while inside."""
    (folder / key).write_bytes(ON_DISK)
    with ExitStack() as stack:
        reads: Mock | None = None
        if cause == "read-error":
            hass_storage[key] = _envelope(key, GOOD)
            reads = Mock(side_effect=OSError("I/O error"))
            stack.enter_context(patch.object(Store, "async_load", reads))
        elif cause == "newer-version":
            hass_storage[key] = _envelope(key, GOOD, version=9)
        else:
            hass_storage[key] = _envelope(key, ["not", "a", "log"])
            stack.enter_context(
                patch.object(
                    action_log.os, "rename", Mock(side_effect=PermissionError("read-only"))
                )
            )
        yield reads


def _files(folder: Path, key: str) -> list[str]:
    """The log file and anything renamed from it."""
    return sorted(path.name for path in folder.glob(f"{key}*"))


async def _flushed(hass: HomeAssistant) -> None:
    async_fire_time_changed(hass, dt_util.utcnow() + timedelta(seconds=2))
    await hass.async_block_till_done()


def _log(hass: HomeAssistant, entry: MockConfigEntry) -> action_log.ActionLog:
    return hass.data[action_log.DATA_ACTION_LOGS][entry.entry_id]


@pytest.mark.parametrize("cause", CAUSES)
async def test_no_action_writes_while_the_log_cannot_be_read(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    storage_dir: Path,
    client: Any,
    cause: str,
) -> None:
    entry = await _setup(hass)
    key = action_log.action_log_key(entry.entry_id)
    rev = entry.runtime_data.result_rev
    with _blocked(hass_storage, storage_dir, key, cause) as reads:
        stored = json.loads(json.dumps(hass_storage[key]))
        for command, params in (
            ("ignore", {"entity_id": ZOMBIE, "confirm": True}),
            ("ignore", {"entity_id": ZOMBIE}),  # the preview too: the dialog says why at once
            ("disable", {"entity_id": ZOMBIE, "confirm": True}),
            ("haghs/recalculate", {}),
        ):
            response = await _call(client, command, entry, **params)
            assert response["success"] is False, command
            assert response["error"] == REFUSED, command
        await _flushed(hass)
        if reads is not None:
            # The first command loads and reads once more; every later one reads once more, no more.
            assert reads.call_count == 5
    assert _log(hass, entry).blocked is True
    assert _log(hass, entry).entries() == []  # nothing logged
    assert _labels(hass) == set()  # nothing written in Home Assistant
    assert hass.states.get(ZOMBIE) is not None
    assert entry.runtime_data.result_rev == rev  # not even a recalculation
    assert hass_storage[key] == stored  # the file is never written over
    assert (storage_dir / key).read_bytes() == ON_DISK
    assert _files(storage_dir, key) == [key]  # nor renamed


@pytest.mark.parametrize("cause", CAUSES)
async def test_once_the_log_can_be_read_again_the_next_action_runs_and_is_logged(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    storage_dir: Path,
    client: Any,
    cause: str,
) -> None:
    entry = await _setup(hass)
    key = action_log.action_log_key(entry.entry_id)
    with _blocked(hass_storage, storage_dir, key, cause):
        response = await _call(client, "ignore", entry, entity_id=ZOMBIE, confirm=True)
        assert response["error"] == REFUSED
        if cause != "read-error":
            # Readable again: the file restored from a backup (the read error simply passes).
            hass_storage[key] = _envelope(key, GOOD)
            # Real Home Assistant keeps no copy of a read (Store._data is set only by a save, and a blocked log
            # never saves), so the next read sees the restored file. The test harness of the minimum Home
            # Assistant keeps its first answer in Store._data and serves it again; drop that copy of the harness.
            _log(hass, entry)._store._data = None
    if cause != "read-error":
        assert ir.async_get(hass).async_get_issue(
            DOMAIN, action_log.action_log_pause_issue_id(entry.entry_id)
        )
    done = await _do(client, "ignore", entry, entity_id=ZOMBIE)
    assert done["ok"] is True
    assert _labels(hass) == {"haghs_ignore"}
    log = _log(hass, entry)
    assert log.blocked is False
    # The old entries are back, then the new action.
    assert [(e["id"], e["action"], e["result"]) for e in log.entries()][:1] == [
        ("0", "recalculate", "ok")
    ]
    assert [(e["action"], e["result"]) for e in log.entries()][1:] == [("ignore", "ok")]
    await _flushed(hass)
    assert hass_storage[key]["data"] == {"entries": log.entries()}
    # The "paused" repair goes with it (a read error raised none), and no other HAGHS repair is left.
    assert [issue_id for (domain, issue_id) in ir.async_get(hass).issues if domain == DOMAIN] == []


@pytest.mark.parametrize("cause", CAUSES)
async def test_saving_settings_waits_for_a_readable_log_too(
    hass: HomeAssistant,
    hass_storage: dict[str, Any],
    storage_dir: Path,
    client: Any,
    cause: str,
) -> None:
    """The panel's settings save (`haghs/options/set`) writes into the log like every action: while the log cannot
    be read it is refused with `log_unreadable` and stores nothing; once the log is readable it saves and logs."""
    entry = await _setup(hass)
    key = action_log.action_log_key(entry.entry_id)
    options = dict(entry.options)
    wanted = int({**entry.data, **entry.options}.get("update_interval", 60)) + 60
    with _blocked(hass_storage, storage_dir, key, cause):
        stored = json.loads(json.dumps(hass_storage[key]))
        response = await _call(
            client, "haghs/options/set", entry, changes={"update_interval": wanted}
        )
        assert response["success"] is False
        assert response["error"] == REFUSED
        await _flushed(hass)
        assert dict(entry.options) == options  # nothing stored
        assert _log(hass, entry).entries() == []  # nothing logged
        assert hass_storage[key] == stored  # the file is never written over
        if cause != "read-error":
            hass_storage[key] = _envelope(key, GOOD)
            _log(hass, entry)._store._data = None  # the minimum harness's copy (see the test above)
    response = await _call(client, "haghs/options/set", entry, changes={"update_interval": wanted})
    assert response["success"] is True, response
    assert response["result"]["ok"] is True
    await hass.async_block_till_done()
    assert hass.config_entries.async_get_entry(entry.entry_id).options["update_interval"] == wanted
    log = _log(hass, entry)
    assert log.blocked is False
    assert [(e["action"], e["result"]) for e in log.entries()][-1] == ("options", "ok")


async def test_a_log_that_stays_unreadable_stays_blocked_quietly(
    hass: HomeAssistant, hass_storage: dict[str, Any], storage_dir: Path, caplog
) -> None:
    """The retry warns no second time and renames nothing; the first read already did what was needed."""
    key = action_log.action_log_key("entry_1")
    with _blocked(hass_storage, storage_dir, key, "not-moved"):
        log = action_log.ActionLog(hass, "entry_1")
        await log.async_load()
        caplog.clear()
        assert await log.async_try_unblock() is False
    assert log.blocked is True
    assert [r.getMessage() for r in caplog.records if r.levelno >= logging.INFO] == []
    assert (storage_dir / key).read_bytes() == ON_DISK
    assert _files(storage_dir, key) == [key]
    # Not blocked: nothing to retry.
    hass_storage[key] = _envelope(key, GOOD)
    readable = action_log.ActionLog(hass, "entry_2")
    await readable.async_load()
    assert await readable.async_try_unblock() is True

"""Package Q3, review round 2 of PR #293: the rollback of a failed Ignore.

- A label the failed Ignore created but cannot delete again stays, with a WARNING; the action log keeps the original
  failure.
- The rollback never deletes a label an area carries.
- The rollback never deletes a label that an option of a HAGHS entry names (ignore labels, conditional ignore
  labels, stale watch labels, the legacy single ignore label), even when that option named it before the label
  existed (a label id that comes back under the same name).
"""

from __future__ import annotations

import logging
from collections.abc import Iterator
from typing import Any
from unittest.mock import Mock, patch

import pytest
from homeassistant.core import HomeAssistant
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import label_registry as lr

from custom_components.haghs.const import (
    CONF_CONDITIONAL_IGNORE_ENTITY,
    CONF_CONDITIONAL_IGNORE_LABELS,
    CONF_IGNORE_LABEL,
    CONF_IGNORE_LABELS,
    CONF_STALE_WATCH_LABELS,
)
from tests.test_panel import _patches
from tests.test_panel_actions_api import ZOMBIE, _call, _labels, _log, _setup
from tests.test_panel_api import _client

LABEL = "haghs_ignore"  # the id the label registry gives the label haghs_ignore


@pytest.fixture
def measured() -> Iterator[None]:
    """PSI and disk patched for the whole test: every action ends with a real recalculation."""
    psi_sync, psi_async, disk = _patches()
    with psi_sync, psi_async, disk:
        yield


@pytest.fixture
async def client(hass: HomeAssistant, hass_ws_client: Any, measured: None) -> Any:
    return await _client(hass, hass_ws_client)


async def test_a_created_label_that_cannot_be_deleted_again_stays_with_a_warning(
    hass: HomeAssistant, client: Any, caplog: pytest.LogCaptureFixture
) -> None:
    entry = await _setup(hass, labels=())
    caplog.set_level(logging.WARNING)
    with (
        patch.object(
            hass.config_entries, "async_update_entry", Mock(side_effect=RuntimeError("options"))
        ),
        patch.object(
            lr.async_get(hass), "async_delete", Mock(side_effect=RuntimeError("label"))
        ) as delete,
    ):
        response = await _call(client, "ignore", entry, entity_id=ZOMBIE, confirm=True)
    assert response["error"]["code"] == "error"  # the original failure, not the rollback's
    delete.assert_called_once_with(LABEL)
    assert _labels(hass) == set()  # the entity got its labels back
    assert lr.async_get(hass).async_get_label(LABEL) is not None
    record = _log(hass, entry)[-1]
    assert (record["action"], record["result"], record["error_code"]) == (
        "ignore",
        "error",
        "error",
    )
    (warning,) = [
        r
        for r in caplog.records
        if r.levelno == logging.WARNING and "delete the label" in r.getMessage()
    ]
    assert LABEL in warning.getMessage()
    assert warning.exc_info is not None


@pytest.mark.parametrize(
    "options",
    [
        pytest.param({CONF_STALE_WATCH_LABELS: [LABEL]}, id="stale-watch-labels"),
        pytest.param(
            {
                CONF_CONDITIONAL_IGNORE_LABELS: [LABEL],
                CONF_CONDITIONAL_IGNORE_ENTITY: "input_boolean.away",
            },
            id="conditional-ignore-labels",
        ),
        pytest.param({CONF_IGNORE_LABEL: LABEL}, id="legacy-ignore-label"),
        pytest.param({CONF_IGNORE_LABELS: [LABEL]}, id="ignore-labels"),
    ],
)
async def test_the_rollback_keeps_a_created_label_that_an_option_names(
    hass: HomeAssistant, client: Any, options: dict[str, Any]
) -> None:
    """The option names the id before the label exists; Ignore creates it under that id and then fails."""
    entry = await _setup(hass, labels=(), options=options)
    assert lr.async_get(hass).async_get_label(LABEL) is None
    with patch.object(
        hass.config_entries, "async_update_entry", Mock(side_effect=RuntimeError("options"))
    ):
        response = await _call(client, "ignore", entry, entity_id=ZOMBIE, confirm=True)
    assert response["error"]["code"] == "error"
    assert _labels(hass) == set()
    assert lr.async_get(hass).async_get_label(LABEL) is not None  # named by an option: kept
    assert _log(hass, entry)[-1]["result"] == "error"


async def test_the_rollback_keeps_a_created_label_that_an_area_carries(
    hass: HomeAssistant, client: Any
) -> None:
    """Ignore creates haghs_ignore; by the time it fails an area (id "garage", not the label id) carries the label."""
    entry = await _setup(hass, labels=())
    garage = ar.async_get(hass).async_create("Garage")
    assert garage.id != LABEL

    def area_takes_the_label_then_fails(*_args: Any, **_kwargs: Any) -> None:
        ar.async_get(hass).async_update(garage.id, labels={LABEL})
        raise RuntimeError("options")

    with patch.object(
        hass.config_entries, "async_update_entry", Mock(side_effect=area_takes_the_label_then_fails)
    ):
        response = await _call(client, "ignore", entry, entity_id=ZOMBIE, confirm=True)
    assert response["error"]["code"] == "error"  # the original failure
    assert _labels(hass) == set()  # the entity got its labels back
    assert lr.async_get(hass).async_get_label(LABEL) is not None  # the area carries it: kept
    assert ar.async_get(hass).async_get_area(garage.id).labels == {LABEL}
    record = _log(hass, entry)[-1]
    assert (record["action"], record["result"], record["error_code"]) == (
        "ignore",
        "error",
        "error",
    )

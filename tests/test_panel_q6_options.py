"""`haghs/options/set` names the field of an error on one item of a list (v2.6.0b3, q6).

A form schema that checks a list item by item reports a refused item with the path ``[key, index]`` (a dict inside
a field: ``[key, name]``). Such an error belongs to the field the path starts with, not to ``base``, so the page can
show it at that field.
"""

from __future__ import annotations

from typing import Any
from unittest.mock import patch

import pytest
import voluptuous as vol
from homeassistant.core import HomeAssistant
from pytest_homeassistant.common import MockConfigEntry

from custom_components.haghs.const import (
    _CONFIG_VERSION,
    CONF_DB_SENSOR,
    CONF_IGNORE_LABELS,
    CONF_STORAGE_TYPE,
    DOMAIN,
)
from custom_components.haghs.panel import options_api

# A form schema with a field checked item by item and one with a nested dict: errors inside them carry a longer path.
NESTED = vol.Schema(
    {
        vol.Optional(CONF_IGNORE_LABELS): [str],
        vol.Optional(CONF_DB_SENSOR): {"kind": str},
    },
    extra=vol.ALLOW_EXTRA,
)


@pytest.mark.parametrize(
    ("changes", "errors"),
    [
        ({CONF_IGNORE_LABELS: ["ok", 5]}, {CONF_IGNORE_LABELS: "invalid_format"}),
        ({CONF_DB_SENSOR: {"kind": 5}}, {CONF_DB_SENSOR: "invalid_format"}),
        (
            {CONF_IGNORE_LABELS: [5], CONF_DB_SENSOR: {"kind": 5}},
            {CONF_IGNORE_LABELS: "invalid_format", CONF_DB_SENSOR: "invalid_format"},
        ),
    ],
)
async def test_an_error_inside_a_field_is_reported_at_that_field(
    hass: HomeAssistant, changes: dict[str, Any], errors: dict[str, str]
) -> None:
    entry = MockConfigEntry(
        domain=DOMAIN,
        title="Home",
        data={CONF_STORAGE_TYPE: "ssd"},
        options={},
        version=_CONFIG_VERSION.major,
        minor_version=_CONFIG_VERSION.minor,
    )
    entry.add_to_hass(hass)

    with patch.object(options_api, "build_schema", return_value=NESTED):
        values, found = options_api.check_changes(entry, changes, [entry])

    assert values is None
    assert found == errors

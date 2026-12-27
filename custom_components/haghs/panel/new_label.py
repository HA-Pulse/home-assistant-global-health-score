"""The first ignore label, for a bulk run that ignores several entities while none is set up yet (v2.7).

The run gives the entities the default label, and only when it is over the label becomes an ignore label of the HAGHS
entry: that changes the options and reloads the entry, which must never happen inside a run.
"""

from __future__ import annotations

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers import label_registry as lr

from ..config_flow import _ensure_default_label
from ..const import CONF_IGNORE_LABELS
from .action_parts import default_label_id, label_in_use
from .actions import ActionError


class NewIgnoreLabel:
    """The default ignore label from the first entity that gets it to the option that makes it count."""

    def __init__(self, hass: HomeAssistant, entry: ConfigEntry) -> None:
        self._hass = hass
        self._entry = entry
        self._label_id: str | None = None
        self._created = False

    def ensure(self) -> str:
        """The label's ID. An existing label of that name is used, otherwise it is created now."""
        if self._label_id is None:
            existed = default_label_id(self._hass) is not None
            self._label_id = _ensure_default_label(self._hass)
            if self._label_id is None:
                raise ActionError("no_ignore_label")
            self._created = not existed
        return self._label_id

    def settle(self, used: bool) -> bool:
        """The run is over. ``used``: an entity got the label, so it becomes an ignore label; otherwise a label this run
        created goes again. Returns whether the entry reloads."""
        label_id, self._label_id = self._label_id, None
        if label_id is None:
            return False
        if not used:
            if self._created and not label_in_use(self._hass, label_id):
                lr.async_get(self._hass).async_delete(label_id)
            return False
        labels = list({**self._entry.data, **self._entry.options}.get(CONF_IGNORE_LABELS) or [])
        if label_id in labels:
            return False
        return self._hass.config_entries.async_update_entry(
            self._entry,
            options={**self._entry.options, CONF_IGNORE_LABELS: [*labels, label_id]},
        )

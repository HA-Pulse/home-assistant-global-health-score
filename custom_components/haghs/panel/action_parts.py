"""What the reversible actions share: names, places, the preview and what an action is."""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import label_registry as lr

from ..const import (
    CONF_CONDITIONAL_IGNORE_LABELS,
    CONF_IGNORE_LABEL,
    CONF_IGNORE_LABELS,
    CONF_STALE_WATCH_LABELS,
    DEFAULT_IGNORE_LABEL_NAME,
    DOMAIN,
)
from ..missing import MissingRule, zombie_domain
from ..scoring import Change, apply_change, gain
from . import actions
from .action_log import ActionLog, record_label
from .actions import ActionContext, ActionError, require_complete_cycle
from .labels import area_id_of

if TYPE_CHECKING:
    from ..coordinator import HaghsDataUpdateCoordinator


PREVIEW_FORMAT = "haghs-action-preview/1"
# The options that name labels: a rollback never deletes a label one of them names.
_LABEL_OPTIONS: tuple[str, ...] = (
    CONF_IGNORE_LABELS,
    CONF_CONDITIONAL_IGNORE_LABELS,
    CONF_STALE_WATCH_LABELS,
    CONF_IGNORE_LABEL,
)
# Exclusion kinds whose entity row Unignore undoes (the label is on the entity itself).
LABEL_KINDS = frozenset({"label", "conditional_label"})


def refusal(code: str, message: str | None = None) -> ActionError:
    return ActionError(code, message)


def label_info(hass: HomeAssistant, label_id: str | None) -> dict[str, Any] | None:
    if label_id is None:
        return None
    label = lr.async_get(hass).async_get_label(label_id)
    return {"label_id": label_id, "name": label.name if label is not None else label_id}


def configured_labels(hass: HomeAssistant, entry: ConfigEntry) -> list[str]:
    """The entry's ignore labels (not the conditional ones) that still exist, in their configured order."""
    options = {**entry.data, **entry.options}
    registry = lr.async_get(hass)
    return [
        label
        for label in options.get(CONF_IGNORE_LABELS) or []
        if isinstance(label, str) and registry.async_get_label(label) is not None
    ]


def default_label_id(hass: HomeAssistant) -> str | None:
    """The existing label named like the default ignore label (what `_ensure_default_label` would reuse)."""
    for label_id, label in lr.async_get(hass).labels.items():
        if label.name.lower() == DEFAULT_IGNORE_LABEL_NAME.lower():
            return label_id
    return None


def place_of(hass: HomeAssistant, reg_entry: er.RegistryEntry) -> dict[str, Any]:
    """Name, integration and area of the entity, as the dialog shows them."""
    state = hass.states.get(reg_entry.entity_id)
    name = (
        (state.attributes.get("friendly_name") if state is not None else None)
        or reg_entry.name
        or reg_entry.original_name
        or reg_entry.entity_id
    )
    device = dr.async_get(hass).async_get(reg_entry.device_id) if reg_entry.device_id else None
    area_id = area_id_of(
        hass, reg_entry, device
    )  # older cores: the entity's area, else its device's
    area = ar.async_get(hass).async_get_area(area_id) if area_id else None
    return {
        "name": str(name),
        "integration": reg_entry.platform,
        "area_name": area.name if area is not None else None,
    }


def counts_after(
    hass: HomeAssistant,
    coord: HaghsDataUpdateCoordinator,
    entity_id: str,
    missing: MissingRule | None = None,
) -> bool | None:
    """Whether the entity would count as a zombie without its exclusion (as the Excluded row's chip says).

    A bulk preview passes one ``missing`` for all its rows; a single preview gets its own."""
    if not zombie_domain(entity_id.split(".", 1)[0]):
        return False  # a pending update (the Core lag row) is never a zombie
    state = hass.states.get(entity_id)
    if state is None:
        return None  # a disabled entity has no state: unknown until it runs again
    return (missing or coord.missing_now())(state, er.async_get(hass).async_get(entity_id))


def gain_of(coord: HaghsDataUpdateCoordinator, entity_ids: list[str]) -> dict[str, Any] | None:
    """What these zombies less bring (the score formula itself, as the group chip); None without complete
    inputs. One for the single dialogs, the eligible ones for a bulk preview (Q8): never a sum of single gains."""
    inputs = coord.score_inputs
    if not inputs.complete:
        return None
    change = Change.zombie_subset(len(entity_ids), coord.cycle.zombies_per_failed_entry(entity_ids))
    found = gain(inputs, change)
    return {
        "points": found.points,
        "score_before": inputs.score,
        "score_after": found.score_after,
        "application_before": inputs.application,
        "application_after": apply_change(inputs, change).application,
        "blocked_by": found.blocked_by,
        "blockers": list(found.blockers),
    }


def preview_of(context: ActionContext, **fields: Any) -> dict[str, Any]:
    """Every preview has the same fields (None where a field does not apply)."""
    base: dict[str, Any] = {
        "format": PREVIEW_FORMAT,
        "action": context.action,
        "entity_id": context.target,
        "name": None,
        "integration": None,
        "area_name": None,
        "gain": None,
        "label": None,
        "labels": [],
        "create_label": None,
        "adds_ignore_label": False,
        "would_count": None,
        "still_excluded": None,
        "reload_after_s": None,
    }
    base.update(context.extra.get("where", {}))
    base.update(fields)
    return base


def current_zombie(
    hass: HomeAssistant, coord: HaghsDataUpdateCoordinator, entity_id: str
) -> er.RegistryEntry:
    """The registry entry of a zombie of the current cycle that is still counted, else a refusal."""
    require_complete_cycle(coord)  # Ignore and Disable need a complete zombie list
    if entity_id not in coord.cycle.zombies:
        raise refusal("not_a_zombie")
    reg_entry = er.async_get(hass).async_get(entity_id)
    if reg_entry is None:
        # Without a registry entry Home Assistant keeps no labels or settings for the entity.
        raise refusal("ha_refused")
    if coord.exclusions.find(entity_id, reg_entry) is not None:
        raise refusal("not_a_zombie")  # excluded since the cycle (ignored or disabled meanwhile)
    return reg_entry


def excluded_entity(
    hass: HomeAssistant, coord: HaghsDataUpdateCoordinator, entity_id: str
) -> tuple[er.RegistryEntry, Any]:
    """The registry entry and exclusion of an entity of a single-entity Excluded row, else `not_excluded`."""
    reg_entry = er.async_get(hass).async_get(entity_id)
    if reg_entry is None:
        raise refusal("not_excluded")
    state = hass.states.get(entity_id)
    # The Excluded list covers the zombie domains and pending updates (the Core lag row included).
    listed = zombie_domain(reg_entry.domain) or (
        reg_entry.domain == "update" and state is not None and state.state == "on"
    )
    found = coord.exclusions.find(entity_id, reg_entry) if listed else None
    if found is None:
        raise refusal("not_excluded")
    return reg_entry, found


def last_lasting(
    log: ActionLog, action: str, target: str, label_id: str | None = None
) -> str | None:
    """The log id of the last successful `action` on `target` (what Unignore / Enable undo), if HAGHS made it.

    With `label_id` (Unignore) only an ignore of that label matches; ignores and unignores of another label on the
    same entity are about that other label and neither match nor end the search.
    """
    for record in reversed(log.entries()):
        if record.get("target") == target and record.get("result") == "ok":
            if (
                label_id is not None
                and record.get("action") in ("ignore", "unignore")
                and record_label(record) != label_id
            ):
                continue
            if record.get("action") == action:
                return record.get("id")
            if record.get("action") in ("ignore", "unignore", "disable", "enable"):
                return None
    return None


def label_in_use(hass: HomeAssistant, label_id: str) -> bool:
    """Whether an entity, device or area carries the label, or an option of a HAGHS entry names it."""
    if er.async_entries_for_label(er.async_get(hass), label_id):
        return True
    if dr.async_entries_for_label(dr.async_get(hass), label_id):
        return True
    if ar.async_entries_for_label(ar.async_get(hass), label_id):
        return True
    return any(
        label_id in _option_labels({**entry.data, **entry.options})
        for entry in hass.config_entries.async_entries(DOMAIN)
    )


def _option_labels(options: dict[str, Any]) -> set[str]:
    """Every label a HAGHS option names: the ignore labels, the conditional ignore labels (the labels of the
    label-and-helper pair), the stale watch labels and the legacy single ignore label."""
    found: set[str] = set()
    for key in _LABEL_OPTIONS:
        value = options.get(key)
        if isinstance(value, str):
            found.add(value)
        elif isinstance(value, (list, tuple, set)):
            found.update(item for item in value if isinstance(item, str))
    return found


def registry_entry_of(registry: er.EntityRegistry, entity_id: str) -> er.RegistryEntry:
    """The entry the check found; gone since the check means the list changed."""
    reg_entry = registry.async_get(entity_id)
    if reg_entry is None:
        raise refusal("changed")
    return reg_entry


# --- The actions ------------------------------------------------------------------------------------------------


class Action:
    """check / preview / execute of one action; `run` hands them to the write layer."""

    def __init__(
        self,
        hass: HomeAssistant,
        entry: ConfigEntry,
        coord: HaghsDataUpdateCoordinator,
        log: ActionLog,
        context: ActionContext,
    ) -> None:
        self.hass = hass
        self.entry = entry
        self.coord = coord
        self.log = log
        self.context = context
        self.options_changed = False

    async def check(self, context: ActionContext) -> None:
        raise NotImplementedError

    @staticmethod
    def confirmed(context: ActionContext) -> bool:
        """Only `confirm: true` writes; anything else (false, missing) answers with the preview."""
        return context.params.get("confirm") is True

    def preview(self, context: ActionContext) -> dict[str, Any]:
        return preview_of(context)

    async def execute(self, context: ActionContext) -> None:
        raise NotImplementedError

    def result(self, result: dict[str, Any]) -> dict[str, Any]:
        return result

    async def refresh(self) -> int | None:
        if self.options_changed:
            return None  # the entry reloads with the new ignore labels and calculates then
        await self.coord.async_refresh()
        return self.coord.result_rev

    async def run(self) -> dict[str, Any]:
        result = await actions.async_run_action(
            self.hass,
            entry_id=self.entry.entry_id,
            log=self.log,
            context=self.context,
            check=self.check,
            confirmed=self.confirmed,
            preview=self.preview,
            execute=self.execute,
            refresh=self.refresh,
        )
        return self.result(result)

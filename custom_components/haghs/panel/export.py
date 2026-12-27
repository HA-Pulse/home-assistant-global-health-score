"""The panel's exports (SPEC item 9): the AI report (`haghs-report/1`) and the zombie CSV.

Both are built in Home Assistant from the last cycle and returned over WebSocket; the browser copies or downloads
them, nothing leaves the instance. The report body is a fixed format (English headings and field names, like the CSV
header); only "Notes for AI" is prose and comes from the translations (category "common"). With ``anonymize`` (the
default) entity IDs, names, devices, areas, integration titles, labels and patterns become pseudonyms that are stable
within one export; domains, integration domains, reasons and numbers stay.
"""

from __future__ import annotations

import csv
import hashlib
import importlib
import io
import json
import logging
import re
from collections.abc import Awaitable, Callable
from datetime import datetime
from types import ModuleType
from typing import TYPE_CHECKING, Any

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import __version__ as HA_VERSION
from homeassistant.core import HomeAssistant
from homeassistant.helpers import area_registry as ar
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.translation import async_get_translations
from homeassistant.loader import async_get_integration
from homeassistant.util import dt as dt_util

from ..const import DOMAIN
from .actions import ActionError
from .api import async_entry_context
from .snapshot import build_snapshot, zombies

if TYPE_CHECKING:
    from ..coordinator import HaghsDataUpdateCoordinator
    from .actions import ActionLog

_LOGGER = logging.getLogger(__name__)

REPORT_FORMAT = "haghs-report/1"
# The fixed headings of the report, in this order (SPEC item 9). History only while a history module provides it.
HISTORY_HEADING = "## History (30 days)"
HEADINGS: tuple[str, ...] = (
    "# HAGHS report",
    "## Summary",
    "## What moves the score",
    "## What helps most",
    "## Zombies",
    "## Excluded",
    "## Coverage",
    HISTORY_HEADING,
    "## Notes for AI",
    "## Data",
)
HISTORY_DAYS = 30
# Zombies and exclusion rows listed in the report (markdown and JSON); the totals stay complete, the zombie CSV
# carries every zombie.
REPORT_LIST_CAP = 100
CSV_HEADER: tuple[str, ...] = (
    "entity_id",
    "name",
    "domain",
    "integration",
    "device",
    "area",
    "reason",
    "since",
    "group_gain",
)
# "Notes for AI": translation keys of the category "common", in this order; the last one only when anonymized.
NOTE_KEYS: tuple[str, ...] = (
    "export_note_computed",
    "export_note_informational",
    "export_note_zombie",
    "export_note_disable",
    "export_note_integration",
    "export_note_updates",
    "export_note_secrets",
)
NOTE_KEY_PSEUDONYMS = "export_note_pseudonyms"
# Counts of what only informs (no points).
_INFORMATIONAL = (
    ("dead_devices", "dead_device_count"),
    ("empty_devices", "empty_device_count"),
    ("unregistered", "unregistered_count"),
    ("stale_candidates", "stale_candidate_count"),
)
# Exclusion kinds whose row names a device or an integration entry instead of one entity.
_DEVICE_ROWS = frozenset({"disabled_device"})
_INTEGRATION_ROWS = frozenset(
    {"disabled_config_entry", "ignored_integration_entry", "ignored_restart"}
)
_HISTORY_MODULE = "history"
# What a history module (P3) offers the report: ``async_report_history(hass, entry_id, days)`` returning
# ``{"points": [...], "moves": [...]}`` of `haghs-history/1`, or None.
HISTORY_PROVIDER = "async_report_history"
# The fields of `haghs-history/1` (SPEC D.2) the report takes over; anything else a provider returns stays out,
# so no name or ID can reach an anonymized report through the history.
_HISTORY_POINT_FIELDS = ("t", "global", "hardware", "application")
_HISTORY_MOVE_FIELDS = ("t", "from", "to", "kind")
_HISTORY_REASON_FIELDS = ("source", "before", "after", "count_before", "count_after")
# CSV columns that carry text; a cell starting with one of these characters gets a leading apostrophe, so a
# spreadsheet does not read it as a formula (OWASP CSV injection). Numbers stay as they are; `since` is guarded
# too: an ISO time starts with a digit and stays, a value that could not be parsed is passed on as it is.
_CSV_TEXT_COLUMNS = frozenset(
    {"entity_id", "name", "domain", "integration", "device", "area", "reason", "since"}
)
_CSV_FORMULA_START = ("=", "+", "-", "@", "\t", "\r")
# How much of its ID a device without a name shows ("unnamed device 1a2b3c").
UNNAMED_DEVICE_ID_CHARS = 6
# A failed lookup of HAGHS's own version is logged as a warning once per process.
_VERSION_WARNED = False


def _load_history_module() -> ModuleType | None:
    """The optional history module (P3), once at import time. Its own absence means "no history" without a word;
    a history module that is there but fails to import is logged as an error with its traceback, and the export
    loads without it (one broken package never takes another along)."""
    name = f"{__package__}.{_HISTORY_MODULE}"
    try:
        return importlib.import_module(name)
    except Exception as err:
        if not (isinstance(err, ModuleNotFoundError) and err.name == name):
            _LOGGER.exception(
                "HAGHS panel: %s failed to import; the AI report goes without history", name
            )
        return None


HISTORY_MODULE: ModuleType | None = _load_history_module()


class Names:
    """Originals or stable pseudonyms; the same original always gets the same pseudonym within one export."""

    def __init__(self, anonymize: bool, salt: str = "") -> None:
        self.anonymize = anonymize
        self._salt = salt
        self._numbers: dict[str, dict[str, int]] = {}

    def _number(self, kind: str, original: str) -> int:
        numbers = self._numbers.setdefault(kind, {})
        return numbers.setdefault(original, len(numbers) + 1)

    def entity_id(self, entity_id: str) -> str:
        if not self.anonymize:
            return entity_id
        domain = entity_id.split(".", 1)[0]
        return f"{domain}.entity_{self._number('entity', entity_id):03d}"

    def entity_name(self, entity_id: str, name: str | None) -> str | None:
        """The name of one entity; anonymized it carries the number of the entity's pseudonym."""
        if not self.anonymize:
            return name
        return f"Entity {self._number('entity', entity_id):03d}"

    def _other(self, kind: str, original: str | None, name: str | None) -> str | None:
        if not self.anonymize:
            return name
        if original is None:
            return None
        return f"{kind}_{self._number(kind, original):03d}"

    def device(self, device_id: str | None, name: str | None) -> str | None:
        if not self.anonymize and name is None and device_id is not None:
            # A real device without a name: never shown like the zombies without any device.
            return f"unnamed device {device_id[:UNNAMED_DEVICE_ID_CHARS]}"
        return self._other("device", device_id, name)

    def area(self, area_id: str | None, name: str | None) -> str | None:
        return self._other("area", area_id, name)

    def integration(self, entry_id: str | None, title: str | None) -> str | None:
        return self._other("integration", entry_id, title)

    def label(self, label_id: str | None, name: str | None) -> str | None:
        return self._other("label", label_id, name)

    def pattern(self, pattern: str | None) -> str | None:
        return self._other("pattern", pattern, pattern)

    def _hash(self, *parts: Any) -> str:
        """The salted, name-independent order: a hash of the original key with the HAGHS entry ID as salt
        (stable from export to export, and not to be recomputed from known IDs without the salt)."""
        key = "\0".join(str(part) for part in (self._salt, *parts))
        return hashlib.sha256(key.encode()).hexdigest()

    def ordered(self, rows: list[Any], key: Callable[[Any], tuple[Any, ...]]) -> list[Any]:
        """Anonymized, rows in the salted hash order of their key; with names, as they came. The snapshot sorts
        its lists by real names or IDs, and pseudonyms are numbered as the rows come, so listing (and numbering)
        in the snapshot's order would hint at that alphabet."""
        if not self.anonymize:
            return rows
        return sorted(rows, key=lambda row: self._hash(*key(row)))

    def prime(self, items: list[dict[str, Any]]) -> list[dict[str, Any]]:
        """Number the zombies first, so the report and the CSV of one cycle agree, and return them in the order
        to list them (see `ordered`). Pseudonyms of the other sections follow in their own hash order, after the
        zombies'; the same object keeps one pseudonym in every section."""
        ordered = sorted(items, key=lambda item: self._hash(item["entity_id"]))
        for item in ordered:
            self.entity_id(item["entity_id"])
            self.device(item["device_id"], item["device_name"])
            self.area(item["area_id"], item["area_name"])
        return ordered if self.anonymize else items


def _complete(coord: HaghsDataUpdateCoordinator) -> bool:
    """A complete cycle, as the snapshot's ``complete``."""
    data = coord.data or {}
    return coord.score_inputs.complete and bool(data) and not data.get("update_cycle_failed")


def _local_iso(value: str | None) -> str | None:
    """ISO 8601 in the instance's time zone, to the second (unparsable values stay as they are)."""
    if not value:
        return None
    parsed = dt_util.parse_datetime(value)
    if parsed is None:
        return value
    return dt_util.as_local(parsed).isoformat(timespec="seconds")


def _filename(kind: str, extension: str, now: datetime) -> str:
    return f"haghs-{kind}-{dt_util.as_local(now).date().isoformat()}.{extension}"


# --- Data ------------------------------------------------------------------------------------------------------


def _zombie(item: dict[str, Any], names: Names, gain: int | None) -> dict[str, Any]:
    return {
        "entity_id": names.entity_id(item["entity_id"]),
        "name": names.entity_name(item["entity_id"], item["name"]),
        "domain": item["domain"],
        "integration": item["integration"],
        "device": names.device(item["device_id"], item["device_name"]),
        "area": names.area(item["area_id"], item["area_name"]),
        "reason": item["reason"],
        "since": _local_iso(item["since"]),
        "group_gain": gain,
    }


def _device_gains(snapshot_zombies: dict[str, Any]) -> dict[str, int | None]:
    """The gain of each device group, as the Zombies tab shows it. The zombies without a device (the group with
    key None) share no device, so their `group_gain` stays empty: that group's gain is what removing all of them
    together would bring, not a gain of their own device."""
    return {
        group["key"]: group["gain"]
        for group in snapshot_zombies["groups"]["device"]
        if group["key"] is not None
    }


def _groups(snapshot_zombies: dict[str, Any], names: Names) -> dict[str, list[dict[str, Any]]]:
    def rename(kind: str, group: dict[str, Any]) -> str | None:
        if kind == "device":
            return names.device(group["key"], group["name"])
        if kind == "area":
            return names.area(group["key"], group["name"])
        return group["key"]  # the integration domain

    result = {
        kind: [
            {
                "name": rename(kind, group),
                "count": group["count"],
                "gain": group["gain"],
                "blocked_by": group["blocked_by"],
            }
            for group in groups
        ]
        for kind, groups in snapshot_zombies["groups"].items()
    }
    if names.anonymize:
        # Groups of the same size are in the alphabet of their real names; anonymized, in pseudonym order.
        for kind in ("device", "area"):
            result[kind].sort(key=lambda g: (-g["count"], g["name"] is None, g["name"] or ""))
    return result


def _target(hass: HomeAssistant, row: dict[str, Any], names: Names) -> str | None:
    """The device or area that carries the label of a row (None for the other rows)."""
    target = row["target_id"]
    if target is None:
        return None
    if row["via"] in ("device", "parent_device"):
        device = dr.async_get(hass).async_get(target)
        name = (device.name_by_user or device.name) if device is not None else None
        return names.device(target, name)
    if row["via"] == "area":
        area = ar.async_get(hass).async_get_area(target)
        return names.area(target, area.name if area is not None else None)
    return None


def _exclusion(hass: HomeAssistant, row: dict[str, Any], names: Names) -> dict[str, Any]:
    kind = row["kind"]
    pause = row["undo"].get(
        "pause"
    )  # a paused device or integration entry is named like any other one
    if kind in _DEVICE_ROWS or pause == "device":
        name = names.device(row["target_id"], row["name"])
    elif kind in _INTEGRATION_ROWS or pause == "entry":
        name = names.integration(row["target_id"], row["name"])
    elif row["entity_ids"]:
        name = names.entity_name(row["entity_ids"][0], row["name"])
    else:  # a paused entity that something else excludes too: its row lists no entity
        target = str(row["undo"].get("target"))
        entity = er.async_get(hass).entities.get_entry(target)
        name = names.entity_name(entity.entity_id if entity else target, row["name"])
    return {
        "kind": kind,
        "via": row["via"],
        "name": name,
        "entity_ids": [
            names.entity_id(entity_id)
            for entity_id in names.ordered(row["entity_ids"], lambda entity_id: (entity_id,))
        ],
        "label": names.label(row["label_id"], row["label_name"]),
        "pattern": names.pattern(row["pattern"]),
        "helper": names.entity_id(row["helper"]) if row["helper"] else None,
        "target": _target(hass, row, names),
        "would_count": row["would_count"],
        "set_by": row["set_by"],
    }


def _exclusion_key(row: dict[str, Any]) -> tuple[Any, ...]:
    """What one exclusion row stands for (IDs only, never a name): the key of its salted hash order."""
    return (
        row["kind"],
        row["via"],
        row["target_id"],
        row["label_id"],
        row["pattern"],
        row["helper"],
        *sorted(row["entity_ids"]),
    )


# The rows the snapshot lists first (one row per disabled device or integration entry, the ignored integration
# entries, the Core lag ignored or skipped), so its cap only ever cuts single-entity rows (panel/snapshot.py).
_SPECIAL_EXCLUSION_KINDS = frozenset(
    {
        "disabled_device",
        "disabled_config_entry",
        "ignored_integration_entry",
        "core_lag_ignored",
        "core_lag_skipped",
        "paused",
        "ignored_restart",
    }
)


def _ordered_exclusions(rows: list[dict[str, Any]], names: Names) -> list[dict[str, Any]]:
    """The exclusion rows in the report's order: the special rows first, as in the snapshot, each part in its own
    order (see `Names.ordered`), so the report's cap too only cuts single-entity rows."""
    special = [row for row in rows if row["kind"] in _SPECIAL_EXCLUSION_KINDS]
    single = [row for row in rows if row["kind"] not in _SPECIAL_EXCLUSION_KINDS]
    return names.ordered(special, _exclusion_key) + names.ordered(single, _exclusion_key)


def _update(row: dict[str, Any], names: Names) -> dict[str, Any]:
    return {
        "entity_id": names.entity_id(row["entity_id"]),
        "title": names.entity_name(row["entity_id"], row["title"]),
        "installed": row["installed"],
        "latest": row["latest"],
        "counted": row["counted"],
        "core": row["core"],
    }


def report_data(
    hass: HomeAssistant,
    snapshot: dict[str, Any],
    data: dict[str, Any],
    names: Names,
    *,
    versions: dict[str, str | None],
    generated_at: str,
    history: dict[str, Any] | None,
) -> dict[str, Any]:
    """The JSON block of the report: the same numbers the markdown shows, with the lists as data."""
    snapshot_zombies = snapshot["zombies"]
    items = names.prime(snapshot_zombies["items"])
    gains = _device_gains(snapshot_zombies)
    exclusions = _ordered_exclusions(snapshot["exclusions"]["items"], names)
    updates = names.ordered(snapshot["updates"], lambda row: (row["entity_id"],))
    result: dict[str, Any] = {
        "format": REPORT_FORMAT,
        "generated_at": generated_at,
        "anonymized": names.anonymize,
        "versions": versions,
        "computed_at": _local_iso(snapshot["computed_at"]),
        "scores": snapshot["scores"],
        "formula": snapshot["formula"],
        "score_deductions": list(data.get("score_deductions") or []),
        "informational": {name: int(data.get(key) or 0) for name, key in _INFORMATIONAL},
        "gains": {
            "rows": [
                {key: value for key, value in row.items() if key != "fix"}
                for row in snapshot["gains"]["rows"]
            ],
            "together": snapshot["gains"]["together"],
            "held": snapshot["gains"]["held"],
        },
        "zombies": {
            "total": snapshot_zombies["total"],
            "denominator": snapshot_zombies["denominator"],
            "truncated": len(items) > REPORT_LIST_CAP,
            "items": [
                _zombie(item, names, gains.get(item["device_id"]))
                for item in items[:REPORT_LIST_CAP]
            ],
            "groups": _groups(snapshot_zombies, names),
        },
        "exclusions": {
            "counts": snapshot["exclusions"]["counts"],
            "truncated": snapshot["exclusions"]["truncated"] or len(exclusions) > REPORT_LIST_CAP,
            "items": [_exclusion(hass, row, names) for row in exclusions[:REPORT_LIST_CAP]],
        },
        "coverage": snapshot["coverage"],
        "updates": [_update(row, names) for row in updates],
        "backup": {"status": snapshot["backup"]["status"]},
    }
    if history is not None:
        result["history"] = {"days": HISTORY_DAYS, **_history_fields(history)}
    return result


def _pick(item: Any, fields: tuple[str, ...]) -> dict[str, Any]:
    """The listed fields of one history entry that are plain values (text, number, bool or None)."""
    if not isinstance(item, dict):
        return {}
    return {
        key: item[key]
        for key in fields
        if key in item and (item[key] is None or isinstance(item[key], (str, int, float)))
    }


def _history_shape_error(history: Any) -> str | None:
    """Why a provider's answer is not `haghs-history/1` at the top (a dict whose lists are lists), or None."""
    if not isinstance(history, dict):
        return f"a {type(history).__name__}, not a dict"
    for key in ("points", "moves"):
        value = history.get(key)
        if value is not None and not isinstance(value, list):
            return f"{key} is a {type(value).__name__}, not a list"
    return None


def _history_fields(history: dict[str, Any]) -> dict[str, list[dict[str, Any]]]:
    """Only the `haghs-history/1` fields of SPEC D.2, whatever else the provider returns."""
    moves = []
    for move in history.get("moves") or []:
        kept = _pick(move, _HISTORY_MOVE_FIELDS)
        reasons = move.get("reasons") if isinstance(move, dict) else None
        if isinstance(reasons, list):
            kept["reasons"] = [_pick(reason, _HISTORY_REASON_FIELDS) for reason in reasons]
        moves.append(kept)
    return {
        "points": [_pick(point, _HISTORY_POINT_FIELDS) for point in history.get("points") or []],
        "moves": moves,
    }


# --- Markdown --------------------------------------------------------------------------------------------------

# An underscore that could open or close emphasis: not between two letters or digits (``device_001`` stays).
_EMPHASIS_UNDERSCORE = re.compile(r"(?<![^\W_])_|_(?![^\W_])")
# The dot of "www." that would start a GFM www autolink.
_WWW_AUTOLINK = re.compile(r"(www)\.", re.IGNORECASE)


def _text(value: Any) -> str:
    """One line of markdown for fixed tokens (sources, reasons, numbers): no line breaks, no table breakers."""
    if value is None:
        return "-"
    text = " ".join(str(value).split())
    return text.replace("\\", "\\\\").replace("|", "\\|").replace("`", "\\`")


def _name(value: Any) -> str:
    """One line of markdown for a name from Home Assistant: links, images, HTML, comments, emphasis,
    strikethrough and the GFM autolinks (``www.``, ``scheme://``, e-mail) are shown as text."""
    if value is None:
        return "-"
    text = _text(value)
    for char in "*[]<>~@":
        text = text.replace(char, f"\\{char}")
    text = _WWW_AUTOLINK.sub(r"\1\\.", text).replace("://", "\\://")
    return _EMPHASIS_UNDERSCORE.sub(r"\\_", text)


def _code(value: Any) -> str:
    """An inline code span (entity IDs): no escapes inside, fenced with more backticks than the text holds."""
    text = " ".join(str(value).split())
    fence = "`" * (max((len(run) for run in re.findall(r"`+", text)), default=0) + 1)
    pad = " " if text.startswith("`") or text.endswith("`") else ""
    return f"{fence}{pad}{text}{pad}{fence}"


def _signed(value: float | None) -> str:
    if value is None:
        return "-"
    return f"+{value}" if value > 0 else str(value)


def _table(header: tuple[str, ...], rows: list[tuple[Any, ...]]) -> list[str]:
    lines = ["| " + " | ".join(header) + " |", "|" + "---|" * len(header)]
    lines += ["| " + " | ".join(_text(cell) for cell in row) + " |" for row in rows]
    return lines


def _section_summary(report: dict[str, Any]) -> list[str]:
    scores = report["scores"]
    zombie_data = report["zombies"]
    versions = report["versions"]
    return [
        f"- global score: {scores['global']}/100",
        f"- hardware: {_text(scores['hardware'])}/100",
        f"- application: {scores['application']}/100",
        f"- formula: {_text(report['formula'])}",
        f"- computed at: {_text(report['computed_at'])}",
        f"- zombies: {zombie_data['total']} of {zombie_data['denominator']} entities",
        f"- pending updates: {len(report['updates'])}",
        f"- backup: {_text(report['backup']['status'])}",
        f"- versions: HAGHS {_text(versions['haghs'])}, Home Assistant {_text(versions['home_assistant'])}",
        f"- names anonymized: {'yes' if report['anonymized'] else 'no'}",
    ]


def _section_moves(report: dict[str, Any]) -> list[str]:
    deductions = report["score_deductions"]
    lines = (
        _table(
            ("source", "pillar", "points", "count"),
            [(d["source"], d["pillar"], _signed(d["points"]), d["count"]) for d in deductions],
        )
        if deductions
        else ["- none"]
    )
    informational = ", ".join(f"{name} {count}" for name, count in report["informational"].items())
    return [*lines, "", f"- informational, no points: {informational}"]


def _section_gains(report: dict[str, Any]) -> list[str]:
    gains = report["gains"]
    if not gains["rows"]:
        lines = ["- none"]
    else:
        lines = _table(
            ("source", "pillar", "points", "gain", "score after", "blocked by"),
            [
                (
                    row["source"],
                    row["pillar"],
                    _signed(row["points"]),
                    _signed(row["gain"]),
                    row["score_after"],
                    row["blocked_by"],
                )
                for row in gains["rows"]
            ],
        )
    together = gains["together"]
    if together is not None:
        lines += [
            "",
            f"- all together: {_signed(together['gain'])} to {together['score_after']}"
            + (f" (blocked by {_text(together['blocked_by'])})" if together["blocked_by"] else ""),
        ]
    for held in gains["held"]:
        lines.append(f"- held: {_text(held['source'])} {_signed(held['points'])}")
    return lines


def _section_zombies(report: dict[str, Any]) -> list[str]:
    data = report["zombies"]
    lines = [f"- total: {data['total']} of {data['denominator']} entities"]
    for group in data["groups"]["device"]:
        name = f"device {_name(group['name'])}" if group["name"] is not None else "no device"
        blocked = f" (blocked by {_text(group['blocked_by'])})" if group["blocked_by"] else ""
        lines.append(f"- {name}: {group['count']}, gain {_signed(group['gain'])}{blocked}")
    for item in data["items"]:
        where = (
            f"integration {_text(item['integration'])}, device {_name(item['device'])},"
            f" area {_name(item['area'])}"
        )
        lines.append(
            f"- {_code(item['entity_id'])} {_name(item['name'])} ({where}):"
            f" {_text(item['reason'])} since {_text(item['since'])}"
        )
    if data["truncated"]:
        lines.append(f"- more: {data['total'] - len(data['items'])} (zombie CSV)")
    return lines


def _section_excluded(report: dict[str, Any]) -> list[str]:
    data = report["exclusions"]
    if not data["counts"]:
        return ["- none"]
    counts = ", ".join(f"{kind} {count}" for kind, count in sorted(data["counts"].items()))
    lines = [f"- counts: {counts}"]
    for row in data["items"]:
        details = [f"set by {_text(row['set_by'])}"]
        if row["via"] is not None:
            details.append(f"via {_text(row['via'])}")
        for key in ("label", "pattern", "target"):
            if row[key] is not None:
                details.append(f"{key} {_name(row[key])}")
        if row["helper"] is not None:
            details.append(f"helper {_code(row['helper'])}")
        entities = ", ".join(_code(entity_id) for entity_id in row["entity_ids"])
        lines.append(
            f"- {_text(row['kind'])}: {_name(row['name'])}"
            + (f" ({entities})" if entities else "")
            + f"; {', '.join(details)}"
        )
    if data["truncated"]:
        lines.append(f"- more: {sum(data['counts'].values()) - len(data['items'])}")
    return lines


def _section_coverage(report: dict[str, Any]) -> list[str]:
    return _table(
        ("check", "status", "detail"),
        [(tile["check"], tile["status"], tile["detail"]) for tile in report["coverage"]],
    )


def _section_history(report: dict[str, Any]) -> list[str]:
    moves = report["history"]["moves"]
    if not moves:
        return ["- no moves"]
    lines = []
    for move in moves:
        sources = ", ".join(_text(reason.get("source")) for reason in move.get("reasons") or [])
        lines.append(
            f"- {_text(move.get('t'))}: {_text(move.get('from'))} to {_text(move.get('to'))}"
            f" ({_text(move.get('kind'))}{': ' + sources if sources else ''})"
        )
    return lines


def _json_block(report: dict[str, Any]) -> str:
    """Indented JSON; a backtick (only possible inside a string) is escaped so no name can close the fence."""
    return json.dumps(report, indent=1, ensure_ascii=False).replace("`", "\\u0060")


def render_markdown(report: dict[str, Any], notes: list[str]) -> str:
    """The report: the fixed headings in order, each with its section (history only with data)."""
    sections: dict[str, list[str]] = {
        "## Summary": _section_summary(report),
        "## What moves the score": _section_moves(report),
        "## What helps most": _section_gains(report),
        "## Zombies": _section_zombies(report),
        "## Excluded": _section_excluded(report),
        "## Coverage": _section_coverage(report),
        "## Notes for AI": [f"- {_text(note)}" for note in notes],
        "## Data": ["```json", _json_block(report), "```"],
    }
    if "history" in report:
        sections[HISTORY_HEADING] = _section_history(report)
    lines = [HEADINGS[0]]
    for heading in HEADINGS[1:]:
        if heading in sections:
            lines += ["", heading, "", *sections[heading]]
    return "\n".join(lines) + "\n"


def build_report(
    hass: HomeAssistant,
    entry: ConfigEntry,
    coord: HaghsDataUpdateCoordinator,
    log: ActionLog | None,
    *,
    anonymize: bool,
    notes: dict[str, str],
    versions: dict[str, str | None],
    history: dict[str, Any] | None = None,
) -> dict[str, str]:
    """`{markdown, filename}` of the last complete cycle; ``incomplete`` before the first one."""
    if not _complete(coord):
        raise ActionError("incomplete", "No complete HAGHS cycle yet")
    now = dt_util.now()
    names = Names(anonymize, salt=entry.entry_id)
    snapshot = build_snapshot(hass, entry, coord, log)
    report = report_data(
        hass,
        snapshot,
        coord.data or {},
        names,
        versions=versions,
        generated_at=now.isoformat(timespec="seconds"),
        history=history,
    )
    keys = NOTE_KEYS + ((NOTE_KEY_PSEUDONYMS,) if anonymize else ())
    markdown = render_markdown(report, [notes.get(key, key) for key in keys])
    return {"markdown": markdown, "filename": _filename("report", "md", now)}


def csv_cells(row: dict[str, Any]) -> list[Any]:
    """One CSV row in header order: empty for None, text cells that a spreadsheet would run as a formula
    behind an apostrophe."""
    cells: list[Any] = []
    for key in CSV_HEADER:
        value = row[key]
        if value is None:
            value = ""
        elif key in _CSV_TEXT_COLUMNS and str(value).startswith(_CSV_FORMULA_START):
            value = f"'{value}"
        cells.append(value)
    return cells


def build_zombies_csv(
    hass: HomeAssistant, coord: HaghsDataUpdateCoordinator, *, anonymize: bool
) -> dict[str, str]:
    """`{csv, filename}`: every zombie of the last complete cycle, RFC 4180 (CRLF, quoted where needed)."""
    if not _complete(coord):
        raise ActionError("incomplete", "No complete HAGHS cycle yet")
    snapshot_zombies = zombies(hass, coord)
    # The coordinator's own HAGHS entry ID: the same salt as the report's, so both number alike.
    names = Names(anonymize, salt=coord._entry_id)
    items = names.prime(snapshot_zombies["items"])
    gains = _device_gains(snapshot_zombies)
    buffer = io.StringIO(newline="")
    writer = csv.writer(buffer, lineterminator="\r\n")
    writer.writerow(CSV_HEADER)
    for item in items:
        writer.writerow(csv_cells(_zombie(item, names, gains.get(item["device_id"]))))
    return {"csv": buffer.getvalue(), "filename": _filename("zombies", "csv", dt_util.now())}


# --- Inputs that need the event loop ------------------------------------------------------------------------


async def async_notes(hass: HomeAssistant) -> dict[str, str]:
    """The "Notes for AI" texts in the instance language (HA fills missing keys with English)."""
    try:
        raw = await async_get_translations(
            hass, hass.config.language, "common", integrations=[DOMAIN]
        )
    except Exception:
        _LOGGER.warning("HAGHS: Failed to load the export texts", exc_info=True)
        return {}
    prefix = f"component.{DOMAIN}.common."
    return {key.removeprefix(prefix): value for key, value in raw.items() if key.startswith(prefix)}


async def async_versions(hass: HomeAssistant) -> dict[str, str | None]:
    """HAGHS's and Home Assistant's versions; HAGHS's is None if its own integration cannot be looked up (the
    report shows "-", and the first failure of a process is logged as a warning with its traceback)."""
    global _VERSION_WARNED
    try:
        integration = await async_get_integration(hass, DOMAIN)
        haghs = str(integration.version) if integration.version is not None else None
    except Exception:  # the report stays useful without the version
        if not _VERSION_WARNED:
            _VERSION_WARNED = True
            _LOGGER.warning(
                "HAGHS export: the HAGHS version could not be read, the AI report shows none",
                exc_info=True,
            )
        haghs = None
    return {"haghs": haghs, "home_assistant": HA_VERSION}


async def async_history(hass: HomeAssistant, entry_id: str) -> dict[str, Any] | None:
    """The one switch for "## History (30 days)": data only while a history module provides it (P3)."""
    if HISTORY_MODULE is None:
        return None
    provider: Callable[..., Awaitable[dict[str, Any] | None]] | None = getattr(
        HISTORY_MODULE, HISTORY_PROVIDER, None
    )
    if provider is None:
        return None
    return await provider(hass, entry_id, HISTORY_DAYS)


# --- WebSocket commands ------------------------------------------------------------------------------------------


@websocket_api.websocket_command(
    {
        vol.Required("type"): "haghs/export/report",
        vol.Required("entry_id"): str,
        vol.Optional("anonymize", default=True): bool,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_report(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """The AI report (`haghs-report/1`) as markdown with its file name."""
    # What does not depend on the entry first; then the entry, its coordinator and its action log.
    notes = await async_notes(hass)
    versions = await async_versions(hass)
    context = await async_entry_context(hass, connection, msg)
    if context is None:
        return
    # Built from the coordinator found loaded above (its last result), even if the entry starts to unload while
    # the history is read. A history that fails or has the wrong shape never sinks the report: it goes without.
    try:
        history = await async_history(hass, context.entry.entry_id)
    except Exception:
        _LOGGER.warning(
            "HAGHS export: the history could not be read, the AI report goes without it",
            exc_info=True,
        )
        history = None
    if history is not None and (problem := _history_shape_error(history)) is not None:
        _LOGGER.warning(
            "HAGHS export: the history has the wrong shape (%s), the AI report goes without it",
            problem,
        )
        history = None
    try:
        result = build_report(
            hass,
            context.entry,
            context.coordinator,
            context.log,
            anonymize=msg["anonymize"],
            notes=notes,
            versions=versions,
            history=history,
        )
    except ActionError as err:
        connection.send_error(msg["id"], err.code, str(err))
        return
    connection.send_result(msg["id"], result)


@websocket_api.websocket_command(
    {
        vol.Required("type"): "haghs/export/zombies_csv",
        vol.Required("entry_id"): str,
        vol.Optional("anonymize", default=True): bool,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_zombies_csv(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Every zombie as CSV with its file name."""
    context = await async_entry_context(hass, connection, msg)
    if context is None:
        return
    try:
        result = build_zombies_csv(hass, context.coordinator, anonymize=msg["anonymize"])
    except ActionError as err:
        connection.send_error(msg["id"], err.code, str(err))
        return
    connection.send_result(msg["id"], result)


COMMANDS: tuple[Callable[..., Any], ...] = (ws_report, ws_zombies_csv)

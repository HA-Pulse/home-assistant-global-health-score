"""The report as markdown: the numbers of its JSON block for people."""

from __future__ import annotations

import json
import re
from typing import Any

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


def _update_line(update: dict[str, Any]) -> str:
    versions = ", ".join(
        f"{_text(row['name'])} {_text(row['before'])} to {_text(row['now'])}"
        for row in update["versions"]
    )
    missing = f", causes since then: {update['missing_since']}"
    return f"- last update: {versions}, {_text(update['at'])}, {update['status']}{missing}"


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
        *([_update_line(report["after_update"])] if "after_update" in report else []),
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

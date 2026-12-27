"""A check that lives only in the tests: one folder, one line in the list of checks, its words.

It is a small version of what a real new check looks like, so what `docs/architecture.md` promises about adding one is
tested (tests/test_probe_check.py). Copy it to start a new check.
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, ClassVar

from homeassistant.const import PERCENTAGE

from custom_components.haghs.checks.base import (
    Advice,
    Attribute,
    Check,
    Context,
    Report,
    Source,
    Tile,
)
from custom_components.haghs.options import OPTIONS_FLOW, OptionSpec, Settings, number
from custom_components.haghs.scoring import Term

THRESHOLD = OptionSpec(
    "probe_threshold",
    "measurement",
    number(1, 100, PERCENTAGE),
    order=900,
    default=20,
    flows=OPTIONS_FLOW,
)
# What the panel says: the category "common" of strings.json and of every translation.
PANEL_TEXTS: dict[str, str] = json.loads(
    Path(__file__).with_name("texts.json").read_text(encoding="utf-8")
)


@dataclass(frozen=True)
class Probe:
    """The low batteries, sorted: entity ID and percent."""

    low: Mapping[str, float] = field(default_factory=dict)


class ProbeCheck(Check[Probe]):
    name = "probe"
    sources = (Source("probe", fix="/config/entities", named=True),)
    options = (THRESHOLD,)
    attributes = (Attribute("probe_count"), Attribute("probe_entities", recorded=False))
    flags = ("rec_probe",)
    tiles = ("probe",)
    texts: ClassVar = {
        "rec_probe": "Batteries: {count} are below {percent} %.",
        "rec_probe_one": "Batteries: {count} is below {percent} %.",
    }

    def look(self, context: Context, measured: Any) -> Probe:
        system, threshold = context.system, THRESHOLD.of(context.settings)
        low = {}
        for state in system.states:
            if state.attributes.get("device_class") != "battery" or context.ignored(
                state.entity_id, system.entity(state.entity_id)
            ):
                continue
            try:
                percent = float(state.state)
            except ValueError:
                continue
            if percent < threshold:
                low[state.entity_id] = percent
        return Probe(dict(sorted(low.items())))

    def nothing(self, measured: Any) -> Probe:
        return Probe()

    def report(self, found: Probe, settings: Settings) -> Report:
        count = len(found.low)
        return Report(
            attributes={"probe_count": count, "probe_entities": list(found.low)[:100]},
            flags={"rec_probe": count > 0},
            advice=(Advice(185, "rec_probe", count, {"percent": THRESHOLD.of(settings)}),)
            if count
            else (),
            terms=(Term("probe", count, each=4, cap=12, holds_99=True),),
            counted={"probe": dict.fromkeys(found.low)},
            tiles={"probe": Tile("measured")},
        )

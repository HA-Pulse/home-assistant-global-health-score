"""A new check needs one folder, one line and its words, and nothing else: `tests/checks/probe` appears in the score,
the sensor, the recommendations, the options, Today, Why, the history and the export."""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path
from typing import Any

import pytest
from homeassistant.core import HomeAssistant

from custom_components.haghs import checks, options_schema
from custom_components.haghs.cycle import published
from custom_components.haghs.panel import causes
from script import gen_docs
from tests.checks.probe import PANEL_TEXTS, ProbeCheck
from tests.test_panel_actions_api import (  # noqa: F401 (the fixtures)
    _call,
    _setup,
    _snapshot,
    client,
    measured,
)

ROOT = Path(__file__).resolve().parents[1]
FRONTEND = ROOT / "custom_components" / "haghs" / "panel" / "frontend"
BATTERY = {"device_class": "battery"}


@pytest.fixture
def probe(monkeypatch: pytest.MonkeyPatch) -> None:
    """The one line."""
    monkeypatch.setattr(checks, "CHECKS", [*checks.CHECKS, ProbeCheck])


async def _cycle(hass: HomeAssistant, entry: Any) -> dict[str, Any]:
    await entry.runtime_data.async_refresh()
    await hass.async_block_till_done()
    return dict(entry.runtime_data.data)


@pytest.mark.usefixtures("probe", "measured")
async def test_the_probe_appears_everywhere(
    hass: HomeAssistant,
    client: Any,  # noqa: F811
    tmp_path: Path,
) -> None:
    entry = await _setup(hass, zombies=())
    before = await _cycle(hass, entry)
    assert (before["probe_count"], before["rec_probe"]) == (0, False)
    hass.states.async_set("sensor.door_battery", "9", {**BATTERY, "friendly_name": "Door"})
    hass.states.async_set("sensor.hall_battery", "12", {**BATTERY, "friendly_name": "Hall"})
    hass.states.async_set("sensor.full_battery", "90", BATTERY)

    data = await _cycle(hass, entry)
    # The score and the sensor.
    assert {"source": "probe", "pillar": "application", "points": -8, "count": 2} in data[
        "score_deductions"
    ]
    assert data["application_score"] == before["application_score"] - 8
    assert data["probe_entities"] == ["sensor.door_battery", "sensor.hall_battery"]
    assert {attribute.name for attribute in published()} == data.keys() - {"global_score"}
    state = hass.states.get("sensor.system_ha_global_health_score")
    assert state is not None
    assert (state.attributes["probe_count"], state.state) == (2, str(data["global_score"]))
    # The recommendations.
    assert data["rec_probe"] is True
    assert "Batteries: 2 are below 20 %." in data["recommendations"]
    assert "rec_probe" in data["recommendation_keys"]
    # The options.
    assert options_schema.option("probe_threshold").default == 20

    snapshot = await _snapshot(client, entry)
    # Today: the causes with their price. Why: what was measured, what fixing it brings.
    (cause,) = [item for item in snapshot["causes"]["items"] if item["kind"] == "probe"]
    assert (cause["count"], cause["cost"] > 0) == (2, True)
    assert "probe" in causes.kinds()
    assert {"check": "probe", "status": "measured"}.items() <= next(
        tile for tile in snapshot["coverage"] if tile["check"] == "probe"
    ).items()
    (gain,) = [row for row in snapshot["gains"]["rows"] if row["source"] == "probe"]
    assert (gain["points"], gain["fix"]) == (-8, "/config/entities")

    # The history names them.
    moves = (await _call(client, "haghs/history/list", entry, days=7))["result"]["moves"]
    (reason,) = moves[-1]["reasons"]
    assert (reason["source"], reason["added"]) == ("probe", ["Door", "Hall"])
    # The export.
    report = (await _call(client, "haghs/export/report", entry, anonymize=False))["result"]
    assert "| probe | application | -8 | 2 |" in report["markdown"]

    _javascript(tmp_path, attributes=data, snapshot=snapshot, moves=moves)


def _javascript(folder: Path, **facts: Any) -> None:
    """What the pages say, with the panel's list of sources generated as for a real check."""
    node = shutil.which("node")
    if node is None:
        pytest.skip("node is not installed")
    # What ships, except for the generated file.
    shutil.copytree(FRONTEND, folder / "frontend")
    (folder / "package.json").write_text('{"type": "module"}', encoding="utf-8")
    (folder / "frontend" / "sources.js").write_text(
        gen_docs.render_panel_sources(), encoding="utf-8"
    )
    result = subprocess.run(
        [node, "--input-type=module", "-e", _JS],
        input=json.dumps(
            {
                **facts,
                "frontend": (folder / "frontend").as_uri(),
                "words": PANEL_TEXTS,
            },
            default=str,
        ),
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )
    assert result.returncode == 0, result.stderr[-3000:]
    said = json.loads(result.stdout)
    assert said == {
        "title": "2 batteries are running low",
        "why": ["A device without power stops reporting."],
        "answers": 2,
        "row": {
            "id": "probe",
            "label": "Batteries",
            "detail": None,
            "points": -8,
            "status": "measured",
            "page": None,
        },
        "history": "2 batteries low: Door, Hall",
    }


_JS = """
import { readFileSync } from "node:fs";
const given = JSON.parse(readFileSync(0, "utf8"));
const load = (name) => import(`${given.frontend}/${name}`);
const { EN } = await load("texts.js");
const texts = { ...EN, ...given.words };
const { format, buildModel } = await load("view-model.js");
const { causeTitle, causeWhy } = await load("causes-model.js");
const { causeAnswers } = await load("cause-answers.js");
const { coverageModel } = await load("displays.js");
const { partRows, checksOf } = await load("pages/details.js");
const { moveTitle } = await load("history-model.js");
const t = (key, values) => format(texts, key, values);
const cause = given.snapshot.causes.items.find((item) => item.kind === "probe");
const model = buildModel({ state: "90", attributes: given.attributes }, texts);
const part = model.tiles.find((tile) => tile.pillar === "application");
const rows = partRows(checksOf("application", coverageModel(given.snapshot, texts).tiles), part, texts, t);
const links = { page: (id) => `/haghs/${id}`, settings: (id) => `/haghs/settings/${id}` };
console.log(JSON.stringify({
  title: causeTitle(cause, texts),
  why: causeWhy(cause, texts),
  answers: causeAnswers(cause, given.snapshot, texts, links).length,
  row: rows.find((row) => row.id === "probe"),
  history: moveTitle(given.moves.at(-1), texts).title,
}));
"""

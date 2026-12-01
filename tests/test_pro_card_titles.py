"""Pro card (since v2.5): section titles are plain text, without a leading emoji.

The emojis on the smaller lines inside the sections (summaries, hints, status lines) are not part of this check.
"""

from __future__ import annotations

from pathlib import Path

import yaml

PRO = Path(__file__).resolve().parents[1] / "docs" / "cards" / "pro.yaml"
TITLES = [
    "Score Breakdown",
    "Advisor",
    "Repairs & Integrations",
    "Updates & Maintenance",
    "Stale Reporting",
    "Zombie Entities",
]


def _titles() -> list[str]:
    card = yaml.safe_load(PRO.read_text(encoding="utf-8"))
    return [item["title"] for item in card["cards"] if "title" in item]


def test_pro_section_titles_are_plain_text() -> None:
    assert _titles() == TITLES

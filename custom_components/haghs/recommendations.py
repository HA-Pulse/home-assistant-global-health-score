"""The recommendations: from what the checks advise to lines in the language of Home Assistant.

Each check brings its English texts (`Check.texts`); `strings.json` and the translations hold the same keys in the
category "common". Home Assistant's translations are plain `str.format()` templates that cannot choose a plural form, so
a text with a count has two keys: `<key>` and, for exactly 1, `<key>_one`.
"""

from __future__ import annotations

import logging
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.helpers.translation import async_get_translations

from . import checks
from .checks.base import Advice
from .const import DOMAIN

_LOGGER = logging.getLogger(__name__)

# What the cycle itself says, whatever the checks are.
GENERAL_TEXTS: dict[str, str] = {
    "pillar_hardware": "Hardware",
    "pillar_application": "Application",
    "rec_pillar_fallback": "Calculation: {pillars} failed or timed out; neutral fallback values are not measurements.",
    "rec_update_failed": "Calculation: The update cycle failed; previous results or neutral initial values are shown.",
    "rec_all_clear": "System optimized",
}
GENERAL_FLAGS = ("rec_pillar_fallback", "rec_update_failed")


def templates() -> dict[str, str]:
    """Every English text."""
    return {**GENERAL_TEXTS, **checks.texts()}


def flag_keys() -> list[str]:
    """Every `rec_*` attribute: dashboards read these instead of the rendered text."""
    return [*checks.flags(), *GENERAL_FLAGS]


@dataclass(frozen=True)
class Texts:
    """The texts in one language; what is not translated stays English."""

    translated: Mapping[str, str] = field(default_factory=dict)

    @classmethod
    async def async_load(cls, hass: HomeAssistant) -> Texts:
        try:
            raw = await async_get_translations(
                hass, hass.config.language, "common", integrations=[DOMAIN]
            )
        except Exception:
            _LOGGER.warning("HAGHS: Failed to load translations", exc_info=True)
            return cls()
        prefix = f"component.{DOMAIN}.common."
        return cls(
            {
                key.removeprefix(prefix): value
                for key, value in raw.items()
                if key.startswith(prefix)
            }
        )

    def text(self, key: str) -> str:
        return self.translated[key] if key in self.translated else templates()[key]

    def line(self, advice: Advice) -> tuple[str, str]:
        """(key, text) of one recommendation."""
        key = f"{advice.key}_one" if advice.count == 1 else advice.key
        fill = dict(advice.fill)
        if advice.count is not None:
            fill["count"] = advice.count
        if advice.reasons:
            fill["reasons"] = "; ".join(map(self.text, advice.reasons))
        return advice.key, self.text(key).format(**fill)

    def lines(self, advice: Iterable[Advice], pillars: list[str]) -> list[tuple[str, str]]:
        """The recommendations of all checks by their rank, then the pillars that could not be calculated."""
        lines = [self.line(item) for item in sorted(advice, key=lambda item: item.rank)]
        return lines + self.fallback_line(pillars)

    def fallback_line(self, pillars: list[str]) -> list[tuple[str, str]]:
        if not pillars:
            return []
        names = ", ".join(self.text(f"pillar_{pillar}") for pillar in pillars)
        return [("rec_pillar_fallback", self.text("rec_pillar_fallback").format(pillars=names))]


def recommendation_attributes(lines: list[tuple[str, str]]) -> dict[str, Any]:
    """The `recommendations` text, one line each, and the `recommendation_keys` in the same order."""
    return {
        "recommendations": "\n".join(text for _key, text in lines),
        "recommendation_keys": [key for key, _text in lines],
    }

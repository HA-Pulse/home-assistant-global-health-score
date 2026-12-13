"""#123 follow-up: the dashboard card shows "CPU/RAM not measured", and only when it is true.

`none`/`partial` come with the recommendation line; the card shows its own status line and hides the
recommendation. `null` means the whole hardware pillar has no measurement (first failed update, hardware
fallback); the card then shows its calculation status line instead, and no CPU/RAM line.
"""

from __future__ import annotations

from homeassistant.core import HomeAssistant

from custom_components.haghs.const import REC_CPU_RAM_UNMEASURED, REC_TEMPLATES
from tests.factories import patch_psi
from tests.test_cards_v14_rendering import _attributes, _render, cards  # noqa: F401 - fixture

LINE = REC_CPU_RAM_UNMEASURED.split(";")[0]  # "Hardware: CPU and/or RAM are not measured (…)"
STATUS = "CPU/RAM not measured (no PSI, no sensor selected)"  # the Lite status line for `none`


async def test_lite_card_shows_the_unmeasured_status_line(hass: HomeAssistant, cards) -> None:  # noqa: F811
    with patch_psi():  # no PSI, and the test instance selects no sensors
        attrs, _ = await _attributes(hass)
    assert (attrs["cpu_ram_source"], attrs["rec_cpu_ram_unmeasured"]) == ("none", True)
    lite = _render(hass, cards["Lite"], attrs)
    assert (LINE in lite, lite.count(STATUS)) == (False, 1)


async def test_measured_source_shows_no_line(hass: HomeAssistant, cards) -> None:  # noqa: F811
    with patch_psi(cpu=1.0, memory=1.0, io=1.0):
        attrs, _ = await _attributes(hass)
    assert (attrs["cpu_ram_source"], attrs["rec_cpu_ram_unmeasured"]) == ("psi", False)
    assert LINE not in _render(hass, cards["Lite"], attrs)


async def test_null_source_shows_the_calculation_line_not_the_cpu_ram_line(
    hass: HomeAssistant,
    cards,  # noqa: F811
) -> None:
    attrs, _ = await _attributes(hass)
    fallback = REC_TEMPLATES["rec_pillar_fallback"].format(pillars="Hardware")
    failed = dict(
        attrs,
        cpu_ram_source=None,
        rec_cpu_ram_unmeasured=False,
        pillar_fallback_count=1,
        pillar_fallbacks=["hardware"],
        rec_pillar_fallback=True,
        recommendations=fallback,
        recommendation_keys=["rec_pillar_fallback"],
    )
    rendered = _render(hass, cards["Lite"], failed)
    assert LINE not in rendered
    assert "Hardware" in rendered
    assert "Calculation incomplete: Hardware" in rendered
    # The recommendation is hidden next to the card's status line.
    assert "failed or timed out" not in rendered

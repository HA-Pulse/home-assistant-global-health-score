"""Option texts match the behaviour (documentation audit before v2.5.0).

- Ignore labels and patterns remove update entities from the pending updates and, since v2.6.0 (#256), the Core lag
  of the Core update entity too: the texts say that Core lag is included and then shown without points, and the
  v2.5.0 wording ("still counts") is gone.
- A battery grace below the regular grace makes battery-class entities zombies sooner, it does not switch the
  extension off.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1] / "custom_components" / "haghs"
FILES = {
    "strings": ROOT / "strings.json",
    "en": ROOT / "translations" / "en.json",
    "de": ROOT / "translations" / "de.json",
    "pt-BR": ROOT / "translations" / "pt-BR.json",
    "ja": ROOT / "translations" / "ja.json",
}
CORE_LAG_NOTE = {
    "strings": "update penalties (Core 3 or more months behind the latest release included: it is then shown without points),",
    "en": "update penalties (Core 3 or more months behind the latest release included: it is then shown without points),",
    "de": "bei Update-Abzügen (auch bei einem Core, der 3 oder mehr Monate hinter der neuesten Version liegt: er wird dann ohne Punkte angezeigt),",
    "pt-BR": "das penalidades por atualizações pendentes (inclusive um Home Assistant Core 3 ou mais meses atrás da versão mais recente: ele passa a aparecer sem pontos),",
    "ja": "アップデートの減点\uff08Core が最新リリースより 3 か月以上遅れている場合も含みます。その場合は減点なしで表示されます\uff09、",
}
# The v2.5.0 wording, gone since #256.
OLD_CORE_LAG = {
    "strings": "still counts unless the Core update entity is disabled",
    "en": "still counts unless the Core update entity is disabled",
    "de": "zählt weiter, außer die Core-Update-Entität ist deaktiviert",
    "pt-BR": "continua contando, a menos que a entidade de atualização do Core esteja desativada",
    "ja": "Core のアップデートエンティティを無効にしない限り残ります",
}
BATTERY_SENTENCE = {
    "strings": "If you set this lower than the regular grace, battery-class entities count as zombies sooner than other entities.",
    "en": "If you set this lower than the regular grace, battery-class entities count as zombies sooner than other entities.",
    "de": "Liegt der Wert unter der normalen Wartezeit, werden Batterie-Entitäten früher als andere Entitäten zum Zombie.",
    "pt-BR": "Se você definir um valor inferior ao período de tolerância normal, as entidades de bateria contam como zumbis mais cedo do que as outras entidades.",
    "ja": "通常の猶予期間より小さい値にすると、バッテリーのエンティティは他のエンティティよりも早くゾンビと判定されます。",
}
OLD_BATTERY = {
    "strings": "effectively disables the extension",
    "en": "effectively disables the extension",
    "de": "praktisch abgeschaltet",
    "pt-BR": "efetivamente desativada",
    "ja": "事実上無効",
}
IGNORE_KEYS = [
    ("config", "user", "ignore_labels"),
    ("config", "user", "ignore_patterns"),
    ("options", "init", "ignore_labels"),
    ("options", "init", "ignore_patterns"),
]


def _load(name: str) -> dict:
    return json.loads(FILES[name].read_text(encoding="utf-8"))


@pytest.mark.parametrize("name", list(FILES))
@pytest.mark.parametrize(("section", "step", "key"), IGNORE_KEYS)
def test_ignore_texts_say_core_lag_is_shown_without_points(
    name: str, section: str, step: str, key: str
) -> None:
    text = _load(name)[section]["step"][step]["data_description"][key]
    assert text.count(CORE_LAG_NOTE[name]) == 1
    assert OLD_CORE_LAG[name] not in text


@pytest.mark.parametrize("name", list(FILES))
def test_battery_grace_text_says_sooner_not_disabled(name: str) -> None:
    text = _load(name)["options"]["step"]["init"]["data_description"]["battery_grace_minutes"]
    assert text.count(BATTERY_SENTENCE[name]) == 1
    assert OLD_BATTERY[name] not in text


def test_configuration_pattern_section_names_the_core_lag_note() -> None:
    """The hand-written pattern section (outside the generated table) carries the same Core lag note."""
    doc = (ROOT.parents[1] / "docs" / "configuration.md").read_text(encoding="utf-8")
    hand_written = doc.split("<!-- END GENERATED: options -->", 1)[1]
    note = "update penalties (Core 3 or more months behind the latest release included: it is then shown without points)"
    assert hand_written.count(note) == 1
    assert OLD_CORE_LAG["en"] not in doc

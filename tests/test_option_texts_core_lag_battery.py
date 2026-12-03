"""Option texts match the behaviour (documentation audit before v2.5.0).

- Ignore labels and patterns remove update entities from the pending updates, but Core lag is read from the Core
  update entity without the ignore check: the texts say that Core lag still counts.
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
    "strings": "update penalties (Core 3 or more months behind the latest release still counts unless the Core update entity is disabled),",
    "en": "update penalties (Core 3 or more months behind the latest release still counts unless the Core update entity is disabled),",
    "de": "bei Update-Abzügen (ein Core, der 3 oder mehr Monate hinter der neuesten Version liegt, zählt weiter, außer die Core-Update-Entität ist deaktiviert),",
    "pt-BR": "das penalidades por atualizações pendentes (um Home Assistant Core 3 ou mais meses atrás da versão mais recente continua contando, a menos que a entidade de atualização do Core esteja desativada),",
    "ja": "アップデートの減点\uff08Core が最新リリースより 3 か月以上遅れている場合の減点は、Core のアップデートエンティティを無効にしない限り残ります\uff09、",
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
def test_ignore_texts_say_core_lag_still_counts(
    name: str, section: str, step: str, key: str
) -> None:
    text = _load(name)[section]["step"][step]["data_description"][key]
    assert text.count(CORE_LAG_NOTE[name]) == 1


@pytest.mark.parametrize("name", list(FILES))
def test_battery_grace_text_says_sooner_not_disabled(name: str) -> None:
    text = _load(name)["options"]["step"]["init"]["data_description"]["battery_grace_minutes"]
    assert text.count(BATTERY_SENTENCE[name]) == 1
    assert OLD_BATTERY[name] not in text


def test_configuration_pattern_section_names_the_core_lag_exception() -> None:
    """The hand-written pattern section (outside the generated table) keeps the Core lag note."""
    doc = (ROOT.parents[1] / "docs" / "configuration.md").read_text(encoding="utf-8")
    hand_written = doc.split("<!-- END GENERATED: options -->", 1)[1]
    note = "update penalties (Core 3 or more months behind the latest release still counts unless the Core update entity is disabled)"
    assert hand_written.count(note) == 1

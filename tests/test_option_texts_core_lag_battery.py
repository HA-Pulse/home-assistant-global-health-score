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
    "strings": "update penalties (a Core version 3 or more months old still counts),",
    "en": "update penalties (a Core version 3 or more months old still counts),",
    "de": "bei Update-Abzügen (eine Core-Version, die 3 oder mehr Monate alt ist, zählt weiter),",
    "pt-BR": "das penalidades por atualizações pendentes (uma versão do Home Assistant Core com 3 meses ou mais continua contando),",
    "ja": "アップデートの減点\uff08Core のバージョンが 3 か月以上前のものである場合の減点は残ります\uff09、",
}
BATTERY_SENTENCE = {
    "strings": "If you set this lower than the regular grace, battery-class entities count as zombies even sooner than other entities.",
    "en": "If you set this lower than the regular grace, battery-class entities count as zombies even sooner than other entities.",
    "de": "Liegt der Wert unter der normalen Wartezeit, gelten Batterie-Entitäten sogar früher als Zombie als andere Entitäten.",
    "pt-BR": "Se você definir um valor inferior ao período de tolerância normal, as entidades de bateria contam como zumbis ainda mais cedo do que as outras entidades.",
    "ja": "通常の猶予期間より小さい値にすると、バッテリーのエンティティは他のエンティティよりもさらに早くゾンビと判定されます。",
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

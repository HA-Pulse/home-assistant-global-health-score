"""P3 displays: every value Python sends to "What helps most", "Coverage" and the Excluded page has its words in
the panel (English, German; pt-BR and ja carry the English texts), and the frontend modules P3 adds are served."""

from __future__ import annotations

import json
import re
from pathlib import Path

from custom_components.haghs.const import CONF_IGNORED_INTEGRATION_ENTRIES, STORAGE_TYPES

ROOT = Path(__file__).resolve().parent.parent
COMPONENT = ROOT / "custom_components/haghs"
FRONTEND = COMPONENT / "panel/frontend"


def _common(language: str) -> dict[str, str]:
    return json.loads(
        (COMPONENT / "translations" / f"{language}.json").read_text(encoding="utf-8")
    )["common"]


def _english() -> dict[str, str]:
    return json.loads((COMPONENT / "strings.json").read_text(encoding="utf-8"))["common"]


def _displays() -> str:
    return (FRONTEND / "displays.js").read_text(encoding="utf-8")


def _excluded_model() -> str:
    return (FRONTEND / "excluded-model.js").read_text(encoding="utf-8")


def _assert_texts(keys: set[str]) -> None:
    english = _english()
    german = _common("de")
    missing = sorted(key for key in keys if key not in english or key not in german)
    assert missing == []
    assert [key for key in keys if german[key] == english[key]] == []
    for language in ("en", "pt-BR", "ja"):
        common = _common(language)
        assert {key: common.get(key) for key in keys} == {key: english[key] for key in keys}


def test_every_coverage_reason_and_detail_has_its_words() -> None:
    """The reasons and details the checks can send: the hardware checks not measured, power, the start,
    no watch label; the storage types, the backup sources and the database size source."""
    reasons_sent = {
        key
        for path in (COMPONENT / "checks").rglob("*.py")
        for key in re.findall(r'Tile\("\w+",\s*\w+,\s*"(\w+)"\)', path.read_text(encoding="utf-8"))
    }
    assert reasons_sent == {"start", "no_watch_labels"}
    hardware = ("cpu", "ram", "io", "disk")
    literal = {*reasons_sent, "power_not_measured"}
    reasons = {f"panel_coverage_reason_{name}_not_measured" for name in hardware}
    reasons |= {f"panel_coverage_reason_{key}" for key in literal}
    details = {f"panel_coverage_detail_{kind.replace('-', '_')}" for kind in STORAGE_TYPES}
    details |= {
        f"panel_coverage_detail_backup_{kind}"
        for kind in ("both", "addon", "core", "external", "none")
    }
    details |= {"panel_coverage_detail_psi", "panel_coverage_detail_sensor"}
    details |= {"panel_coverage_detail_db_sensor", "panel_coverage_detail_db_auto"}
    _assert_texts(reasons | details)
    for kind in STORAGE_TYPES:
        assert re.search(rf'\b"?{re.escape(kind)}"?: "panel_coverage_detail_', _displays()), kind


def test_every_option_an_exclusion_is_undone_in_has_its_section() -> None:
    """The Excluded page links an option's row to its settings section."""
    source = (COMPONENT / "panel/excluded.py").read_text(encoding="utf-8")
    assert '"key": "ignore_patterns"' in source
    assert '"key": CONF_IGNORED_INTEGRATION_ENTRIES' in source
    sections = dict(
        re.findall(
            r"(\w+): \"(\w+)\"", _excluded_model().split("OPTION_SECTIONS = {")[1].split("}")[0]
        )
    )
    assert sections == {
        "ignore_patterns": "ignore",
        CONF_IGNORED_INTEGRATION_ENTRIES: "integrations",
    }


def test_the_new_page_texts_are_translated() -> None:
    """The texts P3 adds (sections, history, coverage lines) exist in every language file."""
    _assert_texts(
        {
            "panel_fix_open",
            "panel_coverage_meaning_power",
            "panel_coverage_meaning_stale",
            "panel_coverage_deferred_line",
            "panel_coverage_failed_line",
            "panel_section_disabled",
            "panel_section_integrations",
            "panel_excluded_integration_entry",
            "panel_action_unignore",
            "panel_chip_would_count",
            "panel_chip_would_count_update",
            "panel_chip_would_count_one",
            "panel_chip_would_count_other",
            "panel_zombies_what",
        }
    )


def test_every_setting_has_a_name_and_a_sentence() -> None:
    """The settings page says each option in the panel's own words, so a new option needs them too."""
    options = json.loads((COMPONENT / "strings.json").read_text(encoding="utf-8"))["options"]
    keys = set(options["step"]["init"]["data"])
    _assert_texts({f"panel_set_{key}" for key in keys} | {f"panel_set_{key}_sub" for key in keys})


def test_the_p3_modules_are_in_the_served_folder() -> None:
    """The panel serves its frontend folder as a whole: the modules P3 adds live there, and the pages import only
    modules that exist (the optional row-action modules of P4 and P7 are loaded by row-hooks.js alone)."""
    for name in ("displays.js", "displays-styles.js", "history-model.js", "row-hooks.js"):
        assert (FRONTEND / name).is_file(), name
    for page in sorted((FRONTEND / "pages").glob("*.js")):
        text = page.read_text(encoding="utf-8")
        for target in re.findall(r'from "(\.\.?/[\w./-]+)"', text):
            assert (page.parent / target).resolve().is_file(), (page.name, target)
    hooks = (FRONTEND / "row-hooks.js").read_text(encoding="utf-8")
    assert 'import("./row-actions.js")' in hooks
    assert 'import("./row-actions-irreversible.js")' in hooks

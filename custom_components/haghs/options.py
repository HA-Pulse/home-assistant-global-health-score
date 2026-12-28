"""One option of HAGHS: where it is shown, how it is asked for and checked, and what it is without an answer.

A check names its own options (`Check.options`); `options_schema.py` puts them into the forms with the general ones.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass
from typing import Any, Literal

from homeassistant.helpers import selector

Section = Literal["ignore", "zombies_stale", "backup", "measurement", "integrations", "panel"]
# The stored answers of one HAGHS entry.
Settings = Mapping[str, Any]

_NO_DEFAULT = object()


@dataclass(frozen=True)
class WholeNumber:
    """An option that takes whole numbers from ``low`` to ``high``; ``error`` is the form's text key otherwise."""

    low: int
    high: int
    error: str

    def allows(self, value: Any) -> bool:
        return (
            not isinstance(value, bool)
            and isinstance(value, (int, float))
            and self.low <= value <= self.high
            and value == int(value)
        )


@dataclass(frozen=True)
class OptionSpec:
    """One option.

    ``nullable``: the user must be able to clear it; an empty value is stored as None (or [] for ``is_list``) so the
    ``{**data, **options}`` merge never brings back the value from the entry data.
    """

    key: str
    section: Section
    # The field; None: a choice of integration entries, built per form.
    build: Callable[[], Any] | None
    # Its place among all options in the forms.
    order: int
    default: Any = _NO_DEFAULT
    required: bool = False
    nullable: bool = False
    is_list: bool = False
    # The setup asks for it too. It asks only for what HAGHS cannot find out by itself.
    in_setup: bool = False
    whole: WholeNumber | None = None
    # The form's error key for a value that does not fit, else None.
    refuse: Callable[[Any], str | None] = lambda _value: None

    @property
    def has_default(self) -> bool:
        """Whether the form fills an empty field with a default."""
        return self.default is not _NO_DEFAULT

    def of(self, settings: Settings) -> Any:
        """The stored value, or the default."""
        return settings.get(self.key, self.default if self.has_default else None)


# --- Fields -----------------------------------------------------------------------------------------------------


def sensor() -> Any:
    return selector.EntitySelector(selector.EntitySelectorConfig(filter={"domain": "sensor"}))


def labels() -> Any:
    return selector.LabelSelector(selector.LabelSelectorConfig(multiple=True))


def number(low: int, high: int, unit: str) -> Callable[[], Any]:
    def build() -> Any:
        return selector.NumberSelector(
            selector.NumberSelectorConfig(
                min=low,
                max=high,
                step=1,
                unit_of_measurement=unit,
                mode=selector.NumberSelectorMode.BOX,
            )
        )

    return build


def dropdown(choices: list[str], translation_key: str) -> Callable[[], Any]:
    def build() -> Any:
        return selector.SelectSelector(
            selector.SelectSelectorConfig(
                options=choices,
                mode=selector.SelectSelectorMode.DROPDOWN,
                translation_key=translation_key,
            )
        )

    return build


def patterns() -> Any:
    return selector.TextSelector(selector.TextSelectorConfig(multiple=True))


def boolean() -> Any:
    return selector.BooleanSelector()

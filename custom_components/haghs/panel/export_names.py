"""The names in an export: real ones, or the same pseudonym for the same thing everywhere."""

from __future__ import annotations

import hashlib
from collections.abc import Callable
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from ..coordinator import HaghsDataUpdateCoordinator

# How much of its ID a device without a name shows ("unnamed device 1a2b3c").
UNNAMED_DEVICE_ID_CHARS = 6


class Names:
    """Originals or stable pseudonyms; the same original always gets the same pseudonym within one export."""

    def __init__(self, anonymize: bool, salt: str = "") -> None:
        self.anonymize = anonymize
        self._salt = salt
        self._numbers: dict[str, dict[str, int]] = {}

    def _number(self, kind: str, original: str) -> int:
        numbers = self._numbers.setdefault(kind, {})
        return numbers.setdefault(original, len(numbers) + 1)

    def entity_id(self, entity_id: str) -> str:
        if not self.anonymize:
            return entity_id
        domain = entity_id.split(".", 1)[0]
        return f"{domain}.entity_{self._number('entity', entity_id):03d}"

    def entity_name(self, entity_id: str, name: str | None) -> str | None:
        """The name of one entity; anonymized it carries the number of the entity's pseudonym."""
        if not self.anonymize:
            return name
        return f"Entity {self._number('entity', entity_id):03d}"

    def _other(self, kind: str, original: str | None, name: str | None) -> str | None:
        if not self.anonymize:
            return name
        if original is None:
            return None
        return f"{kind}_{self._number(kind, original):03d}"

    def device(self, device_id: str | None, name: str | None) -> str | None:
        if not self.anonymize and name is None and device_id is not None:
            # A real device without a name: never shown like the zombies without any device.
            return f"unnamed device {device_id[:UNNAMED_DEVICE_ID_CHARS]}"
        return self._other("device", device_id, name)

    def area(self, area_id: str | None, name: str | None) -> str | None:
        return self._other("area", area_id, name)

    def integration(self, entry_id: str | None, title: str | None) -> str | None:
        return self._other("integration", entry_id, title)

    def label(self, label_id: str | None, name: str | None) -> str | None:
        return self._other("label", label_id, name)

    def pattern(self, pattern: str | None) -> str | None:
        return self._other("pattern", pattern, pattern)

    def _hash(self, *parts: Any) -> str:
        """The salted, name-independent order: a hash of the original key with the HAGHS entry ID as salt
        (stable from export to export, and not to be recomputed from known IDs without the salt)."""
        key = "\0".join(str(part) for part in (self._salt, *parts))
        return hashlib.sha256(key.encode()).hexdigest()

    def ordered(self, rows: list[Any], key: Callable[[Any], tuple[Any, ...]]) -> list[Any]:
        """Anonymized, rows in the salted hash order of their key; with names, as they came. The snapshot sorts
        its lists by real names or IDs, and pseudonyms are numbered as the rows come, so listing (and numbering)
        in the snapshot's order would hint at that alphabet."""
        if not self.anonymize:
            return rows
        return sorted(rows, key=lambda row: self._hash(*key(row)))

    def prime(self, items: list[dict[str, Any]]) -> list[dict[str, Any]]:
        """Number the zombies first, so the report and the CSV of one cycle agree, and return them in the order
        to list them (see `ordered`). Pseudonyms of the other sections follow in their own hash order, after the
        zombies'; the same object keeps one pseudonym in every section."""
        ordered = sorted(items, key=lambda item: self._hash(item["entity_id"]))
        for item in ordered:
            self.entity_id(item["entity_id"])
            self.device(item["device_id"], item["device_name"])
            self.area(item["area_id"], item["area_name"])
        return ordered if self.anonymize else items


def cut_name(coord: HaghsDataUpdateCoordinator) -> bool:
    """A complete cycle, as the snapshot's ``complete``."""
    data = coord.data or {}
    return coord.score_inputs.complete and bool(data) and not data.get("update_cycle_failed")

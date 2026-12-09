"""``_DeviceList`` is a frozen dataclass: names, full count and ids in the same order as the names."""

from __future__ import annotations

import dataclasses

import pytest

from custom_components.haghs.coordinator import _DeviceList


def test_from_pairs_keeps_names_and_ids_in_step() -> None:
    result = _DeviceList.from_pairs([("attic", "id-a"), ("kitchen", "id-k")], 7)
    assert result == _DeviceList(names=["attic", "kitchen"], count=7, ids=["id-a", "id-k"])


def test_empty_results_do_not_share_their_lists() -> None:
    first, second = _DeviceList(), _DeviceList()
    assert first == _DeviceList(names=[], count=0, ids=[])
    assert first.names is not second.names
    assert first.ids is not second.ids


def test_result_is_frozen() -> None:
    result = _DeviceList.from_pairs([("attic", "id-a")], 1)
    with pytest.raises(dataclasses.FrozenInstanceError):
        result.count = 2  # pyright: ignore[reportAttributeAccessIssue]
    assert not isinstance(result, tuple)

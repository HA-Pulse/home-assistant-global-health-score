"""The setup asks one question and answers it itself where it can (v2.7)."""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import pytest
from homeassistant import config_entries
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.helpers import label_registry as lr

from custom_components.haghs.checks.hardware import storage
from custom_components.haghs.checks.hardware.psi import Psi
from custom_components.haghs.const import CONF_STORAGE_TYPE, DOMAIN


def _device(root: Path, monkeypatch: pytest.MonkeyPatch, name: str, kind: str | None = None) -> str:
    """Linux's view of the device under Home Assistant: a partition, its disk and what the kernel says it is."""
    disk = root / "devices" / name
    part = disk / f"{name}p2"
    part.mkdir(parents=True)
    if kind is not None:
        (disk / "device").mkdir()
        (disk / "device" / "type").write_text(f"{kind}\n", encoding="ascii")
    links = root / "block"
    links.mkdir()
    (links / "179:2").symlink_to(part)
    monkeypatch.setattr(storage, "DEVICES", links)
    fake = SimpleNamespace(
        stat=lambda _path: SimpleNamespace(st_dev=1), major=lambda _dev: 179, minor=lambda _dev: 2
    )
    monkeypatch.setattr(storage, "os", fake)
    return "/config"


@pytest.mark.parametrize(
    ("name", "kind", "expected"),
    [
        ("mmcblk0", "SD", "sd-card"),
        ("mmcblk0", "MMC", "emmc"),
        ("mmcblk0", "SDIO", None),
        ("nvme0n1", None, "ssd"),
        ("sda", None, "ssd"),
        ("vda", None, "ssd"),
        ("zram0", None, None),
    ],
)
def test_the_storage_linux_names(tmp_path, monkeypatch, name, kind, expected) -> None:
    assert storage.storage_type(_device(tmp_path, monkeypatch, name, kind)) == expected


@pytest.mark.parametrize(
    ("below", "expected"),
    [(("sda", "nvme0n1"), "ssd"), (("mmcblk0", "sda"), None), (("zram0",), None), ((), None)],
)
def test_a_volume_or_raid_is_what_lies_below_it(tmp_path, monkeypatch, below, expected) -> None:
    config = _device(tmp_path, monkeypatch, "dm-0", None)
    [volume] = [folder for folder in tmp_path.rglob("dm-0") if folder.is_dir()]
    monkeypatch.setattr(storage, "DEVICES", tmp_path / "volume")
    (tmp_path / "volume").mkdir()
    (tmp_path / "volume" / "179:2").symlink_to(volume)
    (volume / "slaves").mkdir()
    for name in below:
        disk = tmp_path / "disks" / name
        disk.mkdir(parents=True)
        if name.startswith("mmcblk"):
            (disk / "device").mkdir()
            (disk / "device" / "type").write_text("SD\n", encoding="ascii")
        (volume / "slaves" / name).symlink_to(disk)
    assert storage.storage_type(config) == expected


def test_a_partition_of_a_raid(tmp_path, monkeypatch) -> None:
    config = _device(tmp_path, monkeypatch, "md0", None)
    [part] = tmp_path.rglob("md0p2")
    (part / "partition").write_text("2\n", encoding="ascii")
    (part.parent / "slaves").mkdir()
    (tmp_path / "sda1").mkdir()
    (part.parent / "slaves" / "sda1").symlink_to(tmp_path / "sda1")
    assert storage.storage_type(config) == "ssd"


def test_no_device_of_its_own_is_no_answer(tmp_path, monkeypatch) -> None:
    monkeypatch.setattr(storage, "DEVICES", tmp_path)
    assert storage.storage_type(str(tmp_path)) is None
    assert storage.storage_type(str(tmp_path / "gone")) is None


@pytest.mark.parametrize(("found", "suggested"), [("emmc", "emmc"), (None, None)])
async def test_the_setup(hass: HomeAssistant, found: str | None, suggested: str | None) -> None:
    with (
        patch(
            "custom_components.haghs.checks.hardware.psi.read_psi",
            return_value=Psi(cpu=1.0, memory=1.0, io=1.0),
        ),
        patch("custom_components.haghs.checks.hardware.storage.storage_type", return_value=found),
    ):
        form = await hass.config_entries.flow.async_init(
            DOMAIN, context={"source": config_entries.SOURCE_USER}
        )
        [field] = form["data_schema"].schema
        assert field == CONF_STORAGE_TYPE
        assert (field.description or {}).get("suggested_value") == suggested
        assert field.default() == "sd-card"
        assert not lr.async_get(hass).labels, "a setup that is not finished leaves nothing behind"
        with patch("custom_components.haghs.async_setup_entry", return_value=True):
            done = await hass.config_entries.flow.async_configure(
                form["flow_id"], user_input={CONF_STORAGE_TYPE: "ssd"}
            )
    assert done["type"] is FlowResultType.CREATE_ENTRY
    [label] = lr.async_get(hass).labels.values()
    assert label.name == "haghs_ignore"
    assert done["data"] == {
        "cpu_sensor": None,
        "ram_sensor": None,
        "storage_type": "ssd",
        "ignore_labels": [label.label_id],
        "ignore_patterns": [],
        "db_sensor": None,
        "ignored_integration_entries": [],
        "backup_external_sensor": None,
    }
    assert done["description_placeholders"] == {"panel_url": "/haghs"}

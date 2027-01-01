"""The recorder bonus for a long history in a database within its limit, and a size sensor that is away (v2.7.0b3), in another
unit, silent or deleted (v2.7.0b4)."""

from __future__ import annotations

from datetime import timedelta
from types import SimpleNamespace
from typing import Any

import pytest
from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import CoreState, HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.storage import Store

from custom_components.haghs.checks.database import Database, DatabaseCheck, in_mb
from custom_components.haghs.checks.recorder import Recorder, RecorderCheck
from custom_components.haghs.const import DATA_KEPT, DOMAIN
from custom_components.haghs.database_size import SIZE_HOLDS
from custom_components.haghs.memory import async_forget_entry
from custom_components.haghs.panel import snapshot
from tests import panel_fixtures as pf
from tests.factories import make_coordinator

SENSOR = "sensor.mariadb_size"
LONG = "more than 10 days"


@pytest.mark.parametrize(
    ("keep_days", "fits", "bonus", "reasons"),
    [
        (365, True, 5, ("rec_config_audit_filter",)),
        (365, False, 0, ("rec_config_audit_large", "rec_config_audit_filter")),
        (365, None, 0, ("rec_config_audit_unknown", "rec_config_audit_filter")),
        # A short history earns it as before, whatever the database is like.
        (10, False, 5, ("rec_config_audit_filter",)),
        (10, None, 5, ("rec_config_audit_filter",)),
    ],
)
def test_who_earns_the_bonus_for_the_history(keep_days, fits, bonus, reasons) -> None:
    found = Recorder(keep_days=keep_days, available=True, fits=fits)
    assert (found.bonus, found.reasons) == (bonus, reasons)


@pytest.mark.parametrize(
    ("size", "fits"), [(0.0, None), (0.1, True), (1000, True), (1000.1, False)]
)
def test_zero_is_unknown_not_small(size, fits) -> None:
    assert Database(size, 1000).fits is fits


@pytest.mark.parametrize(
    ("value", "unit", "size"),
    [
        (800, "MB", 800),
        (800, "MiB", 800),
        # A sensor of one's own without a unit: as before.
        (800, None, 800),
        (800, "", 800),
        (3.5, "GB", 3500),
        (3.5, "GiB", 3584),
        (3.5, "gb", 3500),
        (500_000_000, "B", 500),
        (500_000, "kB", 500),
        (500_000, "KB", 500),
        (512_000, "KiB", 500),
        (0.002, "TB", 2000),
        (8000, "Mbit", 1000),
        (500_000_000, "bytes", 500),
        (800, "Megabytes", 800),
        (3.5, "Go", 3500),
        # No size at all.
        (42, "%", None),
        (42, "rows", None),
        (0, "%", None),
    ],
)
def test_a_size_in_any_unit(value, unit, size) -> None:
    found = in_mb(value, unit)
    assert found is None if size is None else found == pytest.approx(size)


def _recorder(hass: HomeAssistant, **more: Any) -> None:
    values = {"db_url": "mysql://ha:s3cret@db/ha", "keep_days": 365, "entity_filter": None, **more}
    hass.data["recorder_instance"] = SimpleNamespace(**values)


async def _cycle(hass: HomeAssistant, coord: Any) -> tuple[float, int, str]:
    await coord.async_refresh()
    data = coord.data
    assert data["update_cycle_failed"] is False
    assert data["pillar_fallback_count"] == 0
    return data["db_size_mb"], data["config_audit_bonus"], data["recommendations"]


def _say(hass: HomeAssistant, value: str, unit: str | None = "MB") -> None:
    hass.states.async_set(SENSOR, value, {"unit_of_measurement": unit} if unit else {})


@pytest.mark.parametrize("value", ["0", "-5", "unknown", "unavailable", "nan", "inf", None])
async def test_without_a_real_value_nothing_is_earned(
    hass: HomeAssistant, value: str | None
) -> None:
    _recorder(hass)
    if value is not None:
        _say(hass, value)
    size, bonus, said = await _cycle(hass, make_coordinator(hass, options={"db_sensor": SENSOR}))
    assert (size, bonus) == (0.0, 0)
    assert "does not know how large the database is" in said


async def test_an_external_database_without_a_sensor_earns_nothing(hass: HomeAssistant) -> None:
    _recorder(hass)
    size, bonus, _said = await _cycle(hass, make_coordinator(hass))
    assert (size, bonus) == (0.0, 0)


@pytest.mark.parametrize("unit", ["MB", "MiB", None])
async def test_a_long_history_within_the_limit_earns_it(
    hass: HomeAssistant, unit: str | None
) -> None:
    _recorder(hass)
    _say(hass, "800", unit)
    size, bonus, said = await _cycle(hass, make_coordinator(hass, options={"db_sensor": SENSOR}))
    assert (size, bonus) == (800.0, 5)
    assert "(no entity filter)" in said
    assert LONG not in said


def _database_points(coord: Any) -> float:
    return sum(
        item["points"] for item in coord.data["score_deductions"] if item["source"] == "database"
    )


@pytest.mark.parametrize(
    ("value", "unit", "size", "bonus", "points"),
    [
        # simon42 98592: showed as 3.5 MB.
        ("3.5", "GB", 3500.0, 0, -30),
        ("1.5", "GB", 1500.0, 0, -10),
        ("0.8", "GB", 800.0, 5, 0),
        # Cost 30 points by mistake.
        ("500000000", "B", 500.0, 5, 0),
        ("99", "%", 0.0, 0, 0),
    ],
)
async def test_a_sensor_counts_in_its_own_unit(
    hass: HomeAssistant, value: str, unit: str, size: float, bonus: int, points: int
) -> None:
    _recorder(hass)
    _say(hass, value, unit)
    coord = make_coordinator(hass, options={"db_sensor": SENSOR})
    assert (await _cycle(hass, coord))[:2] == (size, bonus)
    assert _database_points(coord) == points
    # What holds while the sensor is away is in MB too.
    _say(hass, "unavailable", unit)
    assert (await _cycle(hass, coord))[:2] == (size, bonus)
    assert _database_points(coord) == points


def _tile(coord: Any) -> str:
    return next(tile["detail"] for tile in snapshot.coverage(coord) if tile["check"] == "database")


@pytest.fixture
def sqlite_recorder(hass: HomeAssistant, tmp_path) -> None:
    file = tmp_path / "ha.db"
    file.write_bytes(b"x" * 2_000_000)
    _recorder(hass, db_url=f"sqlite:///{file}")


@pytest.mark.parametrize("silent", ["deleted", "unavailable", "unknown", "0"])
async def test_a_silent_sensor_leaves_it_to_the_file(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, sqlite_recorder, silent: str
) -> None:
    """simon42 98592: a sensor deleted weeks ago was still chosen, and the size stayed 0 MB."""
    freezer.move_to(pf.FROZEN)
    registry = er.async_get(hass)
    registry.async_get_or_create("sensor", "sql", "size", suggested_object_id="mariadb_size")
    coord = make_coordinator(hass, options={"db_sensor": SENSOR})
    _say(hass, "1500")
    assert (await _cycle(hass, coord))[0] == 1500.0
    assert (_tile(coord), _database_points(coord)) == ("sensor", -10)

    if silent == "deleted":
        registry.async_remove(SENSOR)
        hass.states.async_remove(SENSOR)
    else:
        _say(hass, silent)
    # For a day its last value holds, then the file counts.
    freezer.tick(SIZE_HOLDS)
    assert (await _cycle(hass, coord))[0] == 1500.0
    freezer.tick(timedelta(seconds=1))
    assert (await _cycle(hass, coord))[:2] == (1.9, 5)
    assert (_tile(coord), _database_points(coord)) == ("auto", 0)

    # Also while Home Assistant starts, or the bonus would vanish with every restart.
    hass.set_state(CoreState.starting)
    again = make_coordinator(hass, options={"db_sensor": SENSOR})
    assert again.ready is False
    assert (await _cycle(hass, again))[:2] == (1.9, 5)

    # It is back: its value counts again at once.
    _say(hass, "1500")
    assert (await _cycle(hass, coord))[0] == 1500.0
    assert _tile(coord) == "sensor"


async def test_a_sensor_in_a_unit_that_is_no_size_stays_unknown(
    hass: HomeAssistant, sqlite_recorder
) -> None:
    """Also while it is away, or the score would jump with every restart."""
    coord = make_coordinator(hass, options={"db_sensor": SENSOR})
    for value in ("42", "unavailable", "unknown", "0", "42"):
        _say(hass, value, "%")
        assert (await _cycle(hass, coord))[:2] == (0.0, 0)
        assert _tile(coord) == "none"


@pytest.mark.parametrize("state", [None, "unavailable"])
async def test_a_silent_sensor_and_an_external_database_stay_unknown(
    hass: HomeAssistant, state: str | None
) -> None:
    _recorder(hass)
    if state is not None:
        _say(hass, state)
    coord = make_coordinator(hass, options={"db_sensor": SENSOR})
    assert (await _cycle(hass, coord))[:2] == (0.0, 0)
    assert _tile(coord) == "none"


async def test_a_database_above_its_limit_says_so(hass: HomeAssistant) -> None:
    _recorder(hass)
    _say(hass, "1500")
    _size, bonus, said = await _cycle(hass, make_coordinator(hass, options={"db_sensor": SENSOR}))
    assert bonus == 0
    assert "more than 10 days and the database is above its limit" in said


async def test_the_sqlite_file_of_a_long_history(hass: HomeAssistant, tmp_path) -> None:
    """simon42 98592 with a database that is not too large: nothing to do, and nothing that says so."""
    file = tmp_path / "ha.db"
    file.write_bytes(b"x" * 2_000_000)
    _recorder(hass, db_url=f"sqlite:///{file}", entity_filter=object())
    size, bonus, said = await _cycle(hass, make_coordinator(hass))
    assert (size, bonus) == (1.9, 10)
    assert "Config-Audit" not in said


@pytest.mark.parametrize(("size", "points"), [("800", 5), ("1500", -10)])
async def test_a_sensor_that_is_away_for_a_while_changes_nothing(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, size: str, points: int
) -> None:
    """Neither the bonus nor the deduction comes and goes with it."""
    freezer.move_to(pf.FROZEN)
    _recorder(hass)
    coord = make_coordinator(hass, options={"db_sensor": SENSOR})

    def moved() -> float:
        return sum(
            item["points"]
            for item in coord.data["score_deductions"]
            if item["source"] in ("database", "config_bonus")
        )

    _say(hass, size)
    await _cycle(hass, coord)
    score = coord.data["global_score"]
    assert moved() == points
    for away in ("unavailable", "unknown", "0"):
        _say(hass, away)
        freezer.tick(timedelta(hours=7))
        assert (await _cycle(hass, coord))[0] == float(size)
        assert (moved(), coord.data["global_score"]) == (points, score)
    freezer.tick(SIZE_HOLDS - timedelta(hours=21) + timedelta(seconds=1))
    assert (await _cycle(hass, coord))[:2] == (0.0, 0)
    assert moved() == 0
    _say(hass, size)
    await _cycle(hass, coord)
    assert moved() == points


async def test_the_last_size_outlasts_a_restart(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, hass_storage: dict[str, Any]
) -> None:
    freezer.move_to(pf.FROZEN)
    _recorder(hass)
    coord = make_coordinator(hass, options={"db_sensor": SENSOR})
    entry_id = coord.entry_id
    key = f"haghs.database_size.{entry_id}"
    _say(hass, "800")
    await _cycle(hass, coord)
    kept = coord.memory.database
    _say(hass, "801")
    await _cycle(hass, coord)
    await Store(hass, 1, key).async_save(kept.data())
    assert hass_storage[key]["data"]["size_mb"] == 801.0

    # Home Assistant starts again, and the sensor is not there yet.
    hass.data[DOMAIN][DATA_KEPT].clear()
    hass.states.async_remove(SENSOR)
    freezer.tick(timedelta(minutes=3))
    entry = SimpleNamespace(entry_id=entry_id, data={}, options={"db_sensor": SENSOR})
    again = type(coord)(hass, entry)
    assert (await _cycle(hass, again))[:2] == (801.0, 5)

    await async_forget_entry(hass, entry_id)
    assert key not in hass_storage


async def test_the_size_of_another_sensor_does_not_hold(hass: HomeAssistant) -> None:
    _recorder(hass)
    coord = make_coordinator(hass, options={"db_sensor": SENSOR})
    _say(hass, "800")
    await _cycle(hass, coord)
    coord.settings = {**coord.settings, "db_sensor": "sensor.other"}
    assert (await _cycle(hass, coord))[:2] == (0.0, 0)


@pytest.mark.parametrize(
    "stored",
    [
        [],
        {"sensor": SENSOR},
        {"sensor": SENSOR, "size_mb": "much", "at": "2026-12-01T00:00:00+00:00"},
        {"sensor": SENSOR, "size_mb": 0, "at": "2026-12-01T00:00:00+00:00"},
        {"sensor": SENSOR, "size_mb": 800, "at": "yesterday"},
        # A clock that was wrong: a time in the future would hold for years.
        {"sensor": SENSOR, "size_mb": 800, "at": "2099-01-01T00:00:00+00:00"},
    ],
)
async def test_a_damaged_file_means_unknown(
    hass: HomeAssistant, hass_storage: dict[str, Any], stored: Any
) -> None:
    _recorder(hass)
    coord = make_coordinator(hass, options={"db_sensor": SENSOR})
    key = f"haghs.database_size.{coord.entry_id}"
    hass_storage[key] = {"version": 1, "minor_version": 1, "key": key, "data": stored}
    assert (await _cycle(hass, coord))[:2] == (0.0, 0)


async def test_the_file_is_not_written_with_every_look(hass: HomeAssistant, monkeypatch) -> None:
    """The size changes all the time, and the disk may be an SD card."""
    _recorder(hass)
    coord = make_coordinator(hass, options={"db_sensor": SENSOR})
    delays: list[float] = []
    store = coord.memory.database.store
    monkeypatch.setattr(store, "async_delay_save", lambda _data, delay: delays.append(delay))
    for size in range(800, 820):
        _say(hass, str(size))
        await _cycle(hass, coord)
    assert delays == [10]
    coord.memory.database.data()  # written
    for size in range(820, 840):
        _say(hass, str(size))
        await _cycle(hass, coord)
    assert delays == [10, 3600]


def test_checks_say_it_by_name() -> None:
    """The recorder check knows the database only through what it is told."""
    told = DatabaseCheck().report(Database(800, 1000), {}).tells
    assert told == {"database_fits": True}
    found = RecorderCheck().look(SimpleNamespace(told=told), Recorder(365, available=True))
    assert found.bonus == 5


async def test_a_start_does_not_shrink_the_limit(hass: HomeAssistant) -> None:
    """Most entities have no state while Home Assistant starts. The bonus and the points stay as they are."""
    registry = er.async_get(hass)
    for index in range(400):
        registry.async_get_or_create("sensor", "demo", str(index))
    for index in range(100):
        registry.async_get_or_create(
            "sensor", "demo", f"off_{index}", disabled_by=er.RegistryEntryDisabler.USER
        )
    _recorder(hass)
    _say(hass, "1500")
    hass.set_state(CoreState.starting)
    coord = make_coordinator(hass, options={"db_sensor": SENSOR})
    assert coord.ready is False
    _size, bonus, said = await _cycle(hass, coord)
    assert bonus == 5
    assert not [item for item in coord.data["score_deductions"] if item["source"] == "database"]
    assert LONG not in said
    # Disabled entities never get a state, so they do not raise the limit either.
    _say(hass, "2003")
    _size, bonus, _said = await _cycle(hass, coord)
    assert bonus == 0

"""The comparison before and after an update (v2.7, update_watch.py): what has been missing since, and nothing else."""

from __future__ import annotations

from collections.abc import Iterable
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from homeassistant.core import HomeAssistant

from custom_components.haghs.update_watch import CORE, Counted, Seen, UpdateWatch

START = datetime(2026, 12, 1, 8, tzinfo=UTC)
GRACE = timedelta(hours=1)
SETTLED = GRACE + timedelta(minutes=5)
OLD, NEW = {CORE: "2026.11.4", "hacs": "2.0"}, {CORE: "2026.12.3", "hacs": "2.0"}


class House:
    """Home Assistant over several restarts, as the comparison sees it."""

    def __init__(self, hass: HomeAssistant) -> None:
        self.hass = hass
        self.now = START
        self.stored: Any = None
        self.start(OLD, after=timedelta())

    def start(self, versions: dict[str, str], after: timedelta = timedelta(minutes=1)) -> None:
        """Home Assistant starts, with what the file held."""
        self.now += after
        self.boot = self.now
        self.watch = UpdateWatch(self.hass, "entry")
        self.watch.save_soon = lambda: None  # type: ignore[method-assign]
        if self.stored is not None:
            self.watch.take(self.stored)
        self.watch._running = dict(versions)

    def cycle(
        self,
        after: timedelta,
        missing: Iterable[str] = (),
        counted: dict[str, Counted] | None = None,
        backup_at: datetime | None = None,
    ) -> None:
        """One cycle. ``missing`` counts as well unless ``counted`` says what does."""
        self.now += after
        keys = frozenset(missing)
        if counted is None:
            counted = {key: self.gone() for key in keys}
        self.watch.follow(self.now, self.boot, GRACE, Seen(keys, counted), backup_at)
        self.stored = self.watch.data()

    def gone(self, *domains: str, since: timedelta = timedelta(), added: Any = None) -> Counted:
        return Counted(frozenset(domains or ("mqtt",)), self.boot + since, added)

    def found(self) -> tuple[str, ...] | None:
        comparison = self.watch.comparison()
        if comparison is None:
            return None
        return (*comparison.entities, *comparison.entries, *comparison.repairs)


@pytest.fixture
def house(hass: HomeAssistant) -> House:
    """A house that has run for a day; the lamp has no power, the blind had none for a moment."""
    found = House(hass)
    found.cycle(timedelta(minutes=30), ["entity|lamp", "entity|blind"])
    found.cycle(timedelta(days=1), ["entity|lamp"])
    return found


def test_without_an_update_there_is_nothing_to_tell(house: House) -> None:
    house.start(OLD)
    house.cycle(SETTLED, ["entity|lamp", "entity|robot"])
    assert house.watch.comparison() is None


def test_what_was_fine_before_and_is_gone_since_is_listed(house: House) -> None:
    house.start(NEW)
    house.cycle(timedelta(minutes=6), ["entity|lamp", "entity|blind", "entity|robot"])
    comparison = house.watch.comparison()
    assert comparison is not None
    assert comparison.versions == {CORE: ("2026.11.4", "2026.12.3")}
    assert (comparison.entities, comparison.settled) == (("robot",), False)
    house.cycle(timedelta(hours=1), ["entity|lamp", "entity|robot"])
    comparison = house.watch.comparison()
    assert comparison is not None
    assert (comparison.entities, comparison.settled) == (("robot",), True)


def test_what_answers_once_is_taken_off_for_good(house: House) -> None:
    house.start(NEW)
    house.cycle(timedelta(minutes=6), ["entity|robot"])
    house.cycle(timedelta(minutes=6))
    assert house.found() == ()
    house.cycle(timedelta(minutes=6), ["entity|robot"], {"entity|robot": house.gone()})
    assert house.found() == ()


def test_what_goes_later_did_not_go_with_the_update(house: House) -> None:
    house.start(NEW)
    late = house.gone(since=timedelta(minutes=20))
    house.cycle(timedelta(minutes=30), ["entity|robot"], {"entity|robot": late})
    assert house.found() == ()


def test_what_is_new_since_the_update_was_never_fine(house: House) -> None:
    house.start(NEW)
    counted = {
        "entity|new": house.gone(added=house.boot),
        "entity|robot": house.gone(added=START - timedelta(days=300)),
    }
    house.cycle(timedelta(minutes=6), counted, counted)
    assert house.found() == ("robot",)


def test_what_does_not_count_is_not_shown(house: House) -> None:
    """Ignored after the update, or still in its grace period: it stays known, the panel says nothing."""
    house.start(NEW)
    house.cycle(timedelta(minutes=6), ["entity|robot"])
    house.cycle(timedelta(minutes=6), ["entity|robot"], {})
    assert house.found() == ()
    house.cycle(timedelta(minutes=6), ["entity|robot"])
    assert house.found() == ("robot",)


def test_a_custom_integration_is_asked_only_for_its_own(house: House) -> None:
    house.start(OLD | {"hacs": "2.1"})
    counted = {"entity|robot": house.gone("roborock"), "entry|store": house.gone("hacs")}
    house.cycle(timedelta(minutes=6), counted, counted)
    assert house.found() == ("store",)


def test_a_repair_that_comes_up_with_the_new_version(house: House) -> None:
    house.start(NEW)
    counted = {
        "repair|mqtt/old_option": house.gone(since=timedelta(minutes=40)),
        "repair|zha/later": house.gone(since=timedelta(minutes=62)),
    }
    house.cycle(timedelta(minutes=63), counted, counted)
    assert house.found() == ("mqtt/old_option",)


def test_the_start_itself_is_no_outage(house: House) -> None:
    """Nearly everything is unavailable for a moment after a start. The next update must not take that for old."""
    house.start(OLD)
    house.cycle(timedelta(minutes=1), ["entity|lamp", "entity|robot", "entity|door"])
    house.start(NEW)
    house.cycle(timedelta(minutes=6), ["entity|robot"])
    assert house.found() == ("robot",)


def test_a_picture_without_what_was_missing_is_none(hass: HomeAssistant) -> None:
    """HAGHS has just been installed, and the update follows right away: nobody knows what was missing before."""
    house = House(hass)
    house.cycle(timedelta(minutes=2), ["entity|lamp"])
    house.start(NEW)
    house.cycle(timedelta(minutes=6), ["entity|lamp"])
    assert house.watch.comparison() is None


def test_a_picture_that_is_too_old_is_none(house: House) -> None:
    house.start(NEW, after=timedelta(days=8))
    house.cycle(timedelta(minutes=6), ["entity|robot"])
    assert house.watch.comparison() is None


def test_two_updates_in_a_week_are_one(house: House) -> None:
    """The first one broke the robot, then the door lost its battery, then came the second update."""
    house.start(NEW)
    house.cycle(SETTLED, ["entity|robot"])
    house.cycle(timedelta(days=1), ["entity|robot", "entity|door"])
    house.start({CORE: "2026.12.4", "hacs": "2.1"})
    house.cycle(timedelta(minutes=6), ["entity|robot", "entity|door", "entity|heater"])
    comparison = house.watch.comparison()
    assert comparison is not None
    assert comparison.versions == {CORE: ("2026.11.4", "2026.12.4"), "hacs": ("2.0", "2.1")}
    assert house.found() == ("heater", "robot")


def test_back_at_the_old_version_there_is_nothing_to_compare(house: House) -> None:
    house.start(NEW)
    house.cycle(SETTLED, ["entity|robot"])
    house.start(OLD)
    house.cycle(timedelta(minutes=6), ["entity|robot"])
    assert house.watch.comparison() is None


@pytest.mark.parametrize(("missing", "days"), [((), 1), (("entity|robot",), 7)])
def test_it_ends_by_itself(house: House, missing: tuple[str, ...], days: int) -> None:
    house.start(NEW)
    house.cycle(SETTLED, missing)
    house.cycle(timedelta(days=days) - SETTLED, missing)
    assert house.watch.comparison() is not None
    house.cycle(timedelta(minutes=1), missing)
    assert house.watch.comparison() is None


def test_a_restart_in_the_middle_goes_on(house: House) -> None:
    house.start(NEW)
    house.cycle(timedelta(minutes=6), ["entity|robot"])
    house.start(NEW)
    house.cycle(timedelta(minutes=6), ["entity|robot", "entity|heater"])
    assert house.found() == ("heater", "robot")


def test_the_last_backup_before_the_update(house: House) -> None:
    before = house.now - timedelta(hours=5)
    house.cycle(timedelta(minutes=5), backup_at=before)
    house.start(NEW, after=timedelta(minutes=30))
    house.cycle(timedelta(minutes=6), backup_at=house.boot - timedelta(minutes=10))
    assert house.watch.comparison().backup_at == house.boot - timedelta(minutes=10)
    house.cycle(timedelta(hours=9), backup_at=house.boot + timedelta(hours=8))
    assert house.watch.comparison().backup_at == before


@pytest.mark.parametrize(
    "stored",
    [
        [],
        {},
        {"picture": {"versions": [], "missing": {}, "at": None, "backup_at": None}, "update": None},
        {
            "picture": {
                "versions": {},
                "missing": {"2026-13-01": ["x"]},
                "at": None,
                "backup_at": None,
            },
            "update": None,
        },
        {
            "picture": {
                "versions": {},
                "missing": {},
                "at": "2026-12-01T08:00:00",
                "backup_at": None,
            },
            "update": None,
        },
    ],
)
def test_a_damaged_file_starts_the_picture_anew(hass: HomeAssistant, stored: Any) -> None:
    watch = UpdateWatch(hass, "entry")
    watch.take(stored)
    assert watch.data() == UpdateWatch(hass, "entry").data()


async def test_the_file_is_read_back_as_it_was(house: House, hass: HomeAssistant) -> None:
    house.start(NEW)
    house.cycle(SETTLED, ["entity|robot", "entity|lamp"], backup_at=START)
    again = UpdateWatch(hass, "entry")
    again.take(house.watch.data())
    assert (again.picture, again.update) == (house.watch.picture, house.watch.update)
    await again.async_unreadable(OSError("broken"))
    assert not again.blocked

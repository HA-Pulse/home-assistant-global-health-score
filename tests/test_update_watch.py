"""The comparison before and after an update (v2.7, update_watch.py): what has been missing since, and nothing else."""

from __future__ import annotations

from collections.abc import Iterable
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import CoreState, HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers import issue_registry as ir
from pytest_homeassistant.common import MockConfigEntry

from custom_components.haghs.system import System
from custom_components.haghs.update_watch import CORE, Gone, Seen, UpdateWatch

START = datetime(2026, 12, 1, 8, tzinfo=UTC)
GRACE = timedelta(hours=1)
SETTLED = GRACE + timedelta(minutes=10)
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
        gone: dict[str, Gone] | None = None,
        counted: Iterable[str] | None = None,
        backup_at: datetime | None = None,
    ) -> None:
        """One cycle. What is missing is gone and counts as well, unless ``gone`` and ``counted`` say something else."""
        self.now += after
        keys = frozenset(missing)
        if gone is None:
            gone = {key: Gone(frozenset({"mqtt"})) for key in keys}
        seen = Seen(keys, gone, frozenset(keys if counted is None else counted))
        self.watch.follow(self.now, self.boot, GRACE, seen, backup_at)
        self.stored = self.watch.data()

    def look(self, missing: Iterable[str] = (), gone: dict[str, Gone] | None = None) -> None:
        """The first look after a start, then everything has had its time."""
        self.cycle(timedelta(minutes=1), missing, gone)
        self.cycle(SETTLED, missing, gone)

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
    house.look(["entity|lamp", "entity|robot"])
    assert house.watch.comparison() is None


def test_what_was_fine_before_and_is_gone_since_is_listed(house: House) -> None:
    """Nothing is named before everything had its time to come back."""
    house.start(NEW)
    house.cycle(timedelta(minutes=1), ["entity|lamp", "entity|blind", "entity|robot"])
    house.cycle(timedelta(minutes=60), ["entity|lamp", "entity|robot"])
    comparison = house.watch.comparison()
    assert comparison is not None
    assert comparison.versions == {CORE: ("2026.11.4", "2026.12.3")}
    assert (house.found(), comparison.settled) == ((), False)
    assert comparison.settled_from == house.boot + SETTLED
    house.cycle(timedelta(minutes=9), ["entity|lamp", "entity|robot"])
    comparison = house.watch.comparison()
    assert comparison is not None
    assert (comparison.entities, comparison.settled) == (("robot",), True)


def test_what_answers_once_is_taken_off_for_good(house: House) -> None:
    house.start(NEW)
    house.cycle(timedelta(minutes=1), ["entity|robot"])
    house.cycle(timedelta(minutes=6))
    house.cycle(SETTLED, ["entity|robot"])
    assert house.found() == ()


def test_unknown_is_an_answer_where_it_is_normal(house: House) -> None:
    """A button was unavailable for a moment and says `unknown` again. Days later its device has no power."""
    house.start(NEW)
    house.cycle(timedelta(minutes=1), ["entity|button"])
    house.cycle(timedelta(minutes=1), ["entity|button"], gone={}, counted=())
    house.cycle(SETTLED, ["entity|button"])
    assert house.found() == ()


def test_what_goes_later_did_not_go_with_the_update(house: House) -> None:
    """Neither in the same run nor when Home Assistant restarts afterwards."""
    house.start(NEW)
    house.cycle(timedelta(minutes=1))
    house.cycle(timedelta(minutes=20), ["entity|tablet"])
    house.start(NEW)
    house.look(["entity|tablet"])
    assert house.found() == ()


def test_what_is_new_since_the_update_was_never_fine(house: House) -> None:
    house.start(NEW)
    domains = frozenset({"mqtt"})
    gone = {
        "entity|new": Gone(domains, house.boot),
        "entity|robot": Gone(domains, START - timedelta(days=300)),
    }
    house.look(gone, gone)
    assert house.found() == ("robot",)


def test_what_does_not_count_is_not_shown(house: House) -> None:
    """Ignored after the update: it stays known, the panel says nothing."""
    house.start(NEW)
    house.look(["entity|robot"])
    house.cycle(timedelta(minutes=6), ["entity|robot"], counted=())
    assert house.found() == ()
    house.cycle(timedelta(minutes=6), ["entity|robot"])
    assert house.found() == ("robot",)


def test_a_custom_integration_is_asked_only_for_its_own(house: House) -> None:
    house.start(OLD | {"hacs": "2.1"})
    gone = {
        "entity|robot": Gone(frozenset({"roborock"})),
        "entry|store": Gone(frozenset({"hacs"})),
        "repair|roborock/old": Gone(frozenset({"roborock"})),
        "repair|hacs/old": Gone(frozenset({"hacs"})),
    }
    house.look(gone, gone)
    assert house.found() == ("store", "hacs/old")


def test_a_repair_comes_up_within_the_first_hour(house: House) -> None:
    house.start(NEW)
    house.cycle(timedelta(minutes=1))
    house.cycle(timedelta(minutes=58), ["repair|mqtt/old_option"])
    house.cycle(timedelta(minutes=30), ["repair|mqtt/old_option", "repair|zha/later"])
    assert house.found() == ("mqtt/old_option",)
    # After another restart it takes its time again, and is no less there.
    house.start(NEW)
    house.cycle(timedelta(minutes=1))
    house.cycle(SETTLED, ["repair|mqtt/old_option"])
    assert house.found() == ("mqtt/old_option",)
    house.cycle(timedelta(minutes=1))
    house.cycle(timedelta(minutes=1), ["repair|mqtt/old_option"])
    assert house.found() == ()


def test_the_start_itself_is_no_outage(house: House) -> None:
    """Nearly everything is unavailable for a moment after a start. The next update must not take that for old."""
    house.start(OLD)
    house.cycle(timedelta(minutes=1), ["entity|lamp", "entity|robot", "entity|door"])
    house.start(NEW)
    house.look(["entity|robot"])
    assert house.found() == ("robot",)


def test_what_looks_the_same_after_every_start_is_no_news(house: House) -> None:
    """A lamp says nothing until somebody uses it, and Home Assistant restarts only for its updates."""
    house.start(OLD)
    house.cycle(timedelta(minutes=11), ["entity|bulb"])
    house.cycle(timedelta(minutes=5))
    house.cycle(timedelta(days=30))
    house.start(NEW)
    house.look(["entity|bulb", "entity|robot"])
    assert house.found() == ("robot",)


def test_a_picture_without_what_was_missing_is_none(hass: HomeAssistant) -> None:
    """HAGHS has just been installed, and the update follows right away: nobody knows what was missing before."""
    house = House(hass)
    house.cycle(timedelta(minutes=2), ["entity|lamp"])
    house.start(NEW)
    house.look(["entity|lamp"])
    assert house.watch.comparison() is None


def test_a_picture_that_is_too_old_is_none(house: House) -> None:
    house.start(NEW, after=timedelta(days=8))
    house.look(["entity|robot"])
    assert house.watch.comparison() is None


async def test_switched_on_after_the_start_it_cannot_tell(
    house: House, hass: HomeAssistant, monkeypatch: pytest.MonkeyPatch
) -> None:
    """HAGHS was disabled, Home Assistant was updated, and days later HAGHS is enabled again."""

    async def versions(_hass: HomeAssistant) -> dict[str, str]:
        return NEW

    monkeypatch.setattr("custom_components.haghs.update_watch.async_versions", versions)
    for state, found in ((CoreState.running, None), (CoreState.starting, ("robot",))):
        kept = house.stored
        house.start({}, after=timedelta(days=1))
        hass.set_state(state)
        await house.watch.async_versions()
        house.look(["entity|robot"])
        assert house.found() == found
        house.stored = kept


def test_two_updates_in_a_week_are_one(house: House) -> None:
    """The first one broke the robot, then the door lost its battery and the heater its power for an hour, then came an
    update of a custom integration."""
    house.start(NEW)
    first = house.boot
    house.look(["entity|robot"])
    house.cycle(timedelta(days=1), ["entity|robot", "entity|door"])
    house.start({CORE: "2026.12.3", "hacs": "2.1"})
    gone = {f"entity|{name}": Gone(frozenset({"mqtt"})) for name in ("robot", "door", "heater")}
    gone["entity|store"] = Gone(frozenset({"hacs"}))
    house.look(gone, gone)
    comparison = house.watch.comparison()
    assert comparison is not None
    assert comparison.versions == {CORE: ("2026.11.4", "2026.12.3"), "hacs": ("2.0", "2.1")}
    assert (comparison.first_at, comparison.at) == (first, house.boot)
    assert house.found() == ("robot", "store")


def test_back_at_the_old_version_there_is_nothing_to_compare(house: House) -> None:
    house.start(NEW)
    house.look(["entity|robot"])
    house.start(OLD)
    house.look(["entity|robot"])
    assert house.watch.comparison() is None


@pytest.mark.parametrize(("missing", "days"), [((), 1), (("entity|robot",), 7)])
def test_it_ends_by_itself(house: House, missing: tuple[str, ...], days: int) -> None:
    house.start(NEW)
    house.look(missing)
    house.cycle(timedelta(days=days) - SETTLED - timedelta(minutes=1), missing)
    assert house.watch.comparison() is not None
    house.cycle(timedelta(minutes=1), missing)
    assert house.watch.comparison() is None


def test_a_restart_in_the_middle_goes_on(house: House) -> None:
    """What is still gone counts only after its grace period: until then HAGHS says neither yes nor no."""
    house.start(NEW)
    house.look(["entity|robot"])
    house.cycle(timedelta(days=2), ["entity|robot"])
    house.start(NEW)
    house.cycle(timedelta(minutes=1), ["entity|robot", "entity|heater"], counted=())
    comparison = house.watch.comparison()
    assert comparison is not None
    assert (comparison.settled, house.found()) == (False, ())
    house.cycle(timedelta(minutes=5), ["entity|robot", "entity|heater"])
    assert house.found() == ("robot",)


def test_the_last_backup_before_the_update(house: House) -> None:
    """The one made with the update is known only after the restart. A later one holds what the update broke, also when
    another update follows."""
    before = house.now - timedelta(hours=5)
    house.cycle(timedelta(minutes=5), backup_at=before)
    house.start(NEW, after=timedelta(minutes=30))
    with_it = house.boot - timedelta(minutes=10)
    for made, shown in ((with_it, with_it), (house.boot + timedelta(hours=8), before)):
        house.cycle(timedelta(hours=1), ["entity|robot"], backup_at=made)
        assert house.watch.comparison().backup_at == shown
    house.start(NEW | {"hacs": "2.1"}, after=timedelta(hours=10))
    house.cycle(timedelta(minutes=1), ["entity|robot"], backup_at=house.boot)
    assert house.watch.comparison().backup_at == before


async def test_what_one_moment_says(hass: HomeAssistant) -> None:
    """The memory is wide, the comparison narrow: `unknown` is normal for a button, and the Supervisor raises its repairs
    anew at each start."""
    owner = MockConfigEntry(domain="zha", entry_id="stick")
    owner.add_to_hass(hass)
    owner.mock_state(hass, ConfigEntryState.SETUP_RETRY)
    registry = er.async_get(hass)
    ids = {}
    for name, state in (
        ("light.off", "unavailable"),
        ("light.fine", "on"),
        ("button.idle", "unknown"),
        ("sensor.stateless", None),
        ("sensor.disabled", None),
        ("update.offer", "unavailable"),
    ):
        domain, object_id = name.split(".")
        entry = registry.async_get_or_create(
            domain,
            "zha_toolkit",
            object_id,
            suggested_object_id=object_id,
            config_entry=owner,
            disabled_by=er.RegistryEntryDisabler.USER if object_id == "disabled" else None,
        )
        ids[object_id] = f"entity|{entry.id}"
        if state is not None:
            hass.states.async_set(name, state)
    for domain in ("mqtt", "hassio"):
        ir.async_create_issue(
            hass,
            domain,
            "old",
            is_fixable=False,
            severity=ir.IssueSeverity.WARNING,
            translation_key="old",
        )
    seen = Seen.of(System.of(hass), ["light.off", "light.unregistered"], ["stick"], ["mqtt/old"])
    gone = {ids["off"], ids["stateless"], "entry|stick", "repair|mqtt/old"}
    assert set(seen.gone) == gone
    assert seen.missing == gone | {ids["idle"]}
    assert seen.counted == {ids["off"], "entry|stick", "repair|mqtt/old"}
    assert seen.gone[ids["off"]].domains == {"zha", "zha_toolkit"}
    assert seen.gone[ids["off"]].added is not None


@pytest.mark.parametrize(
    "stored",
    [
        [],
        {},
        {
            "picture": {
                "versions": [],
                "missing": {},
                "after_start": [],
                "at": None,
                "backup_at": None,
            },
            "update": None,
        },
        {
            "picture": {
                "versions": {},
                "missing": {"2026-13-01": ["x"]},
                "after_start": [],
                "at": None,
                "backup_at": None,
            },
            "update": None,
        },
        {
            "picture": {
                "versions": {},
                "missing": {},
                "after_start": [],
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
    assert house.watch.update is not None
    again = UpdateWatch(hass, "entry")
    again.take(house.watch.data())
    assert (again.picture, again.update) == (house.watch.picture, house.watch.update)
    await again.async_unreadable(OSError("broken"))
    assert not again.blocked

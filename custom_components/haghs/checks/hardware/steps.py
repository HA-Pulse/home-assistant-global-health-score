"""What a load costs its component, in points of 100, and when free disk space is low.

Waiting time (PSI) and usage (sensors) are different scales: a processor that is 25 % busy is normal, one whose tasks
wait 5 % of the time slows automations down.
"""

from __future__ import annotations

GB = 1024**3
# On these the free space counts in GB, on an SSD in percent.
SMALL_STORAGE = ("sd-card", "emmc")
_MOST = 80


def _steps(value: float | None, limits: tuple[int, int, int, int]) -> int:
    """0, 10, 25 or 50 points up to each limit, 80 beyond."""
    if value is None:
        return 0
    for limit, cost in zip(limits, (0, 10, 25, 50), strict=True):
        if value <= limit:
            return cost
    return _MOST


def cpu(value: float | None, psi: bool) -> int:
    return _steps(value, (5, 15, 30, 50) if psi else (25, 40, 60, 80))


def io(value: float | None) -> int:
    """Waiting for the disk slows down the recorder, automations and restarts. There is no sensor for it."""
    return _steps(value, (5, 15, 30, 50))


def memory(value: float | None, psi: bool) -> int:
    """Waiting for memory is worse than waiting for the processor: Linux may end programs next. In use, 60 to 70 % are
    normal for Home Assistant with its Supervisor, so usage costs from 70 % on, rising evenly."""
    if psi:
        return _steps(value, (5, 10, 25, 40))
    if value is None or value < 70:
        return 0
    if value < 80:
        return int((value - 70) * 3.33)
    if value < 90:
        return int(33 + (value - 80) * 3.37)
    return _MOST


def disk_score(free: int, total: int, storage: str) -> float:
    if storage in SMALL_STORAGE:
        return 0.0 if free < 3 * GB else 50.0 if free < 5 * GB else 100.0
    percent = _free_percent(free, total)
    return max(0.0, percent * 10) if percent < 10 else 100.0


def disk_low(free: int, total: int, storage: str) -> bool:
    if total <= 0:
        return False
    if storage in SMALL_STORAGE:
        return free < 5 * GB
    return storage == "ssd" and _free_percent(free, total) < 10


def _free_percent(free: int, total: int) -> float:
    return free / total * 100 if total > 0 else 100.0

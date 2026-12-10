"""Score formulas shared by the coordinator (pure functions, no Home Assistant imports)."""

from __future__ import annotations


def global_score(hardware: float, application: int) -> int:
    """Global score: 40 % hardware plus 60 % application, rounded down to a whole point, kept within 0..100.

    Computed as ``(hardware * 4 + application * 6) // 10``. The older form ``floor(hardware * 0.4 + application * 0.6)``
    could lose a point: 0.4 and 0.6 have no exact binary value, so the sum of two whole-number parts could land just
    below the whole number (hardware 3, application 48 gave 29.999… and so 29 instead of 30). Multiplying by 4 and 6
    keeps those parts exact (for every hardware value the components produce, the result equals exact arithmetic).
    """
    return max(0, min(100, int((hardware * 4 + application * 6) // 10)))

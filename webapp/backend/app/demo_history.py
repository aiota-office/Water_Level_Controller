"""Made-up but realistic history for one controller: the tank level every few minutes and the motor's runs, with a
household's daily pattern (busy mornings and evenings, quiet nights). Used by seed_demo.py and the tests, so the
forecast and pump health have something to learn from. `wear` makes the pump fill slower and slower, as a worn
pump does."""
from __future__ import annotations

import math
import random
from datetime import datetime, timedelta

from sqlalchemy.orm import Session

from .models import MotorEvent, Reading, utcnow

# % of the overhead tank used per hour, for each hour of the day (India time)
DAY_USE = [0.3, 0.2, 0.2, 0.2, 0.3, 1.5, 6.0, 9.0, 7.0, 3.5, 2.0, 2.0,
           2.5, 2.0, 1.5, 1.5, 2.0, 3.0, 5.0, 7.5, 6.0, 3.0, 1.2, 0.6]


def make_history(db: Session, controller_id: str, overhead_id: str, ground_id: str | None = None, days: int = 21,
                 now: datetime | None = None, step_min: int = 5, wear: bool | float = True, low: float = 30, high: float = 95,
                 seed: int = 7) -> dict:
    """Write `days` of readings and motor runs ending at `now`. Returns what it made."""
    rnd = random.Random(seed)
    worn = 0.45 if wear is True else float(wear or 0)        # how much slower the pump is at the end (0.45 = 45 %)
    now = now or utcnow()
    t = now - timedelta(days=days)
    level, on, runs, n = 70.0, False, 0, 0
    while t < now - timedelta(minutes=step_min):
        frac = (t - (now - timedelta(days=days))) / timedelta(days=days)      # 0 at the start, 1 now
        fill = 2.2 * (1 - worn * frac)                                       # % per minute while the motor runs
        hour = int(((t.hour + 5.5) % 24))
        use = DAY_USE[hour] * rnd.uniform(0.7, 1.3) * step_min / 60
        level += (fill * step_min if on else 0) - use
        if not on and level < low:
            on = True
            runs += 1
            db.add(MotorEvent(controller_id=controller_id, motor_on=True, mode="AUTO", reason="overhead low", ts=t))
        elif on and level >= high:
            on = False
            level = min(level, 100.0)
            db.add(MotorEvent(controller_id=controller_id, motor_on=False, mode="AUTO", reason="tank full", ts=t))
        level = max(0.0, min(100.0, level))
        db.add(Reading(controller_id=controller_id, sensor_id=overhead_id, tank_type="O", level=round(level + rnd.uniform(-0.3, 0.3), 1),
                       distance_mm=900, rssi=-60, ts=t))
        if ground_id and n % 3 == 0:
            g = 70 + 15 * math.sin(t.timestamp() / 40000)
            db.add(Reading(controller_id=controller_id, sensor_id=ground_id, tank_type="G", level=round(g, 1), distance_mm=500, rssi=-55, ts=t))
        n += 1
        t += timedelta(minutes=step_min)
    if on:
        db.add(MotorEvent(controller_id=controller_id, motor_on=False, mode="AUTO", reason="tank full", ts=t))
    db.commit()
    return {"readings": n, "runs": runs, "level": round(level, 1)}

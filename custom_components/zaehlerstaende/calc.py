"""Rechenkern für die Sensoren. Entspricht frontend/logic.js.

Zeitpunkte sind Tagesnummern seit 1970. Eine Ablesung gilt für den Beginn ihres
Tages, ein Zeitraum [a, b) enthält den Tag b nicht mehr. Zwischen zwei Ablesungen
wird der Verbrauch gleichmäßig verteilt.
"""

from __future__ import annotations

from bisect import bisect_right
from calendar import monthrange
from collections.abc import Callable
from datetime import date, timedelta
import math
from typing import Any

type Record = dict[str, Any]

EPOCH = date(1970, 1, 1).toordinal()
FAR = 10**9


def num(value: Any) -> float:
    """Zahl oder 0, damit ein kaputter Eintrag keinen Sensor lahmlegt."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return 0
    return value if math.isfinite(value) else 0


def day(value: Any) -> int | None:
    """Tagesnummer eines ISO-Datums."""
    try:
        return date.fromisoformat(str(value)[:10]).toordinal() - EPOCH
    except ValueError:
        return None


def iso(number: int) -> str:
    """ISO-Datum einer Tagesnummer."""
    return date.fromordinal(number + EPOCH).isoformat()


def add_year(number: int, years: int = 1) -> int:
    """Jahre addieren; aus dem 29. Februar wird der 1. März."""
    when = date.fromordinal(number + EPOCH)
    try:
        moved = when.replace(year=when.year + years)
    except ValueError:
        moved = date(when.year + years, 3, 1)
    return moved.toordinal() - EPOCH


def billing_start(meter: Record, at: int) -> int:
    """Beginn des Abrechnungsjahres, in dem der Tag liegt."""
    month = max(1, min(12, int(num(meter.get("abrM")) or 1)))
    dom = max(1, min(28, int(num(meter.get("abrT")) or 1)))
    year = date.fromordinal(at + EPOCH).year
    start = date(year, month, dom).toordinal() - EPOCH
    return date(year - 1, month, dom).toordinal() - EPOCH if start > at else start


class Calc:
    """Verbrauch und Kosten eines Zählers."""

    def __init__(
        self,
        meter: Record,
        readings: list[Record],
        tariffs: list[Record],
        parts: list[tuple[Calc, float]] | None = None,
    ) -> None:
        """Ablesungen zu einer fortlaufenden Kurve aufsummieren."""
        self.meter = meter
        self.virtual = bool(meter.get("virt"))
        self.sensor = meter.get("typ") == "sensor" and not self.virtual
        self.factor = num(meter.get("faktor")) if num(meter.get("faktor")) > 0 else 1.0
        self.tariffs = sorted(
            (t for t in tariffs if day(t.get("ab")) is not None), key=lambda t: t["ab"]
        )
        self.rows: list[Record] = []
        self.parts = parts or []
        self.start: int | None = None
        self.end: int | None = None
        self._days: list[int] = []
        self._ht: list[float] = []
        self._nt: list[float] = []
        if self.virtual:
            self._load_virtual()
        else:
            self.rows = sorted(
                (r for r in readings if day(r.get("d")) is not None),
                key=lambda r: (r["d"], str(r.get("at") or "")),
            )
            self._load()

    def _load_virtual(self) -> None:
        spans = [(part.start, part.end) for part, _ in self.parts]
        if not spans or any(start is None for start, _ in spans):
            return
        start = max(s for s, _ in spans if s is not None)
        end = min(e for _, e in spans if e is not None)
        if end > start:
            self.start, self.end = start, end

    def _load(self) -> None:
        if not self.rows:
            return
        sign = -1 if self.meter.get("dir") == "ab" else 1
        two = bool(self.meter.get("ht"))
        ht = nt = 0.0
        last: Record | None = None
        for row in self.rows:
            if last is not None and not self.sensor:
                now1, now2 = num(row.get("s")), num(row.get("s2"))
                old1, old2 = num(last.get("s")), num(last.get("s2"))
                if row.get("w"):
                    end1 = old1 if row.get("a1") is None else num(row["a1"])
                    end2 = old2 if row.get("a2") is None else num(row["a2"])
                    diff1 = end1 - old1 + now1 - num(row.get("n1"))
                    diff2 = end2 - old2 + now2 - num(row.get("n2"))
                else:
                    diff1, diff2 = now1 - old1, now2 - old2
                ht += sign * diff1
                nt += sign * diff2 if two else 0
            number = day(row["d"])
            assert number is not None
            self._days.append(number)
            self._ht.append(ht)
            self._nt.append(nt)
            last = row
        self.start, self.end = self._days[0], self._days[-1]

    @property
    def days(self) -> list[int]:
        """Tagesnummer jeder Ablesung."""
        return self._days

    def curve(self, register: int) -> list[float]:
        """Fortlaufender Verbrauch je Ablesung, 0 = Hochtarif, 1 = Niedertarif."""
        return self._nt if register else self._ht

    @property
    def last(self) -> Record | None:
        """Letzte Ablesung."""
        return self.rows[-1] if self.rows else None

    def _cum(self, at: int, curve: list[float]) -> float:
        i = bisect_right(self._days, at)
        if i == 0:
            return curve[0]
        if i == len(self._days):
            return curve[-1]
        d0, d1 = self._days[i - 1], self._days[i]
        return curve[i - 1] + (curve[i] - curve[i - 1]) * (at - d0) / (d1 - d0)

    def cons(self, a: int, b: int) -> tuple[float, float, int, int] | None:
        """Verbrauch HT und NT in [a, b), bei Messwerten der Durchschnitt."""
        if self.sensor:
            found = [
                num(r.get("s")) for r, n in zip(self.rows, self._days, strict=True) if a <= n < b
            ]
            return (sum(found) / len(found), 0.0, a, b) if found else None
        if self.start is None or self.end is None:
            return None
        x, y = max(a, self.start), min(b, self.end)
        if y <= x:
            return None
        if self.virtual:
            total = 0.0
            for part, factor in self.parts:
                if used := part.cons(x, y):
                    total += factor * (used[0] + used[1])
            return total, 0.0, x, y
        return (
            self._cum(y, self._ht) - self._cum(x, self._ht),
            self._cum(y, self._nt) - self._cum(x, self._nt),
            x,
            y,
        )

    def total(self, a: int, b: int) -> float | None:
        """Gesamtverbrauch in [a, b)."""
        found = self.cons(a, b)
        return found[0] + found[1] if found else None

    def rate(self, days: int = 365) -> float | None:
        """Durchschnitt pro Tag über die letzten Tage mit Daten."""
        if self.sensor or self.start is None or self.end is None:
            return None
        x = max(self.start, self.end - days)
        if self.end - x < 1:
            return None
        total = self.total(x, self.end)
        return None if total is None else total / (self.end - x)

    def tariff_at(self, at: int) -> Record | None:
        """Tarif, der an einem Tag gilt."""
        found = self.tariffs[0] if self.tariffs else None
        for tariff in self.tariffs:
            if (day(tariff["ab"]) or 0) <= at:
                found = tariff
        return found

    def segments(self, a: int, b: int) -> list[tuple[Record, int, int]]:
        """Zeitraum nach Tarifen aufgeteilt."""
        out = []
        for i, tariff in enumerate(self.tariffs):
            lo = -FAR if i == 0 else day(tariff["ab"]) or 0
            hi = day(self.tariffs[i + 1]["ab"]) or 0 if i + 1 < len(self.tariffs) else FAR
            x, y = max(a, lo), min(b, hi)
            if y > x:
                out.append((tariff, x, y))
        return out

    def costs(self, a: int, b: int) -> float | None:
        """Kosten oder Vergütung, nur für Tage mit Daten."""
        if not self.tariffs or self.sensor:
            return None
        total, found = 0.0, False
        for tariff, x, y in self.segments(a, b):
            if not (part := self.cons(x, y)):
                continue
            found = True
            p1 = num(tariff.get("p"))
            p2 = p1 if tariff.get("p2") is None else num(tariff["p2"])
            total += (part[0] * p1 + part[1] * p2) * self.factor
            total += num(tariff.get("g")) * 12 / 365.25 * (part[3] - part[2])
        return total if found else None

    def advance(self, a: int, b: int) -> float:
        """Abschläge im Zeitraum, tageweise verteilt."""
        return sum(
            num(t.get("abschlag")) * 12 / 365.25 * (y - x) for t, x, y in self.segments(a, b)
        )

    def billing(self, today: int) -> dict[str, float] | None:
        """Laufendes Abrechnungsjahr mit Hochrechnung."""
        if not self.tariffs or self.start is None or self.end is None or self.sensor:
            return None
        s = billing_start(self.meter, today)
        e = add_year(s)
        covered = max(0, min(self.end, e) - max(self.start, s))
        rest = max(0, e - s - covered)
        rate = self.rate() or 0.0
        tariff = self.tariff_at(self.end)
        assert tariff
        share = 0.0
        if (r := self.cons(self.end - 365, self.end)) and r[0] + r[1] > 0:
            share = r[1] / (r[0] + r[1])
        p1 = num(tariff.get("p"))
        p2 = p1 if tariff.get("p2") is None else num(tariff["p2"])
        price = p1 * (1 - share) + p2 * share
        return {
            "start": s,
            "end": e,
            "costs": (self.costs(s, e) or 0.0)
            + rate * rest * self.factor * price
            + num(tariff.get("g")) * 12 / 365.25 * rest,
            "usage": (self.total(s, e) or 0.0) + rate * rest,
            "advance": self.advance(s, e),
        }


def build(
    meter_id: str,
    meters: dict[str, Record],
    of: Callable[[str, str], list[Record]],
) -> Calc | None:
    """Rechner für einen Zähler samt Quellzählern eines virtuellen Zählers."""
    if (meter := meters.get(meter_id)) is None:
        return None
    parts: list[tuple[Calc, float]] = []
    if meter.get("virt"):
        for item in meter.get("parts") or []:
            source = meters.get(item.get("m")) if isinstance(item, dict) else None
            if source is None or source.get("virt"):
                continue
            calc = Calc(source, of("readings", item["m"]), [])
            parts.append((calc, num(item.get("f"))))
    readings = [] if meter.get("virt") else of("readings", meter_id)
    return Calc(meter, readings, of("tariffs", meter_id), parts)


def _month_day(meter: Record) -> int:
    """Tag im Monat für die Erinnerung; 31 steht für den Monatsletzten."""
    kind = meter.get("erin")
    if kind == "monatL":
        return 31
    if kind == "monatT":
        return max(1, min(31, int(num(meter.get("erinT")) or 1)))
    if kind == "jahr":
        return max(1, min(28, int(num(meter.get("abrT")) or 1)))
    return 1


def occurrence(meter: Record, today: date, after: bool = False) -> date | None:
    """Letzter Erinnerungstag bis heute oder, mit `after`, der erste danach."""
    kind = meter.get("erin")
    if kind == "woche":
        back = (today.weekday() - int(num(meter.get("erinW")))) % 7
        return today + timedelta(days=(7 if after else 0) - back)
    months: tuple[int, ...]
    if kind in ("monat1", "monatL", "monatT"):
        months = tuple(range(1, 13))
    elif kind == "quartal":
        months = (1, 4, 7, 10)
    elif kind == "jahr":
        months = (max(1, min(12, int(num(meter.get("abrM")) or 1))),)
    else:
        return None
    wanted, index = _month_day(meter), today.year * 12 + today.month - 1
    for step in range(13):
        year, month = divmod(index + (step if after else -step), 12)
        if month + 1 not in months:
            continue
        found = date(year, month + 1, min(wanted, monthrange(year, month + 1)[1]))
        if (found > today) if after else (found <= today):
            return found
    return None


def due(meter: Record, rows: list[Record], today: date) -> date | None:
    """Tag der nächsten Ablesung von Hand; None ohne Erinnerung."""
    if not meter.get("aktiv", True) or meter.get("virt"):
        return None
    automatic = bool(meter.get("entity") and meter.get("auto"))
    # Bei automatisch abgelesenen Zählern erinnert die App an die Kontrolle von Hand
    days = [str(r["d"])[:10] for r in rows if r.get("d") and not (automatic and r.get("auto"))]
    last = date.fromisoformat(max(days)) if days else None
    kind = meter.get("erin")
    if kind is None or kind == "tage":
        interval = int(num(meter.get("intervall")))
        if interval <= 0 or (kind is None and automatic):
            return None
        return last + timedelta(days=interval) if last else today
    if (missed := occurrence(meter, today)) is None:
        return None
    since = day(meter.get("erinAb"))
    if (since is None or missed.toordinal() - EPOCH >= since) and (last is None or last < missed):
        return missed
    return occurrence(meter, today, after=True)

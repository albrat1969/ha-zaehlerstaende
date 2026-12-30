"""Verlauf der Sensoren: Korrekturfaktor berechnen und frühere Stände übernehmen."""

from __future__ import annotations

import asyncio
from datetime import date, datetime, timedelta
import logging
import math
from typing import Any
import uuid

from homeassistant.components.recorder import get_instance
from homeassistant.components.recorder.history import state_changes_during_period
from homeassistant.components.recorder.statistics import statistics_during_period
from homeassistant.const import UnitOfEnergy, UnitOfVolume
from homeassistant.core import CALLBACK_TYPE, HomeAssistant, callback
from homeassistant.util import dt as dt_util

from .auto import UNITS, convert, unit_of
from .book import Book
from .calc import EPOCH, Calc, build, day, iso, num

_LOGGER = logging.getLogger(__name__)

# Feld des Sensors, des Abgleichs, des Faktors, des Stands und des Sensorwerts dazu
REGISTERS = (("entity", "off", "fak", "s", "sv"), ("entity2", "off2", "fak2", "s2", "sv2"))
SPAN_EXACT, SPAN_ESTIMATED = 30, 90  # Tage, ab denen der Faktor verlässlich ist
PLAUSIBLE = (0.8, 1.25)

type Curve = dict[int, float]


async def async_rows(
    hass: HomeAssistant, entity: str, start: datetime, period: str, kind: str
) -> list[tuple[datetime, float]]:
    """Langzeitstatistik eines Sensors, Energie in kWh und Volumen in m³."""
    if "recorder" not in hass.config.components:
        return []
    found = await get_instance(hass).async_add_executor_job(
        lambda: statistics_during_period(
            hass,
            dt_util.as_utc(start),
            None,
            {entity},
            period,
            {"energy": UnitOfEnergy.KILO_WATT_HOUR, "volume": UnitOfVolume.CUBIC_METERS},
            {kind},
        )
    )
    return [
        (dt_util.as_local(dt_util.utc_from_timestamp(row["start"])), float(row[kind]))
        for row in found.get(entity, [])
        if row.get(kind) is not None
    ]


def _scale(hass: HomeAssistant, entity: str, meter: dict[str, Any]) -> float | None:
    """Umrechnung der Statistik in die Einheit des Zählers."""
    state = hass.states.get(entity)
    source = state.attributes.get("unit_of_measurement") if state else None
    if source in UNITS:
        source = "kWh" if UNITS[source][0] == "energy" else "m³"
    return convert(1.0, source, unit_of(meter))


async def async_curve(hass: HomeAssistant, entity: str, meter: dict[str, Any]) -> Curve:
    """Sensorstand am Ende jedes Tages, in der Einheit des Zählers."""
    if (scale := _scale(hass, entity, meter)) is None:
        return {}
    start = dt_util.start_of_local_day() - timedelta(days=3660)
    rows = await async_rows(hass, entity, start, "day", "state")
    return {when.date().toordinal() - EPOCH: value * scale for when, value in rows}


def _at(curve: Curve, row: dict[str, Any], number: int) -> float | None:
    """Geschätzter Sensorstand zum Zeitpunkt einer Ablesung, ohne Uhrzeit zu Mittag."""
    if number - 1 not in curve or number not in curve:
        return None
    part = 0.5
    when = dt_util.parse_datetime(str(row.get("at") or ""))
    if when and when.date().isoformat() == row["d"][:10]:
        part = (when.hour * 60 + when.minute) / 1440
    return curve[number - 1] + (curve[number] - curve[number - 1]) * part


def _slope(points: list[tuple[float, float]]) -> float | None:
    """Steigung der Ausgleichsgeraden durch alle Ablesungen."""
    mx = sum(x for x, _ in points) / len(points)
    my = sum(y for _, y in points) / len(points)
    width = sum((x - mx) ** 2 for x, _ in points)
    return sum((x - mx) * (y - my) for x, y in points) / width if width > 0 else None


def fit(
    calc: Calc, curve: Curve, register: int, entity: str, factor: float | None
) -> dict[str, Any] | None:
    """Faktor und Abgleich aus den Ablesungen von Hand.

    `factor` ist der bisherige oder selbst festgelegte Faktor. Er gilt weiter, wenn
    der Zeitraum für eine Berechnung noch zu kurz ist.
    """
    _, _, _, stand, seen = REGISTERS[register]
    use = calc.curve(register)
    points: list[tuple[float, float]] = []
    marks: list[tuple[int, bool]] = []
    anchor: tuple[float, float] | None = None
    for row, number, used in zip(calc.rows, calc.days, use, strict=True):
        # Vom Sensor übernommene Stände sagen nichts über seine Abweichung
        if row.get("auto") or row.get("sug") or row.get(stand) is None:
            continue
        exact = row.get(seen) is not None and row.get("se") == entity
        x = num(row[seen]) if exact else _at(curve, row, number)
        if x is None:
            if row.get("w"):
                anchor = None  # nach einem Wechsel passt der alte Abgleich nicht mehr
            continue
        if points and x < points[-1][0]:
            # Der Sensor wurde zurückgesetzt, ältere Werte passen nicht mehr dazu
            points, marks = [], []
        points.append((x, used))
        marks.append((number, exact))
        anchor = (x, num(row[stand]))
    if not points or anchor is None:
        return None
    span = marks[-1][0] - marks[0][0]
    needed = SPAN_EXACT if marks[0][1] and marks[-1][1] else SPAN_ESTIMATED
    found = None
    if factor is None or factor <= 0:
        factor = 1.0
    if calc.meter.get("dir") != "ab" and not calc.meter.get("fakFix") and span >= needed:
        found = _slope(points)
        if found is not None and PLAUSIBLE[0] <= found <= PLAUSIBLE[1]:
            factor = round(found, 5)
        else:
            _LOGGER.debug("Unplausibler Korrekturfaktor %s", found)
            found = None
    return {
        "fak": factor,
        "off": round(anchor[1] - factor * anchor[0], 4),
        "n": len(points) if found is not None else 0,
        "a": iso(marks[0][0]),
        "b": iso(marks[-1][0]),
    }


async def async_seen(
    hass: HomeAssistant, entity: str, row: dict[str, Any], meter: dict[str, Any]
) -> float | None:
    """Sensorwert zum Zeitpunkt einer Ablesung, solange der genaue Verlauf reicht."""
    when = dt_util.parse_datetime(str(row.get("at") or ""))
    if "recorder" not in hass.config.components or when is None:
        return None
    if when.date().isoformat() != row["d"][:10]:
        return None
    start = dt_util.as_utc(when.replace(tzinfo=when.tzinfo or dt_util.DEFAULT_TIME_ZONE))
    age = dt_util.utcnow() - start
    if not timedelta(minutes=-1) <= age <= timedelta(days=9):
        return None
    source = hass.states.get(entity)
    if age < timedelta(minutes=1):
        # Gerade erst abgelesen: der Verlauf ist noch nicht geschrieben
        states = [source] if source else []
    else:
        states = (
            await get_instance(hass).async_add_executor_job(
                lambda: state_changes_during_period(
                    hass,
                    start,
                    start + timedelta(minutes=1),
                    entity,
                    include_start_time_state=True,
                )
            )
        ).get(entity, [])
    unit = source.attributes.get("unit_of_measurement") if source else None
    for state in states:
        try:
            value = float(state.state)
        except ValueError:
            continue
        if math.isfinite(value):
            return convert(value, unit, unit_of(meter))
    return None


def corrected(
    meter: dict[str, Any], rows: list[dict[str, Any]], curve: Curve, register: int
) -> dict[str, float]:
    """Automatische Stände zwischen zwei Ablesungen von Hand nachträglich richtigstellen.

    Sie waren bis zur nächsten Ablesung nur geschätzt. Danach wird der Unterschied
    gleichmäßig nach dem Verlauf des Sensors verteilt. `rows` ist nach Zeit sortiert.
    """
    _, _, _, stand, seen = REGISTERS[register]

    def sensor(row: dict[str, Any]) -> float | None:
        if row.get(seen) is not None and row.get("se") == meter.get("entity"):
            return num(row[seen])
        number = day(row["d"])
        return None if number is None else _at(curve, row, number)

    out: dict[str, float] = {}
    left: tuple[float | None, float] | None = None
    between: list[dict[str, Any]] = []
    for row in rows:
        if row.get("auto"):
            between.append(row)
            continue
        if row.get("sug"):
            continue
        x, y = (None, 0.0) if row.get(stand) is None else (sensor(row), num(row[stand]))
        if left and x is not None and not row.get("w") and y >= left[1]:
            for item in between:
                at = sensor(item)
                if at is None or item.get("w"):
                    continue
                if left[0] is None:
                    # Sensorstand der vorigen Ablesung unbekannt: von der neuen zurückrechnen
                    value = y - (x - at) * (num(meter.get(REGISTERS[register][2])) or 1)
                elif x > left[0]:
                    value = left[1] + (y - left[1]) * (at - left[0]) / (x - left[0])
                else:
                    value = left[1]
                value = max(left[1], min(y, value))
                if abs(value - num(item.get(stand))) > 0.01:
                    out[item["id"]] = round(value, 4)
        left, between = None if row.get(stand) is None else (x, y), []
    return out


def _signature(meter: dict[str, Any]) -> tuple[Any, ...]:
    fixed = (meter.get("fak"), meter.get("fak2")) if meter.get("fakFix") else None
    return (
        *(meter.get(k) for k in ("entity", "entity2", "typ", "unit", "ht", "dir")),
        bool(meter.get("fakFix")),
        fixed,
    )


class Calibrator:
    """Hält Faktor und Abgleich nach jeder Ablesung von Hand aktuell."""

    def __init__(self, hass: HomeAssistant, book: Book) -> None:
        """Auf Änderungen hören; noch nie abgeglichene Zähler gleich vormerken."""
        self.hass, self.book = hass, book
        meters = book.data["meters"]
        self._known = {key: _signature(rec) for key, rec in meters.items()}
        self._todo = {key for key, rec in meters.items() if rec.get("entity") and not rec.get("cal")}
        self._lock = asyncio.Lock()
        self._unsub: CALLBACK_TYPE = book.async_listen(self._changed)

    @callback
    def stop(self) -> None:
        """Abmelden."""
        self._unsub()

    @callback
    def _changed(self, table: str, items: dict[str, Any]) -> None:
        meters = self.book.data["meters"]
        todo: set[str] = set()
        if table == "meters":
            for key, rec in items.items():
                if rec is None:
                    self._known.pop(key, None)
                elif self._known.get(key) != (now := _signature(rec)):
                    self._known[key] = now
                    todo.add(key)
        elif table == "readings":
            for rec in items.values():
                if rec is None:
                    # Bei einer Löschung steht nicht dabei, welcher Zähler betroffen ist
                    todo |= set(meters)
                elif not rec.get("auto"):
                    todo.add(str(rec.get("m")))
        todo = {key for key in todo if (meters.get(key) or {}).get("entity")}
        if todo:
            self._todo |= todo
            self.hass.async_create_task(self.async_run())

    async def async_run(self) -> None:
        """Alle vorgemerkten Zähler abgleichen."""
        async with self._lock:
            while self._todo:
                key = self._todo.pop()
                try:
                    await self._calibrate(key)
                except Exception:
                    _LOGGER.exception("Abgleich eines Zählers ist fehlgeschlagen")

    async def _calibrate(self, key: str) -> None:
        meter = self.book.data["meters"].get(key)
        if not meter or meter.get("virt") or meter.get("typ") == "sensor":
            return
        before = _signature(meter)
        found: dict[str, Any] = {}
        for i, (field, off, fak, _, _) in enumerate(REGISTERS):
            if not (entity := meter.get(field)) or (i and not meter.get("ht")):
                continue
            curve = await async_curve(self.hass, entity, meter)
            await self._remember(key, meter, entity, i)
            calc = build(key, self.book.data["meters"], self.book.of)
            if calc and (res := fit(calc, curve, i, meter["entity"], meter.get(fak))):
                found |= {off: res["off"], fak: res["fak"]}
                if not i:
                    found["cal"] = {k: res[k] for k in ("n", "a", "b")}
        # Inzwischen kann der Zähler geändert worden sein; dann ist er schon wieder vorgemerkt
        meter = self.book.data["meters"].get(key)
        if not meter or not found or _signature(meter) != before:
            return
        if any(meter.get(k) != v for k, v in found.items()):
            self.book.async_write("meters", {key: meter | found})
        if meter.get("dir") != "ab":
            await self._correct(key, meter | found)

    async def _remember(self, key: str, meter: dict[str, Any], entity: str, i: int) -> None:
        """Fehlende Sensorwerte zu Ablesungen von Hand aus dem Verlauf nachtragen."""
        seen = REGISTERS[i][4]
        table = self.book.data["readings"]
        for rid, row in list(table.items()):
            if row.get("m") != key or row.get("auto") or row.get("sug"):
                continue
            if row.get(seen) is not None and row.get("se") == meter["entity"]:
                continue
            value = await async_seen(self.hass, entity, row, meter)
            if value is not None and table.get(rid) == row:
                self.book.async_write("readings", {rid: row | {seen: value, "se": meter["entity"]}})

    async def _correct(self, key: str, meter: dict[str, Any]) -> None:
        new: dict[str, dict[str, Any]] = {}
        table = self.book.data["readings"]
        for i, (field, _, _, stand, _) in enumerate(REGISTERS):
            if not (entity := meter.get(field)) or (i and not meter.get("ht")):
                continue
            curve = await async_curve(self.hass, entity, meter)
            rows = sorted(
                (
                    row | {"id": rid}
                    for rid, row in table.items()
                    if row.get("m") == key and day(row.get("d")) is not None
                ),
                key=lambda r: (r["d"], str(r.get("at") or "")),
            )
            for rid, value in corrected(meter, rows, curve, i).items():
                new[rid] = new.get(rid, table[rid]) | {stand: value}
        if new:
            self.book.async_write("readings", new)


async def async_past(hass: HomeAssistant, book: Book, key: str) -> dict[str, dict[str, Any]]:
    """Stände zu jedem Monatsersten vor der ersten Ablesung, aus dem Verlauf des Sensors."""
    meter = book.data["meters"].get(key) or {}
    if (
        not meter.get("entity")
        or meter.get("virt")
        or meter.get("typ") == "sensor"
        or meter.get("dir") == "ab"
        or (meter.get("ht") and not meter.get("entity2"))
    ):
        return {}
    used = REGISTERS if meter.get("ht") else REGISTERS[:1]
    curves = [
        (await async_curve(hass, meter[field], meter), num(meter.get(fak)) or 1.0, num(meter.get(off)))
        for field, off, fak, _, _ in used
    ]
    if not all(curve for curve, _, _ in curves):
        return {}
    rows = [r for r in book.of("readings", key) if day(r.get("d")) is not None]
    first = min(rows, key=lambda r: (r["d"], str(r.get("at") or "")), default=None)
    limit = day(first["d"]) if first else dt_util.now().date().toordinal() - EPOCH + 1
    assert limit is not None
    after = [num(first.get("s")), num(first.get("s2"))] if first else [float("inf")] * 2
    earliest = max(min(curve) for curve, _, _ in curves) + 1
    out: dict[str, dict[str, Any]] = {}
    for number in range(limit - 1, earliest - 1, -1):
        if number != earliest and date.fromordinal(number + EPOCH).day != 1:
            continue
        # Eine Ablesung gilt für den Beginn ihres Tages, also zählt das Ende des Vortags
        if any(number - 1 not in curve for curve, _, _ in curves):
            continue
        values = [round(curve[number - 1] * fak + off, 4) for curve, fak, off in curves]
        if any(v < 0 or v > a for v, a in zip(values, after, strict=False)):
            break  # davor wurde der Sensor zurückgesetzt oder der Zähler getauscht
        after = values
        out[uuid.uuid4().hex[:20]] = {
            "m": key,
            "d": iso(number),
            "at": f"{iso(number)}T00:00:00",
            "s": values[0],
            "s2": values[1] if len(values) > 1 else None,
            "auto": True,
            "files": [],
        }
    return out

"""Zählerstände selbst aus Sensoren von Home Assistant ablesen."""

from __future__ import annotations

from datetime import date, datetime, timedelta
import logging
import math
from typing import Any
import uuid

from homeassistant.const import ATTR_UNIT_OF_MEASUREMENT
from homeassistant.core import CALLBACK_TYPE, HomeAssistant, callback
from homeassistant.helpers.event import async_track_time_change
from homeassistant.util import dt as dt_util

from .book import Book
from .calc import num

_LOGGER = logging.getLogger(__name__)

# Einheit -> (Größe, Umrechnung); gleiche Tabelle wie in frontend/logic.js
UNITS = {
    "Wh": ("energy", 0.001),
    "kWh": ("energy", 1.0),
    "MWh": ("energy", 1000.0),
    "MJ": ("energy", 1 / 3.6),
    "GJ": ("energy", 1000 / 3.6),
    "l": ("volume", 0.001),
    "L": ("volume", 0.001),
    "m³": ("volume", 1.0),
}
DEFAULT_UNIT = {
    "strom": "kWh",
    "gas": "m³",
    "wasser": "m³",
    "warmwasser": "m³",
    "waerme": "kWh",
    "heizoel": "l",
    "pellets": "kg",
    "pv": "kWh",
    "einspeisung": "kWh",
    "hkv": "Einh.",
    "stunden": "h",
    "km": "km",
}


def unit_of(meter: dict[str, Any]) -> str:
    """Einheit eines Zählers."""
    return str(meter.get("unit") or DEFAULT_UNIT.get(str(meter.get("typ")), ""))


def convert(value: float, source: str | None, target: str) -> float | None:
    """In die Einheit des Zählers umrechnen; None, wenn das nicht geht."""
    if not source or source == target or not target:
        return value
    if source not in UNITS or target not in UNITS or UNITS[source][0] != UNITS[target][0]:
        return None
    return value * UNITS[source][1] / UNITS[target][1]


def period_start(mode: str | None, today: date) -> date | None:
    """Beginn des Abschnitts, für den eine Ablesung fällig ist."""
    if mode == "tag":
        return today
    if mode == "woche":
        return today - timedelta(days=today.weekday())
    if mode == "monat":
        return today.replace(day=1)
    return None


class AutoReader:
    """Trägt den Stand der gewählten Sensoren täglich, wöchentlich oder monatlich ein.

    Abgelesen wird kurz nach Mitternacht. War Home Assistant aus oder der Sensor
    nicht erreichbar, wird die Ablesung stündlich nachgeholt.
    """

    def __init__(self, hass: HomeAssistant, book: Book) -> None:
        """Zeiten anmelden."""
        self.hass, self.book = hass, book
        self._unsub: list[CALLBACK_TYPE] = [
            async_track_time_change(hass, self._tick, 0, 0, 20),
            async_track_time_change(hass, self._tick, None, 7, 0),
        ]

    @callback
    def stop(self) -> None:
        """Zeiten abmelden."""
        while self._unsub:
            self._unsub.pop()()

    def raw(self, meter: dict[str, Any], field: str) -> float | None:
        """Aktueller Wert eines Sensors in der Einheit des Zählers, ohne Abgleich."""
        if not (state := self.hass.states.get(str(meter.get(field) or ""))):
            return None
        try:
            value = float(state.state)
        except ValueError:
            return None
        if not math.isfinite(value):
            return None
        return convert(value, state.attributes.get(ATTR_UNIT_OF_MEASUREMENT), unit_of(meter))

    def value(self, meter: dict[str, Any], field: str) -> float | None:
        """Aktueller Stand des Zählers laut Sensor, samt Korrekturfaktor und Abgleich."""
        if (found := self.raw(meter, field)) is None:
            return None
        if meter.get("typ") == "sensor":
            return round(found, 4)
        # Der Sensor zählt oft von einem anderen Startwert und etwas zu viel oder zu wenig
        first = field == "entity"
        offset = num(meter.get("off" if first else "off2"))
        factor = num(meter.get("fak" if first else "fak2")) or 1
        return round(found * factor + offset, 4)

    @callback
    def _tick(self, _now: datetime) -> None:
        self.read()

    @callback
    def read(self) -> None:
        """Alle fälligen Ablesungen eintragen."""
        now = dt_util.now()
        today = now.date()
        new: dict[str, Any] = {}
        for key, meter in self.book.data["meters"].items():
            start = period_start(meter.get("auto"), today)
            if (
                start is None
                or not meter.get("entity")
                or meter.get("virt")
                or not meter.get("aktiv", True)
            ):
                continue
            rows = sorted(
                (r for r in self.book.of("readings", key) if r.get("d")),
                key=lambda r: (r["d"], str(r.get("at") or "")),
            )
            last = rows[-1] if rows else None
            if last and last["d"] >= start.isoformat():
                continue
            if (rec := self._reading(key, meter, last)) is not None:
                new[uuid.uuid4().hex[:20]] = rec | {
                    "d": today.isoformat(),
                    "at": now.strftime("%Y-%m-%dT%H:%M:%S"),
                    "auto": True,
                }
        if new:
            self.book.async_write("readings", new)

    def _reading(
        self, key: str, meter: dict[str, Any], last: dict[str, Any] | None
    ) -> dict[str, Any] | None:
        value = self.value(meter, "entity")
        second = self.value(meter, "entity2") if meter.get("ht") else None
        if value is None or (meter.get("ht") and second is None):
            return None
        rec: dict[str, Any] = {"m": key, "s": value, "s2": second}
        if meter.get("typ") != "sensor":
            rec |= {"sv": self.raw(meter, "entity"), "se": meter["entity"]}
            if meter.get("ht"):
                rec["sv2"] = self.raw(meter, "entity2")
        if last is None or meter.get("typ") == "sensor":
            return rec
        before, before2 = num(last.get("s")), num(last.get("s2"))
        if meter.get("dir") == "ab":
            # Deutlich mehr im Tank als zuletzt: es wurde nachgefüllt
            if value > before * 1.1:
                rec |= {"w": True, "a1": before, "n1": value, "a2": before2, "n2": second}
            return rec
        if value < before or (second is not None and second < before2):
            # Zurückgesetzt oder falscher Sensor: nicht raten, die Seite weist darauf hin
            _LOGGER.debug("Stand von %s ist kleiner als die letzte Ablesung", key)
            return None
        return rec

"""Alle Ablesungen als Langzeitstatistik für Diagramme in Home Assistant."""

from __future__ import annotations

import asyncio
from datetime import date, datetime, time, timedelta
import logging
from typing import Any

from homeassistant.components.recorder import get_instance
from homeassistant.components.recorder.models import StatisticData, StatisticMeanType, StatisticMetaData
from homeassistant.components.recorder.statistics import (
    async_add_external_statistics,
    get_last_statistics,
)
from homeassistant.core import CALLBACK_TYPE, HomeAssistant, callback
from homeassistant.helpers.event import async_call_later
from homeassistant.util import dt as dt_util, slugify

from .auto import unit_of
from .book import Book
from .calc import EPOCH, build
from .const import DOMAIN

_LOGGER = logging.getLogger(__name__)

DELAY = 5
UNIT_CLASS = {
    "Wh": "energy",
    "kWh": "energy",
    "MWh": "energy",
    "MJ": "energy",
    "GJ": "energy",
    "L": "volume",
    "m³": "volume",
    "km": "distance",
    "h": "duration",
}


def statistic_id(key: str) -> str:
    """Kennung der Statistik eines Zählers. Bleibt beim Umbenennen gleich."""
    return f"{DOMAIN}:zaehler_{slugify(key)}"


def _slot(number: int) -> datetime:
    """Letzte Stunde eines Tages, damit sein Verbrauch zu diesem Tag zählt."""
    return datetime.combine(
        date.fromordinal(number + EPOCH), time(23), dt_util.get_default_time_zone()
    )


class Exporter:
    """Überträgt den Verbrauch je Tag, sobald sich Ablesungen ändern."""

    def __init__(self, hass: HomeAssistant, book: Book) -> None:
        """Auf Änderungen hören."""
        self.hass, self.book = hass, book
        self._done: dict[str, tuple[int, list[float], tuple[Any, ...]]] = {}
        self._todo: set[str] = set(book.data["meters"])
        self._timer: CALLBACK_TYPE | None = None
        self._lock = asyncio.Lock()
        self._unsub = book.async_listen(self._changed)

    @callback
    def stop(self) -> None:
        """Abmelden."""
        self._unsub()
        if self._timer:
            self._timer()
            self._timer = None

    @callback
    def _changed(self, table: str, items: dict[str, Any]) -> None:
        if table == "meters":
            self._todo |= set(items)
        elif table == "readings":
            gone = any(rec is None for rec in items.values())
            self._todo |= (
                set(self.book.data["meters"])
                if gone
                else {str(rec.get("m")) for rec in items.values()}
            )
        elif table == "settings":
            self._todo |= set(self.book.data["meters"])
        else:
            return
        if self._timer:
            self._timer()

        async def run(_now: datetime) -> None:
            self._timer = None
            await self.async_run()

        self._timer = async_call_later(self.hass, DELAY, run)

    async def async_run(self) -> None:
        """Vorgemerkte Zähler übertragen."""
        if "recorder" not in self.hass.config.components:
            return
        async with self._lock:
            todo, self._todo = self._todo, set()
            for key, rec in self.book.data["meters"].items():
                parts = {p.get("m") for p in rec.get("parts") or [] if isinstance(p, dict)}
                if rec.get("virt") and parts & todo:
                    todo.add(key)
            for key in todo:
                try:
                    await self._sync(key)
                except Exception:
                    _LOGGER.exception("Langzeitstatistik eines Zählers ist fehlgeschlagen")

    async def _sync(self, key: str) -> None:
        meters = self.book.data["meters"]
        rec, ident = meters.get(key), statistic_id(key)
        recorder = get_instance(self.hass)
        off = (self.book.data["settings"].get("main") or {}).get("noStats")
        calc = None
        if rec and not off and not rec.get("noSensors"):
            calc = build(key, meters, self.book.of)
        if not rec or calc is None or calc.sensor or calc.start is None or calc.end is None:
            await self._clear(key)
            return
        first, end = calc.start, calc.end
        # Der Vortag steht mit 0 da, damit auch der erste Tag einen Verbrauch hat
        sums = [0.0] + [
            round(calc.total(first, n + 1) or 0.0, 4) for n in range(first, end)
        ]
        if len(sums) < 2:
            await self._clear(key)
            return
        unit = {"l": "L"}.get(unit_of(rec), unit_of(rec)) or None
        name = str(rec.get("name") or "Zähler")
        meta = (name, unit)
        old = self._done.get(key)
        if old is None:
            # Nach einem Neustart: Steht schon alles in der Datenbank?
            last = await recorder.async_add_executor_job(
                get_last_statistics, self.hass, 1, ident, False, {"sum"}
            )
            if rows := last.get(ident):
                same_day = rows[0]["start"] == _slot(end - 1).timestamp()
                if same_day and abs((rows[0].get("sum") or 0.0) - sums[-1]) < 1e-3:
                    self._done[key] = (first, sums, meta)
                    return
                recorder.async_clear_statistics([ident])
        elif old == (first, sums, meta):
            return
        skip = 0
        if old:
            count = len(old[1])
            if old[0] == first and old[2][1] == unit and sums[:count] == old[1]:
                skip = count
            else:
                recorder.async_clear_statistics([ident])
        async_add_external_statistics(
            self.hass,
            StatisticMetaData(
                mean_type=StatisticMeanType.NONE,
                has_sum=True,
                name=f"{name} (Zählerstände)",
                source=DOMAIN,
                statistic_id=ident,
                unit_class=UNIT_CLASS.get(unit or ""),
                unit_of_measurement=unit,
            ),
            [
                StatisticData(start=_slot(first - 1 + i), sum=value)
                for i, value in enumerate(sums)
                if i >= skip
            ],
        )
        self._done[key] = (first, sums, meta)

    async def _clear(self, key: str) -> None:
        ident = statistic_id(key)
        recorder = get_instance(self.hass)
        if self._done.pop(key, None) is None:
            last = await recorder.async_add_executor_job(
                get_last_statistics, self.hass, 1, ident, False, {"sum"}
            )
            if not last.get(ident):
                return
        recorder.async_clear_statistics([ident])

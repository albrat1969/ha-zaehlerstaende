"""Sensoren je Zähler."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any

from homeassistant.components.sensor import (
    DEVICE_CLASS_UNITS,
    SensorDeviceClass,
    SensorEntity,
    SensorEntityDescription,
    SensorStateClass,
)
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback
from homeassistant.helpers.event import async_track_time_change
from homeassistant.util import dt as dt_util

from . import ZaehlerEntry
from .auto import unit_of
from .book import Book
from .calc import EPOCH, Calc, Record, build, due, iso, num
from .const import DOMAIN, YIELD

DEVICE_CLASS = {
    "strom": SensorDeviceClass.ENERGY,
    "pv": SensorDeviceClass.ENERGY,
    "einspeisung": SensorDeviceClass.ENERGY,
    "waerme": SensorDeviceClass.ENERGY,
    "gas": SensorDeviceClass.GAS,
    "wasser": SensorDeviceClass.WATER,
    "warmwasser": SensorDeviceClass.WATER,
    "km": SensorDeviceClass.DISTANCE,
    "stunden": SensorDeviceClass.DURATION,
}
TYPE_NAME = {
    "strom": "Strom",
    "gas": "Gas",
    "wasser": "Kaltwasser",
    "warmwasser": "Warmwasser",
    "waerme": "Wärme",
    "heizoel": "Heizöl",
    "pellets": "Pellets oder Holz",
    "pv": "PV-Erzeugung",
    "einspeisung": "Einspeisung",
    "hkv": "Heizkostenverteiler",
    "stunden": "Betriebsstunden",
    "km": "Kilometerstand",
    "sensor": "Messwert",
}

# Bei PV und Einspeisung ist die Menge kein Verbrauch und der Betrag ein Ertrag
YIELD_KEYS = {
    "usage_month": "amount_month",
    "usage_year": "amount_year",
    "costs_year": "yield_year",
}


@dataclass(frozen=True)
class Context:
    """Daten eines Zählers zum Rechnen."""

    meter: Record
    calc: Calc
    today: date

    @property
    def day(self) -> int:
        """Heute als Tagesnummer."""
        return self.today.toordinal() - EPOCH


def _reading(ctx: Context) -> float | None:
    if (last := ctx.calc.last) is None:
        return None
    return round(num(last.get("s")) + (num(last.get("s2")) if ctx.meter.get("ht") else 0), 4)


def _reading_attributes(ctx: Context) -> dict[str, Any]:
    if (last := ctx.calc.last) is None:
        return {}
    out = {"abgelesen_am": last["d"], "zaehlernummer": ctx.meter.get("nummer")}
    if ctx.meter.get("ht"):
        out |= {"hochtarif": last.get("s"), "niedertarif": last.get("s2")}
    return out


def _since(first: Callable[[date], date]) -> Callable[[Context], float | None]:
    def value(ctx: Context) -> float | None:
        start = first(ctx.today).toordinal() - EPOCH
        found = ctx.calc.total(start, ctx.day + 1)
        return None if found is None else round(found, 4)

    return value


def _costs_year(ctx: Context) -> float | None:
    start = ctx.today.replace(month=1, day=1).toordinal() - EPOCH
    found = ctx.calc.costs(start, ctx.day + 1)
    return None if found is None else round(found, 2)


def _until(ctx: Context) -> dict[str, Any]:
    return {"daten_bis": iso(ctx.calc.end) if ctx.calc.end is not None else None}


def _average(ctx: Context) -> float | None:
    found = ctx.calc.rate()
    return None if found is None else round(found, 4)


def _balance(ctx: Context) -> float | None:
    if (bill := ctx.calc.billing(ctx.day)) is None:
        return None
    return round(bill["costs"] - bill["advance"], 2)


def _balance_attributes(ctx: Context) -> dict[str, Any]:
    if (bill := ctx.calc.billing(ctx.day)) is None:
        return {}
    return {
        "abrechnung_von": iso(int(bill["start"])),
        "abrechnung_bis": iso(int(bill["end"]) - 1),
        "kosten_voraussichtlich": round(bill["costs"], 2),
        "abschlaege": round(bill["advance"], 2),
    }


def _month(today: date) -> date:
    return today.replace(day=1)


def _year(today: date) -> date:
    return today.replace(month=1, day=1)


def _counts(ctx: Context) -> bool:
    return not ctx.calc.sensor


@dataclass(frozen=True, kw_only=True)
class MeterSensorDescription(SensorEntityDescription):
    """Beschreibung mit Rechenfunktion."""

    value: Callable[[Context], Any]
    attributes: Callable[[Context], dict[str, Any]] | None = None
    unit: Callable[[str], str] | None = None
    reset: Callable[[date], date] | None = None
    needed: Callable[[Context], bool] = _counts


SENSORS = (
    MeterSensorDescription(
        key="reading",
        translation_key="reading",
        value=_reading,
        attributes=_reading_attributes,
        unit=lambda u: u,
        needed=lambda ctx: not ctx.calc.virtual,
    ),
    MeterSensorDescription(
        key="usage_month",
        translation_key="usage_month",
        state_class=SensorStateClass.TOTAL,
        value=_since(_month),
        attributes=_until,
        unit=lambda u: u,
        reset=_month,
    ),
    MeterSensorDescription(
        key="usage_year",
        translation_key="usage_year",
        state_class=SensorStateClass.TOTAL,
        value=_since(_year),
        attributes=_until,
        unit=lambda u: u,
        reset=_year,
    ),
    MeterSensorDescription(
        key="average_day",
        translation_key="average_day",
        state_class=SensorStateClass.MEASUREMENT,
        suggested_display_precision=2,
        value=_average,
        unit=lambda u: f"{u}/d" if u else "",
    ),
    MeterSensorDescription(
        key="costs_year",
        translation_key="costs_year",
        device_class=SensorDeviceClass.MONETARY,
        state_class=SensorStateClass.TOTAL,
        suggested_display_precision=2,
        value=_costs_year,
        attributes=_until,
        reset=_year,
        needed=lambda ctx: _counts(ctx) and bool(ctx.calc.tariffs),
    ),
    MeterSensorDescription(
        key="balance",
        translation_key="balance",
        device_class=SensorDeviceClass.MONETARY,
        suggested_display_precision=2,
        value=_balance,
        attributes=_balance_attributes,
        needed=lambda ctx: (
            _counts(ctx) and any(num(t.get("abschlag")) for t in ctx.calc.tariffs)
        ),
    ),
    MeterSensorDescription(
        key="next_reading",
        translation_key="next_reading",
        device_class=SensorDeviceClass.DATE,
        value=lambda ctx: due(ctx.meter, ctx.calc.last, ctx.today),
        needed=lambda ctx: due(ctx.meter, ctx.calc.last, ctx.today) is not None,
    ),
)


def _context(book: Book, key: str) -> Context | None:
    calc = build(key, book.data["meters"], book.of)
    return Context(calc.meter, calc, dt_util.now().date()) if calc else None


def _shown(rec: Record) -> bool:
    return not rec.get("noSensors") and bool(rec.get("aktiv", True))


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ZaehlerEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Sensoren für alle Zähler anlegen, auch für später hinzugefügte."""
    book = entry.runtime_data.book
    known: set[tuple[str, str]] = set()

    @callback
    def sync(table: str = "meters", items: dict[str, Any] | None = None) -> None:
        meters = book.data["meters"]
        if table == "meters":
            touched = set(meters if items is None else items)
        elif table == "tariffs":
            rows = (items or {}).values()
            # Bei einer Löschung steht nicht dabei, zu welchem Zähler der Tarif gehört hat
            touched = set(meters) if None in rows else {rec.get("m") for rec in rows}
        else:
            return
        shown = {key for key, rec in meters.items() if _shown(rec)}
        known.difference_update([item for item in known if item[0] not in shown])
        registry = er.async_get(hass)
        new: list[MeterSensor] = []
        for key in touched & shown:
            if (ctx := _context(book, key)) is None:
                continue
            for desc in SENSORS:
                if not desc.needed(ctx):
                    known.discard((key, desc.key))
                    if old := registry.async_get_entity_id("sensor", DOMAIN, f"{key}_{desc.key}"):
                        registry.async_remove(old)
                elif (key, desc.key) not in known:
                    known.add((key, desc.key))
                    new.append(MeterSensor(book, key, desc, ctx))
        if new:
            async_add_entities(new)

    entry.async_on_unload(book.async_listen(sync))
    sync()


class MeterSensor(SensorEntity):
    """Ein berechneter Wert eines Zählers."""

    entity_description: MeterSensorDescription
    _attr_has_entity_name = True
    _attr_should_poll = False

    def __init__(
        self, book: Book, meter: str, description: MeterSensorDescription, ctx: Context
    ) -> None:
        """Sensor vorbereiten."""
        self.entity_description = description
        self._book, self._meter = book, meter
        rec = ctx.meter
        self._attr_unique_id = f"{meter}_{description.key}"
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, meter)},
            name=rec.get("name") or "Zähler",
            model=TYPE_NAME.get(str(rec.get("typ")), "Zähler"),
            serial_number=rec.get("nummer") or None,
            entry_type=DeviceEntryType.SERVICE,
        )
        if rec.get("typ") in YIELD:
            self._attr_translation_key = YIELD_KEYS.get(description.key, description.key)
        self._calculate(ctx)

    @callback
    def _calculate(self, ctx: Context | None = None) -> None:
        ctx = ctx or _context(self._book, self._meter)
        self._attr_available = ctx is not None
        if ctx is None:
            return
        desc = self.entity_description
        typ = str(ctx.meter.get("typ"))
        self._attr_native_value = desc.value(ctx)
        if desc.attributes:
            self._attr_extra_state_attributes = desc.attributes(ctx)
        if desc.unit:
            unit = unit_of(ctx.meter)
            self._attr_native_unit_of_measurement = desc.unit(unit) or None
            if desc.key != "average_day":
                self._attr_suggested_display_precision = int(num(ctx.meter.get("dec")))
                kind = DEVICE_CLASS.get(typ)
                fits = kind is not None and unit in DEVICE_CLASS_UNITS.get(kind, set())
                self._attr_device_class = kind if fits else None
        elif desc.device_class is SensorDeviceClass.MONETARY:
            self._attr_native_unit_of_measurement = self.hass_currency
        if desc.key == "reading":
            grows = ctx.meter.get("dir") != "ab" and typ != "sensor"
            self._attr_state_class = (
                SensorStateClass.TOTAL_INCREASING if grows else SensorStateClass.MEASUREMENT
            )
            if not grows:
                self._attr_device_class = None
        if desc.reset:
            first = desc.reset(ctx.today)
            self._attr_last_reset = dt_util.start_of_local_day(first)

    @property
    def hass_currency(self) -> str:
        """Währung aus den Einstellungen von Home Assistant."""
        return self._book.hass.config.currency

    @callback
    def _changed(self, table: str, items: dict[str, Any]) -> None:
        # Nur neu rechnen, wenn dieser Zähler oder einer seiner Quellzähler betroffen sein kann
        if table not in ("meters", "readings", "tariffs"):
            return
        rec = self._book.data["meters"].get(self._meter) or {}
        mine = {self._meter} | {
            part.get("m") for part in rec.get("parts") or [] if isinstance(part, dict)
        }
        if table == "meters":
            if not mine & set(items):
                return
        elif all(row and row.get("m") not in mine for row in items.values()):
            return
        self._calculate()
        self.async_write_ha_state()

    async def async_added_to_hass(self) -> None:
        """Auf Änderungen und den Tageswechsel hören."""
        self.async_on_remove(self._book.async_listen(self._changed))

        @callback
        def midnight(_now: datetime) -> None:
            self._calculate()
            self.async_write_ha_state()

        self.async_on_remove(async_track_time_change(self.hass, midnight, 0, 0, 40))

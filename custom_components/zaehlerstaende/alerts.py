"""Warnungen: auffälliger Verbrauch, durchlaufendes Wasser, ausgefallene Sensoren."""

from __future__ import annotations

from datetime import timedelta
import logging
from typing import Any

from homeassistant.const import STATE_UNAVAILABLE, STATE_UNKNOWN
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.util import dt as dt_util

from .auto import unit_of
from .book import Book
from .calc import EPOCH, num
from .const import YIELD
from .history import Curve, async_curve, async_rows
from .reminders import async_send

_LOGGER = logging.getLogger(__name__)

LIMIT = 2.0  # so oft der übliche Tagesverbrauch
PAUSE = timedelta(days=7)
WATER = ("wasser", "warmwasser")


def _german(value: float) -> str:
    return f"{value:,.1f}".replace(",", " ").replace(".", ",").replace(" ", ".")


def _mean(values: list[float]) -> float:
    return sum(values) / len(values)


def unusual(curve: Curve, at: int, limit: float = LIMIT) -> tuple[float, float] | None:
    """Verbrauch eines Tages und üblicher Wert, wenn der Tag deutlich darüber liegt.

    Verglichen wird mit den vier Wochen davor und derselben Jahreszeit im Vorjahr.
    Unter dem Jahresdurchschnitt gibt es keine Meldung, sonst fiele im Sommer mit PV
    schon jeder trübe Tag auf.
    """

    def used(number: int) -> float | None:
        if number not in curve or number - 1 not in curve:
            return None
        return curve[number] - curve[number - 1]

    def window(first: int, last: int) -> list[float]:
        found = (used(n) for n in range(first, last + 1))
        return [v for v in found if v is not None and v >= 0]

    value = used(at)
    recent = window(at - 28, at - 1)
    if value is None or len(recent) < 14:
        return None
    # Stand der Sensor vorher still, holt er alles an einem Tag nach
    still = 0
    while still < 60 and used(at - 1 - still) == 0:
        still += 1
    value /= still + 1
    usual = _mean(recent)
    season = window(at - 379, at - 351)
    floor = max(
        limit * usual,
        1.2 * max(recent),
        1.2 * max(season, default=0.0),
        _mean(window(at - 365, at - 1)),
    )
    return (value, usual) if value > floor and value > 0 else None


def _failed(hass: HomeAssistant, entity: str) -> bool:
    """Liefert der Sensor im Moment keinen Wert, und das nicht erst seit Kurzem?"""
    state = hass.states.get(entity)
    if state is None:
        return True
    return (
        state.state in (STATE_UNAVAILABLE, STATE_UNKNOWN)
        and dt_util.utcnow() - state.last_changed > timedelta(hours=1)
    )


async def _silent(hass: HomeAssistant, entity: str) -> bool:
    """Seit einem Tag kein Wert mehr. Übersteht auch einen Neustart von Home Assistant."""
    if not _failed(hass, entity):
        return False
    start = dt_util.now() - timedelta(hours=25)
    return not await async_rows(hass, entity, start, "hour", "state")


def _limit(meter: dict[str, Any]) -> float:
    try:
        return max(1.1, float(meter.get("warnF") or LIMIT))
    except ValueError:
        return LIMIT


def _watched(book: Book) -> dict[str, dict[str, Any]]:
    if (book.data["settings"].get("main") or {}).get("noWarn"):
        return {}
    return {
        key: rec
        for key, rec in book.data["meters"].items()
        if rec.get("entity")
        and rec.get("aktiv", True)
        and not rec.get("virt")
        and rec.get("warnF") != "nie"
    }


async def _report(
    hass: HomeAssistant, book: Book, title: str, found: dict[str, tuple[dict[str, Any], str]]
) -> None:
    """Merken, damit nichts doppelt gemeldet wird, und ans Handy senden."""
    changed = {}
    for key, (state, _) in found.items():
        if meter := book.data["meters"].get(key):
            changed[key] = meter | {"warned": (meter.get("warned") or {}) | state}
    if changed:
        book.async_write("meters", changed)
    text = [message for _, message in found.values() if message]
    if not text or not (book.data["settings"].get("main") or {}).get("notify"):
        return
    try:
        await async_send(hass, book, title, "\n".join(text))
    except (HomeAssistantError, ValueError) as err:
        _LOGGER.warning("Warnung konnte nicht gesendet werden: %s", err)


async def async_daily(hass: HomeAssistant, book: Book) -> None:
    """Gestrigen Verbrauch und die Sensoren prüfen."""
    today = dt_util.now().date()
    high: dict[str, tuple[dict[str, Any], str]] = {}
    dead: dict[str, tuple[dict[str, Any], str]] = {}
    for key, meter in _watched(book).items():
        name, warned = str(meter.get("name") or "Zähler"), meter.get("warned") or {}
        fields = ["entity", "entity2"] if meter.get("ht") and meter.get("entity2") else ["entity"]
        silent = [f for f in fields if await _silent(hass, meter[f])]
        if silent and not warned.get("stumm"):
            text = f"{name}: Der Sensor liefert seit mindestens einem Tag keine Werte."
            dead[key] = ({"stumm": today.isoformat()}, text)
        elif not silent and warned.get("stumm"):
            dead[key] = ({"stumm": None}, "")
        if (
            silent
            or meter.get("typ") in (*YIELD, "sensor", "km")
            or meter.get("dir") == "ab"
        ):
            continue
        last = dt_util.parse_date(str(warned.get("hoch") or ""))
        if last and today - last < PAUSE:
            continue
        curves = [await async_curve(hass, meter[field], meter) for field in fields]
        days = set.intersection(*(set(c) for c in curves))
        curve = {n: sum(c[n] for c in curves) for n in days}
        at = today.toordinal() - EPOCH - 1
        if res := unusual(curve, at, _limit(meter)):
            factor, unit = num(meter.get("fak")) or 1.0, unit_of(meter)
            text = (
                f"{name}: gestern {_german(res[0] * factor)} {unit}, "
                f"üblich sind zuletzt {_german(res[1] * factor)} {unit} am Tag."
            )
            high[key] = ({"hoch": today.isoformat()}, text)
    if high:
        await _report(hass, book, "Auffälliger Verbrauch", high)
    if dead:
        await _report(hass, book, "Sensor ausgefallen", dead)


async def async_water(hass: HomeAssistant, book: Book) -> None:
    """Melden, wenn Wasser einen ganzen Tag lang ohne Pause läuft."""
    start = dt_util.now().replace(minute=0, second=0, microsecond=0) - timedelta(hours=24)
    found: dict[str, tuple[dict[str, Any], str]] = {}
    for key, meter in _watched(book).items():
        if meter.get("typ") not in WATER:
            continue
        rows = await async_rows(hass, meter["entity"], start, "hour", "change")
        flows = len(rows) >= 23 and all(value > 0 for _, value in rows)
        warned = (meter.get("warned") or {}).get("laeuft")
        if flows and not warned:
            text = (
                f"{meter.get('name') or 'Wasser'}: Seit 24 Stunden läuft ohne Pause Wasser. "
                "Vielleicht ist etwas undicht."
            )
            found[key] = ({"laeuft": dt_util.now().date().isoformat()}, text)
        elif warned and rows and not flows:
            found[key] = ({"laeuft": None}, "")
    if found:
        await _report(hass, book, "Wasser läuft", found)

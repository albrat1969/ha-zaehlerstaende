"""Fällige Ablesungen als Benachrichtigung aufs Handy."""

from __future__ import annotations

import logging

from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.util import dt as dt_util

from .book import Book
from .calc import due

_LOGGER = logging.getLogger(__name__)


async def async_send(hass: HomeAssistant, book: Book, title: str, message: str) -> None:
    """An alle in der App gewählten Geräte senden."""
    targets = [
        entity_id
        for entity_id in (book.data["settings"].get("main") or {}).get("notify") or []
        if hass.states.get(entity_id)
    ]
    if not targets:
        raise HomeAssistantError("Es ist kein Gerät für Benachrichtigungen ausgewählt.")
    await hass.services.async_call(
        "notify",
        "send_message",
        {"entity_id": targets, "title": title, "message": message},
        blocking=True,
    )


async def async_check(hass: HomeAssistant, book: Book) -> None:
    """Jeden Zähler einmal melden, sobald seine Ablesung fällig ist."""
    settings = book.data["settings"].get("main") or {}
    if not settings.get("notify"):
        return
    now = dt_util.now()
    try:
        hour = int(settings.get("notifyAt") or 9)
    except (TypeError, ValueError):
        hour = 9
    # Läuft stündlich: war Home Assistant zur gewählten Stunde aus, wird nachgeholt
    if not hour <= now.hour <= max(hour, 21):
        return
    today = now.date()
    late: dict[str, dict] = {}
    for key, meter in book.data["meters"].items():
        rows = book.of("readings", key)
        when = due(meter, rows, today)
        # Ohne Termine gilt ein Zähler ohne Ablesung immer als fällig, gemeldet wird er nur einmal
        timed = meter.get("erin") not in (None, "tage")
        mark = when.isoformat() if when and (rows or timed) else "neu"
        if when is None or when > today or meter.get("notified") == mark:
            continue
        late[key] = meter | {"notified": mark}
    if not late:
        return
    names = [str(rec.get("name") or "Zähler") for rec in late.values()]
    title = "Zähler ablesen" if len(names) == 1 else f"{len(names)} Zähler ablesen"
    before = {key: book.data["meters"][key].get("notified") for key in late}
    # Vor dem Senden merken, damit parallele Prüfungen nicht doppelt melden
    book.async_write("meters", late)
    try:
        await async_send(hass, book, title, ", ".join(names))
    except (HomeAssistantError, ValueError) as err:
        _LOGGER.warning("Erinnerung konnte nicht gesendet werden: %s", err)
        book.async_write(
            "meters",
            {
                key: book.data["meters"][key] | {"notified": mark}
                for key, mark in before.items()
                if key in book.data["meters"]
            },
        )

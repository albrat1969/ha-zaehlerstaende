"""Tageshöchsttemperatur vom Wetterdienst Open-Meteo für den Ort von Home Assistant."""

from __future__ import annotations

from aiohttp import ClientError, ClientTimeout

from homeassistant.core import HomeAssistant
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.util import dt as dt_util


async def async_max(hass: HomeAssistant, when: str) -> float | None:
    """Höchsttemperatur eines Tages, None wenn sie nicht verfügbar ist."""
    if (wanted := dt_util.parse_date(when)) is None:
        return None
    age = (dt_util.now().date() - wanted).days
    if age < 0:
        return None
    base = (
        "https://archive-api.open-meteo.com/v1/archive"
        if age > 60
        else "https://api.open-meteo.com/v1/forecast"
    )
    try:
        async with async_get_clientsession(hass).get(
            base,
            params={
                # Auf rund einen Kilometer gerundet, die genaue Adresse geht niemanden etwas an
                "latitude": str(round(hass.config.latitude, 2)),
                "longitude": str(round(hass.config.longitude, 2)),
                "start_date": wanted.isoformat(),
                "end_date": wanted.isoformat(),
                "daily": "temperature_2m_max",
                "timezone": hass.config.time_zone,
            },
            timeout=ClientTimeout(total=10),
        ) as response:
            if response.status != 200:
                return None
            value = (await response.json())["daily"]["temperature_2m_max"][0]
    except (ClientError, TimeoutError, KeyError, IndexError, TypeError, ValueError):
        return None
    return round(float(value), 1) if isinstance(value, (int, float)) else None

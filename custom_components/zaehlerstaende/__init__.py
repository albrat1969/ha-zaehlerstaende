"""Zählerstände: Zähler ablesen, Verbrauch und Kosten in Home Assistant."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
import logging
from pathlib import Path

from homeassistant.components import frontend, panel_custom
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import config_validation as cv, device_registry as dr
from homeassistant.helpers.event import async_track_time_change
from homeassistant.helpers.start import async_at_started
from homeassistant.helpers.typing import ConfigType
from homeassistant.loader import async_get_integration
from homeassistant.util import dt as dt_util

from . import drive, web
from .access import panel_for_admins_only
from .alerts import async_daily, async_water
from .auto import AutoReader
from .book import Book
from .const import CONF_ADMIN_ONLY, DOMAIN, PANEL_URL
from .export import Exporter
from .history import Calibrator
from .reminders import async_check

_LOGGER = logging.getLogger(__name__)
CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)
PLATFORMS = [Platform.SENSOR]


@dataclass
class Runtime:
    """Laufzeitdaten."""

    book: Book
    auto: AutoReader
    calibrator: Calibrator


type ZaehlerEntry = ConfigEntry[Runtime]


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Schnittstellen und Dateien der Oberfläche bereitstellen."""
    web.async_register(hass)
    version = (await async_get_integration(hass, DOMAIN)).version
    # Die Version im Pfad sorgt dafür, dass der Browser nach einem Update neu lädt
    base = f"/zaehlerstaende_static/{version}"
    hass.data[DOMAIN] = base
    await hass.http.async_register_static_paths(
        [StaticPathConfig(base, str(Path(__file__).parent / "frontend"), False)]
    )
    return True


async def async_setup_entry(hass: HomeAssistant, entry: ZaehlerEntry) -> bool:
    """Zählerstände laden."""
    book = Book(hass)
    await book.async_load()
    auto = AutoReader(hass, book)
    calibrator, exporter = Calibrator(hass, book), Exporter(hass, book)
    entry.runtime_data = Runtime(book, auto, calibrator)
    for part in (auto, calibrator, exporter):
        entry.async_on_unload(part.stop)

    async def started(_hass: HomeAssistant) -> None:
        # Erst abgleichen, dann ablesen, sonst stünde ein falscher Stand im Buch
        await calibrator.async_run()
        auto.read()
        await exporter.async_run()

    entry.async_on_unload(async_at_started(hass, started))

    admin_only = entry.options.get(CONF_ADMIN_ONLY, True)
    shown_to_admins: bool | None = None

    async def show_panel() -> None:
        """Seite in der Seitenleiste anmelden, passend zu den Freigaben."""
        nonlocal shown_to_admins
        shown_to_admins = panel_for_admins_only(book, admin_only)
        frontend.async_remove_panel(hass, PANEL_URL, warn_if_unknown=False)
        await panel_custom.async_register_panel(
            hass,
            frontend_url_path=PANEL_URL,
            webcomponent_name="zaehlerstaende-panel",
            sidebar_title="Zählerstände",
            sidebar_icon="mdi:counter",
            module_url=f"{hass.data[DOMAIN]}/panel.js",
            require_admin=shown_to_admins,
            config={"base": hass.data[DOMAIN]},
        )

    @callback
    def changed(table: str, items: dict) -> None:
        if table == "units" and panel_for_admins_only(book, admin_only) != shown_to_admins:
            entry.async_create_task(hass, show_panel())
        if table == "meters":
            registry = dr.async_get(hass)
            gone = {
                (DOMAIN, key)
                for key, rec in items.items()
                if rec is None or rec.get("noSensors") or not rec.get("aktiv", True)
            }
            for device in dr.async_entries_for_config_entry(registry, entry.entry_id):
                if device.identifiers & gone:
                    registry.async_remove_device(device.id)

    entry.async_on_unload(book.async_listen(changed))

    async def morning(_now: datetime) -> None:
        await async_daily(hass, book)

    async def remind(_now: datetime) -> None:
        await async_check(hass, book)

    entry.async_on_unload(async_track_time_change(hass, remind, None, 0, 5))

    async def hourly(_now: datetime) -> None:
        await async_water(hass, book)

    async def night(_now: datetime) -> None:
        await hass.async_add_executor_job(book.clean_orphans, book.snapshot())
        settings = book.data["settings"].get("main") or {}
        today = dt_util.now().date()
        last = dt_util.parse_date(settings.get("lastBackup") or "")
        if not settings.get("auto") or not drive.available(hass):
            return
        if last and (today - last).days < 7:
            return
        try:
            await drive.async_save(hass, book)
        except HomeAssistantError as err:
            _LOGGER.warning("Wöchentliche Sicherung fehlgeschlagen: %s", err)
            return
        settings = book.data["settings"].get("main") or {}
        book.async_write("settings", {"main": settings | {"lastBackup": today.isoformat()}})

    entry.async_on_unload(async_track_time_change(hass, morning, 9, 0, 0))
    entry.async_on_unload(async_track_time_change(hass, hourly, None, 25, 0))
    entry.async_on_unload(async_track_time_change(hass, night, 3, 50, 0))

    await show_panel()
    entry.async_on_unload(lambda: frontend.async_remove_panel(hass, PANEL_URL))
    entry.async_on_unload(entry.add_update_listener(_reload))
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    return True


async def _reload(hass: HomeAssistant, entry: ZaehlerEntry) -> None:
    await hass.config_entries.async_reload(entry.entry_id)


async def async_unload_entry(hass: HomeAssistant, entry: ZaehlerEntry) -> bool:
    """Entladen. Die Daten bleiben auch beim Löschen der Integration erhalten."""
    if not await hass.config_entries.async_unload_platforms(entry, PLATFORMS):
        return False
    await entry.runtime_data.book.async_flush()
    return True

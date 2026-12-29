"""Einrichtung über die Oberfläche."""

from __future__ import annotations

from typing import Any

import voluptuous as vol

from homeassistant.config_entries import (
    ConfigEntry,
    ConfigFlow,
    ConfigFlowResult,
    OptionsFlow,
)
from homeassistant.core import callback

from .const import CONF_ADMIN_ONLY, DOMAIN


def _schema(admin_only: bool) -> vol.Schema:
    return vol.Schema({vol.Required(CONF_ADMIN_ONLY, default=admin_only): bool})


class ZaehlerFlow(ConfigFlow, domain=DOMAIN):
    """Einmalige Einrichtung."""

    VERSION = 1

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Zugriff festlegen und anlegen."""
        if user_input is not None:
            return self.async_create_entry(title="Zählerstände", data={}, options=user_input)
        return self.async_show_form(step_id="user", data_schema=_schema(True))

    @staticmethod
    @callback
    def async_get_options_flow(config_entry: ConfigEntry) -> OptionsFlow:
        """Einstellungen."""
        return ZaehlerOptions()


class ZaehlerOptions(OptionsFlow):
    """Zugriff nachträglich ändern."""

    async def async_step_init(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Einstellungen anzeigen."""
        if user_input is not None:
            return self.async_create_entry(data=user_input)
        current = self.config_entry.options.get(CONF_ADMIN_ONLY, True)
        return self.async_show_form(step_id="init", data_schema=_schema(current))

"""Sicherungen über die in Home Assistant eingerichtete Google-Drive-Integration."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from aiohttp import ClientError, ClientResponse, ClientTimeout

from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import config_entry_oauth2_flow
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.util import dt as dt_util

from .book import Book

API = "https://www.googleapis.com/drive/v3/files"
UPLOAD = "https://www.googleapis.com/upload/drive/v3/files"
TIMEOUT = ClientTimeout(total=1800, connect=30)


def available(hass: HomeAssistant) -> bool:
    """Ist die Google-Drive-Integration eingerichtet?"""
    return any(
        entry.state is ConfigEntryState.LOADED
        for entry in hass.config_entries.async_entries("google_drive")
    )


async def _headers(hass: HomeAssistant) -> dict[str, str]:
    for entry in hass.config_entries.async_entries("google_drive"):
        if entry.state is not ConfigEntryState.LOADED:
            continue
        impl = await config_entry_oauth2_flow.async_get_config_entry_implementation(
            hass, entry
        )
        session = config_entry_oauth2_flow.OAuth2Session(hass, entry, impl)
        try:
            await session.async_ensure_token_valid()
        except ClientError as err:
            raise HomeAssistantError(
                "Die Anmeldung bei Google Drive ist abgelaufen. Bitte die "
                "Integration Google Drive neu verbinden."
            ) from err
        return {"Authorization": f"Bearer {session.token['access_token']}"}
    raise HomeAssistantError("Die Integration Google Drive ist nicht eingerichtet.")


def _check(response: ClientResponse) -> None:
    if response.status >= 400:
        raise HomeAssistantError(f"Google Drive meldet Fehler {response.status}.")


async def async_save(hass: HomeAssistant, book: Book) -> None:
    """Sicherung erstellen und hochladen."""
    headers = await _headers(hass)
    target = await hass.async_add_executor_job(book.build_zip, book.snapshot())
    session = async_get_clientsession(hass)
    try:
        size = (await hass.async_add_executor_job(target.stat)).st_size
        name = f"Zaehlerstaende-Backup-{dt_util.now():%Y-%m-%d-%H%M}.zip"
        async with session.post(
            UPLOAD,
            params={"uploadType": "resumable"},
            headers=headers
            | {
                "Content-Type": "application/json; charset=UTF-8",
                "X-Upload-Content-Type": "application/zip",
                "X-Upload-Content-Length": str(size),
            },
            data=json.dumps({"name": name, "mimeType": "application/zip"}),
            timeout=TIMEOUT,
        ) as response:
            _check(response)
            location = response.headers["Location"]
        handle = await hass.async_add_executor_job(target.open, "rb")
        try:
            async with session.put(
                location,
                headers=headers | {"Content-Length": str(size)},
                data=handle,
                timeout=TIMEOUT,
            ) as response:
                _check(response)
        finally:
            await hass.async_add_executor_job(handle.close)
    except (ClientError, TimeoutError, KeyError) as err:
        raise HomeAssistantError("Google Drive ist nicht erreichbar.") from err
    finally:
        await hass.async_add_executor_job(Path.unlink, target, True)


async def async_list(hass: HomeAssistant) -> list[dict[str, Any]]:
    """Vorhandene Sicherungen, neueste zuerst."""
    try:
        async with async_get_clientsession(hass).get(
            API,
            params={
                "q": "name contains 'Zaehlerstaende-Backup' and trashed = false",
                "orderBy": "modifiedTime desc",
                "pageSize": "50",
                "fields": "files(id,name,modifiedTime,size)",
            },
            headers=await _headers(hass),
            timeout=ClientTimeout(total=60),
        ) as response:
            _check(response)
            return (await response.json()).get("files", [])
    except (ClientError, TimeoutError) as err:
        raise HomeAssistantError("Google Drive ist nicht erreichbar.") from err


async def async_open(hass: HomeAssistant, file_id: str) -> ClientResponse:
    """Eine Sicherung zum Herunterladen öffnen. Der Aufrufer schließt sie."""
    try:
        response = await async_get_clientsession(hass).get(
            f"{API}/{file_id}",
            params={"alt": "media"},
            headers=await _headers(hass),
            timeout=TIMEOUT,
        )
    except (ClientError, TimeoutError) as err:
        raise HomeAssistantError("Google Drive ist nicht erreichbar.") from err
    if response.status >= 400:
        response.close()
        _check(response)
    return response

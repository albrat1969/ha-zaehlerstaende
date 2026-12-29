"""Datenhaltung: Einträge in .storage, Fotos und Dokumente im Konfigurationsordner."""

from __future__ import annotations

from collections.abc import Callable
from datetime import timedelta
import json
import logging
from pathlib import Path
import re
import tempfile
import time
from typing import Any
import uuid
import zipfile

from homeassistant.core import CALLBACK_TYPE, HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from .const import DOMAIN, EXT_MIME, TABLES, WITH_FILES

_LOGGER = logging.getLogger(__name__)

ID = re.compile(r"[\w.:~@+-]{1,120}", re.ASCII)
FILE_ID = re.compile(r"[0-9a-f]{32}")
ORPHAN_AGE = timedelta(days=7).total_seconds()

type Delta = Callable[[str, dict[str, Any]], None]


class Book:
    """Alle Zähler, Ablesungen und Dateien."""

    def __init__(self, hass: HomeAssistant) -> None:
        """Speicher vorbereiten."""
        self.hass = hass
        self.data: dict[str, dict[str, Any]] = {table: {} for table in TABLES}
        self.files = Path(hass.config.path(DOMAIN, "dateien"))
        self._store: Store[dict[str, Any]] = Store(hass, 1, DOMAIN)
        self._listeners: list[Delta] = []

    async def async_load(self) -> None:
        """Daten von der Platte lesen."""
        stored = await self._store.async_load() or {}
        for table in TABLES:
            self.data[table] = stored.get(table, {})
        await self.hass.async_add_executor_job(
            lambda: self.files.mkdir(parents=True, exist_ok=True)
        )

    async def async_flush(self) -> None:
        """Ausstehende Änderungen sofort schreiben."""
        await self._store.async_save(self.data)

    @callback
    def async_listen(self, listener: Delta) -> CALLBACK_TYPE:
        """Bei jeder Änderung benachrichtigen."""
        self._listeners.append(listener)
        return lambda: self._listeners.remove(listener)

    @callback
    def async_write(self, table: str, items: dict[str, Any]) -> None:
        """Datensätze schreiben; None löscht."""
        if table not in TABLES:
            raise HomeAssistantError(f"Unbekannte Tabelle: {table}")
        for key, rec in items.items():
            if not ID.fullmatch(key) or not (rec is None or isinstance(rec, dict)):
                raise HomeAssistantError(f"Ungültiger Datensatz: {key[:40]}")
        target = self.data[table]
        for key, rec in items.items():
            if rec is None:
                target.pop(key, None)
            else:
                target[key] = rec
        self._store.async_delay_save(lambda: self.data, 2)
        for listener in list(self._listeners):
            listener(table, items)

    def of(self, table: str, meter: str) -> list[dict[str, Any]]:
        """Datensätze eines Zählers."""
        return [rec for rec in self.data[table].values() if rec.get("m") == meter]

    # ----- Dateien (im Executor aufrufen) -----

    def file_ids(self) -> list[str]:
        """Kennungen aller gespeicherten Dateien."""
        return [path.stem for path in self.files.iterdir() if FILE_ID.fullmatch(path.stem)]

    def file_path(self, file_id: str) -> Path | None:
        """Pfad einer Datei, None wenn es ihn nicht gibt."""
        if not FILE_ID.fullmatch(file_id):
            return None
        for ext in EXT_MIME:
            path = self.files / f"{file_id}.{ext}"
            if path.is_file():
                return path
        return None

    def new_file(self, ext: str) -> Path:
        """Pfad für eine neue Datei."""
        return self.files / f"{uuid.uuid4().hex}.{ext}"

    def _references(self, data: dict[str, Any]) -> dict[str, str]:
        out: dict[str, str] = {}
        for table in WITH_FILES:
            for rec in data[table].values():
                for item in rec.get("files") or []:
                    if isinstance(item, dict) and item.get("id"):
                        out[str(item["id"])] = str(item.get("name") or "Datei")
        return out

    def clean_orphans(self, data: dict[str, Any]) -> None:
        """Dateien löschen, auf die seit einer Woche nichts mehr verweist."""
        if not data["meters"]:
            return
        used = self._references(data)
        for path in self.files.iterdir():
            if (
                FILE_ID.fullmatch(path.stem)
                and path.stem not in used
                and time.time() - path.stat().st_mtime > ORPHAN_AGE
            ):
                path.unlink(missing_ok=True)

    def build_zip(self, data: dict[str, Any]) -> Path:
        """Sicherung mit allen Dateienn als temporäre ZIP-Datei erstellen."""
        used = self._references(data)
        content = {table: data[table] for table in TABLES if table != "settings"}
        head = {
            "app": DOMAIN,
            "version": 1,
            "created": dt_util.now().strftime("%Y-%m-%dT%H:%M"),
        }
        with tempfile.NamedTemporaryFile(
            prefix="zaehlerstaende-", suffix=".zip", delete=False
        ) as handle:
            target = Path(handle.name)
        try:
            with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as archive:
                archive.writestr(
                    "backup.json", json.dumps(head | content, ensure_ascii=False)
                )
                for file_id, name in used.items():
                    if path := self.file_path(file_id):
                        safe = re.sub(r'[\\/:*?"<>|\x00-\x1f]', "_", name)
                        archive.write(
                            path, f"dateien/{file_id}_{safe}", zipfile.ZIP_STORED
                        )
        except BaseException:
            target.unlink(missing_ok=True)
            raise
        return target

    def snapshot(self) -> dict[str, Any]:
        """Flache Kopie, die im Executor gefahrlos gelesen werden kann."""
        return {table: dict(rows) for table, rows in self.data.items()}

"""Wer darf welche Zähler sehen und bearbeiten?

Freigegeben wird je Einheit (Wohnung, Haushalt …). Administratoren dürfen immer
alles. Für alle anderen gilt die Auswahl bei der Einheit. Ohne Auswahl entscheidet
die Einstellung der Integration.
"""

from __future__ import annotations

from collections.abc import Iterable
from typing import Any

from homeassistant.auth.models import User
from homeassistant.exceptions import HomeAssistantError, Unauthorized

from .book import Book
from .const import LINKED, TABLES, WITH_FILES

type Tables = dict[str, dict[str, Any]]


def panel_for_admins_only(book: Book, admin_only: bool) -> bool:
    """Braucht außer Administratoren niemand die Seite?"""
    return admin_only and not any(rec.get("users") for rec in book.data["units"].values())


def file_ids(rows: Iterable[dict[str, Any]]) -> set[str]:
    """Dateien, auf die Datensätze verweisen."""
    return {
        str(item["id"])
        for rec in rows
        for item in rec.get("files") or []
        if isinstance(item, dict) and item.get("id")
    }


class Access:
    """Sicht eines Benutzers auf die Zählerstände."""

    def __init__(self, book: Book, user: User, admin_only: bool) -> None:
        """Sicht vorbereiten."""
        self.book, self.user, self.admin_only = book, user, admin_only

    @property
    def admin(self) -> bool:
        """Darf alles."""
        return self.user.is_admin

    def _open(self, rec: dict[str, Any] | None) -> bool:
        users = rec.get("users") if rec else None
        return self.user.id in users if isinstance(users, list) else not self.admin_only

    def units(self) -> set[str]:
        """Kennungen der erlaubten Einheiten."""
        units = self.book.data["units"]
        return {key for key, rec in units.items() if self.admin or self._open(rec)}

    def _meter_ok(self, rec: dict[str, Any], units: set[str]) -> bool:
        """Zähler ohne (vorhandene) Einheit folgen der allgemeinen Einstellung."""
        unit = rec.get("u")
        if unit and unit in self.book.data["units"]:
            return unit in units
        return self.admin or not self.admin_only

    def meters(self) -> set[str]:
        """Kennungen der erlaubten Zähler."""
        units, meters = self.units(), self.book.data["meters"]
        allowed = {key for key, rec in meters.items() if self._meter_ok(rec, units)}
        if self.admin:
            return allowed
        # Virtuelle Zähler nur zeigen, wenn auch alle Quellzähler sichtbar sind
        return {
            key
            for key in allowed
            if not meters[key].get("virt") or self._sources(meters[key]) <= allowed
        }

    def _sources(self, rec: dict[str, Any]) -> set[str]:
        meters = self.book.data["meters"]
        return {
            str(part.get("m"))
            for part in rec.get("parts") or []
            if isinstance(part, dict) and part.get("m") in meters
        }

    def scope(self) -> tuple[frozenset[str], frozenset[str]]:
        """Alles, wovon die Sicht abhängt."""
        return frozenset(self.units()), frozenset(self.meters())

    def may_open(self) -> bool:
        """Darf die Seite geöffnet werden?"""
        return self.admin or not self.admin_only or bool(self.units())

    def view(
        self,
        table: str,
        items: dict[str, Any],
        scope: tuple[frozenset[str], frozenset[str]],
    ) -> dict[str, Any]:
        """Nur die Datensätze, die der Benutzer sehen darf."""
        if self.admin:
            return items
        units, meters = scope
        if table == "units":
            return {
                key: {k: v for k, v in rec.items() if k != "users"}
                for key, rec in items.items()
                if rec and key in units
            }
        if table == "meters":
            return {key: rec for key, rec in items.items() if rec and key in meters}
        if table in LINKED:
            return {key: rec for key, rec in items.items() if rec and rec.get("m") in meters}
        # Temperatur und Auswahl für die PV-Auswertung braucht die Seite, den Rest nur Administratoren
        return {
            key: {k: rec[k] for k in ("temp", "pv") if k in rec}
            for key, rec in items.items()
            if rec
        }

    def snapshot(self) -> Tables:
        """Alle sichtbaren Daten."""
        scope = self.scope()
        return {
            table: dict(self.view(table, self.book.data[table], scope)) for table in TABLES
        }

    def may_read_file(self, file_id: str) -> bool:
        """Datei eines erlaubten Zählers oder noch nirgends eingetragen."""
        if self.admin:
            return True
        seen = self.snapshot()
        if any(file_id in file_ids(seen[table].values()) for table in WITH_FILES):
            return True
        return not any(
            file_id in file_ids(self.book.data[table].values()) for table in WITH_FILES
        )

    def write(self, table: str, items: dict[str, Any]) -> None:
        """Schreiben, soweit der Benutzer darf."""
        if self.admin:
            self.book.async_write(table, items)
            return
        if any(rec is not None and not isinstance(rec, dict) for rec in items.values()):
            raise HomeAssistantError("Ungültiger Datensatz")
        if table not in ("meters", *LINKED):
            raise Unauthorized
        old = self.book.data[table]
        meters = self.meters()
        for key, rec in items.items():
            if table == "meters":
                self._check_meter(key, rec, old.get(key), meters)
            else:
                for row in (old.get(key), rec):
                    if row is not None and row.get("m") not in meters:
                        raise Unauthorized
            if rec and not all(self.may_read_file(item) for item in file_ids([rec])):
                raise Unauthorized
        self.book.async_write(table, items)

    def _check_meter(
        self,
        key: str,
        rec: dict[str, Any] | None,
        old: dict[str, Any] | None,
        meters: set[str],
    ) -> None:
        # Ganze Zähler zu löschen bleibt Administratoren vorbehalten
        if rec is None or (old is not None and key not in meters):
            raise Unauthorized
        if not self._meter_ok(rec, self.units()) or not self._sources(rec) <= meters:
            raise Unauthorized

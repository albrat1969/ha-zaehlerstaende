"""Daten aus der bisherigen Web-App (verbrauch.php) übernehmen."""

from __future__ import annotations

from pathlib import Path
import re
import sqlite3
import tempfile
from typing import Any

from homeassistant.exceptions import HomeAssistantError

_FILE = re.compile(r"[0-9a-f]{24}\.(jpg|png|webp|gif|pdf)")
_MIME = {
    "jpg": "image/jpeg",
    "png": "image/png",
    "webp": "image/webp",
    "gif": "image/gif",
    "pdf": "application/pdf",
}

# Standardfarben der bisherigen App; nur selbst gewählte Farben werden übernommen
_COLORS = {
    "strom": "#f59e0b",
    "gas": "#ef4444",
    "wasser": "#3b82f6",
    "warmwasser": "#ec4899",
    "waerme": "#f97316",
    "heizoel": "#78716c",
    "pellets": "#a16207",
    "pv": "#eab308",
    "einspeisung": "#22c55e",
    "hkv": "#a855f7",
    "stunden": "#64748b",
    "km": "#0ea5e9",
    "sensor": "#14b8a6",
    "sonstig": "#94a3b8",
}


def _color(row: dict[str, Any]) -> str | None:
    color = str(row["farbe"] or "").lower()
    if not re.fullmatch(r"#[0-9a-f]{6}", color) or color == _COLORS.get(row["typ"]):
        return None
    return color


def _file(name: Any, title: str) -> list[dict[str, str]]:
    """Verweis auf eine Datei aus dem Ordner uploads; die Seite lädt sie danach hoch."""
    if not isinstance(name, str) or not (match := _FILE.fullmatch(name)):
        return []
    return [{"id": name, "name": title, "type": _MIME[match[1]]}]


def _tables(con: sqlite3.Connection) -> dict[str, dict[str, Any]]:
    def rows(table: str) -> list[dict[str, Any]]:
        return [dict(row) for row in con.execute(f"SELECT * FROM {table} ORDER BY id")]

    places = {row["id"]: row for row in rows("objekte")}
    units = {
        f"php-e{row['id']}": {
            "objekt": (places.get(row["objekt_id"]) or {}).get("name") or "Zuhause",
            "adresse": (places.get(row["objekt_id"]) or {}).get("adresse") or None,
            "name": row["name"],
            "personen": row["personen"] or None,
            "flaeche": row["flaeche"],
            "note": row["notiz"] or None,
            "sort": ((places.get(row["objekt_id"]) or {}).get("sort") or 0) * 100
            + (row["sort"] or 0),
        }
        for row in rows("einheiten")
    }
    parts: dict[int, list[dict[str, Any]]] = {}
    for row in rows("virtuell_teile"):
        parts.setdefault(row["zaehler_id"], []).append(
            {"m": f"php-z{row['quelle_id']}", "f": row["faktor"]}
        )
    meters = {
        f"php-z{row['id']}": {
            "u": f"php-e{row['einheit_id']}" if row["einheit_id"] else None,
            "name": row["name"],
            "typ": row["typ"],
            "unit": row["unit"] or None,
            "nummer": row["nummer"] or None,
            "dec": row["nachkomma"],
            "dir": row["richtung"],
            "ht": bool(row["zweitarif"]),
            "faktor": row["faktor"],
            "abrM": row["abr_monat"],
            "abrT": row["abr_tag"],
            "intervall": row["intervall"],
            "aktiv": bool(row["aktiv"]),
            "virt": bool(row["virtuell"]),
            "parts": parts.get(row["id"], []),
            "farbe": _color(row),
            "files": _file(row["foto"], "Zählerfoto.jpg"),
            "note": row["notiz"] or None,
            "sort": row["sort"] or 0,
        }
        for row in rows("zaehler")
    }
    readings = {
        f"php-a{row['id']}": {
            "m": f"php-z{row['zaehler_id']}",
            "d": row["datum"],
            "at": f"{row['datum']}#{row['id']:09d}",
            "s": row["stand"],
            "s2": row["stand2"],
            "t": row["temperatur"],
            "note": row["notiz"] or None,
            "files": _file(row["foto"], f"Zählerfoto {row['datum']}.jpg"),
            "w": bool(row["wechsel"]),
            "a1": row["alt_stand"],
            "a2": row["alt_stand2"],
            "n1": row["neu_start"],
            "n2": row["neu_start2"],
        }
        for row in rows("ablesungen")
    }
    tariffs = {
        f"php-t{row['id']}": {
            "m": f"php-z{row['zaehler_id']}",
            "ab": row["gueltig_ab"],
            "anbieter": row["anbieter"] or None,
            "p": row["preis"],
            "p2": row["preis2"],
            "g": row["grundpreis"],
            "abschlag": row["abschlag"],
            "note": row["notiz"] or None,
        }
        for row in rows("tarife")
    }
    docs = {
        f"php-d{row['id']}": {
            "m": f"php-z{row['zaehler_id']}",
            "title": row["name"] or "Dokument",
            "d": str(row["created"] or "")[:10] or None,
            "files": _file(row["datei"], row["name"] or "Dokument"),
        }
        for row in rows("dokumente")
    }
    return {
        "units": units,
        "meters": meters,
        "readings": readings,
        "tariffs": tariffs,
        "docs": docs,
    }


def convert(content: bytes) -> dict[str, dict[str, Any]]:
    """SQLite-Sicherung lesen (im Executor aufrufen)."""
    with tempfile.TemporaryDirectory(prefix="zaehlerstaende-") as folder:
        path = Path(folder) / "import.sqlite"
        path.write_bytes(content)
        try:
            con = sqlite3.connect(f"file:{path}?mode=ro&immutable=1", uri=True)
            try:
                con.row_factory = sqlite3.Row
                con.execute("PRAGMA trusted_schema = OFF")
                return _tables(con)
            finally:
                con.close()
        except (sqlite3.Error, KeyError, IndexError, TypeError, ValueError) as err:
            raise HomeAssistantError(
                "Diese Datenbank ist keine Sicherung der bisherigen Zähler-App."
            ) from err

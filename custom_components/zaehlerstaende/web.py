"""HTTP- und WebSocket-Schnittstelle für die Seite in der Seitenleiste."""

from __future__ import annotations

from collections import OrderedDict
from http import HTTPStatus
from pathlib import Path
import re
from typing import TYPE_CHECKING, Any
from urllib.parse import quote
import uuid

from aiohttp import web
import voluptuous as vol

from homeassistant.auth.models import User
from homeassistant.components import websocket_api
from homeassistant.components.http import KEY_HASS, KEY_HASS_USER, HomeAssistantView
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError, Unauthorized

from . import convert, drive, history, temperature
from .access import Access, file_ids
from .const import (
    CONF_ADMIN_ONLY,
    DOMAIN,
    EXT_MIME,
    MAX_DATABASE,
    MAX_DOWNLOAD,
    MAX_FILE,
    MIME_EXT,
    TABLES,
    WITH_FILES,
)
from .reminders import async_send

if TYPE_CHECKING:
    from . import ZaehlerEntry

CHUNK = 256 * 1024
SAFE = {"X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=3600"}
_TEMP: OrderedDict[str, tuple[str, str, bytes]] = OrderedDict()


def _access(hass: HomeAssistant, user: User | None, admin: bool = False) -> Access:
    """Sicht des Benutzers liefern und die Berechtigung prüfen."""
    entries: list[ZaehlerEntry] = hass.config_entries.async_loaded_entries(DOMAIN)
    if not entries:
        raise HomeAssistantError("Die Zählerstände sind nicht geladen.")
    if user is None:
        raise Unauthorized
    entry = entries[0]
    access = Access(
        entry.runtime_data.book, user, entry.options.get(CONF_ADMIN_ONLY, True)
    )
    if not access.may_open() or (admin and not access.admin):
        raise Unauthorized
    return access


def _from(request: web.Request, admin: bool = False) -> Access:
    try:
        return _access(request.app[KEY_HASS], request.get(KEY_HASS_USER), admin)
    except Unauthorized as err:
        raise web.HTTPForbidden from err
    except HomeAssistantError as err:
        raise web.HTTPServiceUnavailable from err


def _disposition(name: str, inline: bool = False) -> str:
    kind = "inline" if inline else "attachment"
    return f"{kind}; filename*=UTF-8''{quote(name, safe='')}"


def _sniff(head: bytes) -> str | None:
    """Dateityp am Inhalt erkennen, nicht an der Angabe des Browsers."""
    if head.startswith(b"%PDF-"):
        return "application/pdf"
    if head.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if head.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return "image/webp"
    return None


class UploadView(HomeAssistantView):
    """Foto oder Dokument hochladen."""

    url = "/api/zaehlerstaende/files"
    name = "api:zaehlerstaende:files"

    async def post(self, request: web.Request) -> web.Response:
        """Datei aus dem Anfragekörper speichern."""
        book = _from(request).book
        body = bytearray()
        async for chunk in request.content.iter_chunked(CHUNK):
            body.extend(chunk)
            if len(body) > MAX_FILE:
                return self.json_message(
                    "Die Datei ist zu groß.", HTTPStatus.REQUEST_ENTITY_TOO_LARGE
                )
        mime = _sniff(bytes(body[:16]))
        if mime is None:
            return self.json_message(
                "Dieser Dateityp geht nicht. Möglich sind Fotos und PDF.",
                HTTPStatus.UNSUPPORTED_MEDIA_TYPE,
            )
        path = book.new_file(MIME_EXT[mime])
        await book.hass.async_add_executor_job(path.write_bytes, bytes(body))
        return self.json({"id": path.stem, "sizeBytes": len(body), "contentType": mime})


class FileView(HomeAssistantView):
    """Datei anzeigen oder herunterladen."""

    url = "/api/zaehlerstaende/files/{file_id}/{mode}/{filename}"
    name = "api:zaehlerstaende:file"

    async def get(
        self, request: web.Request, file_id: str, mode: str, filename: str
    ) -> web.StreamResponse:
        """Datei ausliefern."""
        access = _from(request)
        book = access.book
        if not access.may_read_file(file_id):
            raise web.HTTPNotFound
        path = await book.hass.async_add_executor_job(book.file_path, file_id)
        if path is None:
            raise web.HTTPNotFound
        return web.FileResponse(
            path,
            headers=SAFE
            | {
                "Content-Type": EXT_MIME[path.suffix[1:]],
                "Content-Disposition": _disposition(filename, mode == "view"),
            },
        )


class ExportView(HomeAssistantView):
    """Alles, was der Benutzer sehen darf, als ZIP."""

    url = "/api/zaehlerstaende/export/{filename}"
    name = "api:zaehlerstaende:export"

    async def get(self, request: web.Request, filename: str) -> web.StreamResponse:
        """ZIP erstellen und senden."""
        access = _from(request)
        book = access.book
        run = book.hass.async_add_executor_job
        target: Path = await run(book.build_zip, access.snapshot())
        try:
            response = web.StreamResponse(
                headers={
                    "Content-Type": "application/zip",
                    "Content-Length": str((await run(target.stat)).st_size),
                    "Content-Disposition": _disposition(filename),
                }
            )
            await response.prepare(request)
            handle = await run(target.open, "rb")
            try:
                while chunk := await run(handle.read, CHUNK):
                    await response.write(chunk)
            finally:
                await run(handle.close)
            await response.write_eof()
        finally:
            await run(Path.unlink, target, True)
        return response


class TempView(HomeAssistantView):
    """Im Browser erzeugte Dateien (CSV) zum Herunterladen anbieten.

    Die Home-Assistant-App am Handy lädt nur echte Adressen zuverlässig herunter.
    """

    url = "/api/zaehlerstaende/temp/{filename}"
    name = "api:zaehlerstaende:temp"

    async def post(self, request: web.Request, filename: str) -> web.Response:
        """Datei kurz im Arbeitsspeicher ablegen."""
        user = _from(request).user
        body = await request.read()
        key = uuid.uuid4().hex
        _TEMP[key] = (user.id, filename, body)
        while len(_TEMP) > 4:
            _TEMP.popitem(last=False)
        return self.json({"path": f"/api/zaehlerstaende/temp/{key}"})

    async def get(self, request: web.Request, filename: str) -> web.Response:
        """Abgelegte Datei senden."""
        user = _from(request).user
        if (found := _TEMP.get(filename)) is None or found[0] != user.id:
            raise web.HTTPNotFound
        _, name, body = found
        return web.Response(
            body=body,
            headers={
                "Content-Type": "text/csv",
                "Content-Disposition": _disposition(name),
                "X-Content-Type-Options": "nosniff",
            },
        )


class ConvertView(HomeAssistantView):
    """SQLite-Sicherung der bisherigen Web-App in Datensätze umwandeln."""

    url = "/api/zaehlerstaende/convert"
    name = "api:zaehlerstaende:convert"

    async def post(self, request: web.Request) -> web.Response:
        """Umwandeln; gespeichert wird erst nach der Rückfrage auf der Seite."""
        hass = _from(request, admin=True).book.hass
        body = bytearray()
        async for chunk in request.content.iter_chunked(CHUNK):
            body.extend(chunk)
            if len(body) > MAX_DATABASE:
                return self.json_message(
                    "Die Datei ist zu groß.", HTTPStatus.REQUEST_ENTITY_TOO_LARGE
                )
        try:
            return self.json(
                await hass.async_add_executor_job(convert.convert, bytes(body))
            )
        except HomeAssistantError as err:
            return self.json_message(str(err), HTTPStatus.BAD_REQUEST)


class DriveView(HomeAssistantView):
    """Sicherung aus Google Drive holen."""

    url = "/api/zaehlerstaende/drive/{file_id}"
    name = "api:zaehlerstaende:drive"

    async def get(self, request: web.Request, file_id: str) -> web.StreamResponse:
        """Datei durchreichen."""
        book = _from(request, admin=True).book
        if not re.fullmatch(r"[\w-]{5,200}", file_id, re.ASCII):
            raise web.HTTPNotFound
        try:
            source = await drive.async_open(book.hass, file_id)
        except HomeAssistantError as err:
            return self.json_message(str(err), HTTPStatus.BAD_GATEWAY)
        try:
            response = web.StreamResponse(headers={"Content-Type": "application/zip"})
            await response.prepare(request)
            sent = 0
            async for chunk in source.content.iter_chunked(CHUNK):
                sent += len(chunk)
                if sent > MAX_DOWNLOAD:
                    break
                await response.write(chunk)
            await response.write_eof()
        finally:
            source.close()
        return response


@websocket_api.websocket_command({vol.Required("type"): "zaehlerstaende/subscribe"})
@callback
def ws_subscribe(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Gesamten Stand senden, danach nur noch Änderungen."""
    access = _access(hass, connection.user)
    scope = access.scope()
    # Was der Benutzer schon kennt, damit auch Löschungen nur dann gemeldet werden
    known: set[tuple[str, str]] = set()

    @callback
    def send_full() -> None:
        nonlocal scope, known
        scope = access.scope()
        full = access.snapshot()
        known = {(table, key) for table, rows in full.items() for key in rows}
        role = {"admin": access.admin, "adminOnly": access.admin_only}
        connection.send_event(msg["id"], {"full": full, "role": role})

    @callback
    def forward(table: str, items: dict[str, Any]) -> None:
        if access.admin:
            connection.send_event(msg["id"], {"table": table, "items": items})
            return
        if table in ("units", "meters") and access.scope() != scope:
            send_full()
            return
        out = access.view(table, items, scope)
        gone = {key: None for key in items if key not in out and (table, key) in known}
        known.update((table, key) for key in out)
        known.difference_update((table, key) for key in gone)
        if out or gone:
            connection.send_event(msg["id"], {"table": table, "items": out | gone})

    connection.subscriptions[msg["id"]] = access.book.async_listen(forward)
    connection.send_result(msg["id"])
    send_full()


@websocket_api.websocket_command(
    {
        vol.Required("type"): "zaehlerstaende/write",
        vol.Required("table"): vol.In(TABLES),
        vol.Required("items"): dict,
    }
)
@callback
def ws_write(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Datensätze speichern oder löschen."""
    _access(hass, connection.user).write(msg["table"], msg["items"])
    connection.send_result(msg["id"])


@websocket_api.websocket_command({vol.Required("type"): "zaehlerstaende/files"})
@websocket_api.async_response
async def ws_files(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Kennungen der vorhandenen Dateien."""
    access = _access(hass, connection.user)
    found = await hass.async_add_executor_job(access.book.file_ids)
    if not access.admin:
        seen = access.snapshot()
        mine = {item for table in WITH_FILES for item in file_ids(seen[table].values())}
        found = [item for item in found if item in mine]
    connection.send_result(msg["id"], found)


@websocket_api.websocket_command(
    {
        vol.Required("type"): "zaehlerstaende/drive",
        vol.Required("action"): vol.In(("status", "save", "list")),
    }
)
@websocket_api.async_response
async def ws_drive(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Google Drive: Status, sichern, Sicherungen auflisten."""
    access = _access(hass, connection.user, admin=msg["action"] != "status")
    result: Any = None
    if msg["action"] == "status":
        result = access.admin and drive.available(hass)
    elif msg["action"] == "list":
        result = await drive.async_list(hass)
    else:
        await drive.async_save(hass, access.book)
    connection.send_result(msg["id"], result)


@websocket_api.websocket_command({vol.Required("type"): "zaehlerstaende/test_notify"})
@websocket_api.async_response
async def ws_test_notify(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Probenachricht an die gewählten Geräte."""
    book = _access(hass, connection.user, admin=True).book
    await async_send(hass, book, "Zähler ablesen", "So sehen deine Erinnerungen aus.")
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {vol.Required("type"): "zaehlerstaende/temperature", vol.Required("date"): str}
)
@websocket_api.async_response
async def ws_temperature(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Tageshöchsttemperatur vom Wetterdienst."""
    _access(hass, connection.user)
    connection.send_result(msg["id"], await temperature.async_max(hass, msg["date"]))


@websocket_api.websocket_command({vol.Required("type"): "zaehlerstaende/read_now"})
@websocket_api.async_response
async def ws_read_now(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Fällige automatische Ablesungen sofort eintragen."""
    _access(hass, connection.user)
    entry: ZaehlerEntry = hass.config_entries.async_loaded_entries(DOMAIN)[0]
    await entry.runtime_data.calibrator.async_run()
    entry.runtime_data.auto.read()
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): "zaehlerstaende/past",
        vol.Required("meter"): str,
        vol.Optional("save", default=False): bool,
    }
)
@websocket_api.async_response
async def ws_past(
    hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]
) -> None:
    """Frühere Stände aus dem Verlauf des Sensors zählen oder übernehmen."""
    access = _access(hass, connection.user)
    if msg["meter"] not in access.meters():
        raise Unauthorized
    entry: ZaehlerEntry = hass.config_entries.async_loaded_entries(DOMAIN)[0]
    await entry.runtime_data.calibrator.async_run()
    found = await history.async_past(hass, access.book, msg["meter"])
    if found and msg["save"]:
        access.write("readings", found)
    first = min((rec["d"] for rec in found.values()), default=None)
    connection.send_result(msg["id"], {"count": len(found), "first": first})


@callback
def async_register(hass: HomeAssistant) -> None:
    """Schnittstellen einmal je Start anmelden."""
    for view in (UploadView, FileView, ExportView, TempView, ConvertView, DriveView):
        hass.http.register_view(view)
    for command in (
        ws_subscribe,
        ws_write,
        ws_files,
        ws_drive,
        ws_test_notify,
        ws_temperature,
        ws_read_now,
        ws_past,
    ):
        websocket_api.async_register_command(hass, command)

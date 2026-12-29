"""Konstanten der Zählerstände-Integration."""

DOMAIN = "zaehlerstaende"
CONF_ADMIN_ONLY = "admin_only"
PANEL_URL = "zaehlerstaende"

TABLES = ("units", "meters", "readings", "tariffs", "docs", "settings")
LINKED = ("readings", "tariffs", "docs")  # gehören über "m" zu einem Zähler
WITH_FILES = ("meters", "readings", "docs")

# Zählerarten, deren Wert ein Ertrag ist
YIELD = ("pv", "einspeisung")

# Fotos und Dokumente: erlaubte Dateitypen mit Endung
MIME_EXT = {
    "application/pdf": "pdf",
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif",
}
EXT_MIME = {ext: mime for mime, ext in MIME_EXT.items()}
MAX_FILE = 32 * 1024 * 1024
MAX_DATABASE = 200 * 1024 * 1024
MAX_DOWNLOAD = 500 * 1024 * 1024

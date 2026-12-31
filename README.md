# Zählerstände für Home Assistant

Zähler ablesen, Verbrauch und Kosten auswerten, als eigene Seite in der Seitenleiste von Home Assistant.

- Strom, Gas, Wasser, Wärme, PV, Einspeisung, Heizöl, Pellets und weitere Zählerarten, auch mit Hoch- und Niedertarif
- Ablesen von Hand mit Foto, Temperatur und Notiz, oder als Ableserunde über alle fälligen Zähler
- Automatisch ablesen: täglich, wöchentlich oder monatlich aus einem Sensor von Home Assistant, mit Korrekturfaktor und Abgleich, wenn der Sensor anders zählt als der Zähler
- Frühere Stände aus dem Verlauf eines Sensors übernehmen
- PV-Auswertung mit Eigenverbrauch, Autarkie, Ersparnis und Vergütung je Monat und Jahr
- Zählerwechsel und Nachfüllungen, virtuelle Zähler aus anderen Zählern
- Tarife mit Preisänderungen, Abschläge und voraussichtliche Nachzahlung
- Statistik nach Monat, Quartal, Jahr und Abrechnungsjahr, Jahresvergleich, Kostenübersicht, Bericht zum Drucken
- Mehrere Objekte und Einheiten, je Einheit für ausgewählte Benutzer freigegeben
- Sensoren je Zähler, zum Beispiel Zählerstand, Verbrauch und Kosten im Jahr
- Alle Ablesungen als Langzeitstatistik für Dashboards, auch die aus alten Jahren
- Erinnerung ans Ablesen als Benachrichtigung am Handy: jede Woche, am Monatsersten oder Monatsletzten, jedes Quartal, zum Abrechnungsbeginn oder nach Tagen
- Warnung bei auffälligem Verbrauch, durchlaufendem Wasser und ausgefallenen Sensoren
- Import aus der Web-App `verbrauch.php` (SQLite oder ZIP) und aus CSV-Dateien, Export als ZIP und CSV
- Sicherung in Google Drive, wenn die Google-Drive-Integration eingerichtet ist

Benötigt Home Assistant 2026.12 oder neuer.

## Installation

1. In Home Assistant **Einstellungen → Marketplace** öffnen (früher HACS).
2. **Über Link hinzufügen** wählen und die Adresse dieses Repositorys einfügen.
3. **Installieren** wählen und Home Assistant neu starten, falls dazu aufgefordert wird.
4. Unter **Einstellungen → Geräte & Dienste → Integration hinzufügen** nach „Zählerstände“ suchen, falls die Einrichtung nicht von selbst aufgeht.

Ohne Marketplace: den Ordner `custom_components/zaehlerstaende` in den Ordner `custom_components` der Home-Assistant-Konfiguration kopieren, neu starten und mit Schritt 4 weitermachen.

## Daten aus verbrauch.php übernehmen

In der alten App unter **Mehr → Export, Import & Sicherung** das Backup herunterladen und auf der Seite Zählerstände unter **Mehr → Datei importieren** auswählen. Fotos und Dokumente sind in diesem Backup nicht enthalten. Sollen sie mitkommen, den ganzen Ordner `verbrauch_data` vom Webspace in eine ZIP-Datei packen und diese auswählen. Benutzer und Passwörter werden nicht übernommen, es gelten die Benutzer von Home Assistant.

## Korrekturfaktor

Zählt ein Sensor etwas mehr oder weniger als der echte Zähler, berechnet die App den Faktor aus den Ablesungen von Hand und dem Verlauf des Sensors in Home Assistant. Dafür müssen die Ablesungen mindestens 90 Tage auseinanderliegen, bei Ablesungen seit Version 1.2.0 genügen 30 Tage. Beim Zähler lässt sich der Faktor auch fest eintragen.

## Wo liegen die Daten?

Alle Einträge und Fotos liegen nur in deinem Home Assistant (`.storage/zaehlerstaende` und `zaehlerstaende/dateien` im Konfigurationsordner) und sind Teil der normalen Sicherung. Dieses Repository enthält nur den Programmcode.

## Zugriff

Administratoren haben immer Zugriff auf alles. Andere Benutzer sehen und bearbeiten nur Zähler in Einheiten, die für sie freigegeben sind. Die Sensoren sind in Home Assistant für alle Benutzer sichtbar, lassen sich aber je Zähler abschalten.

Die Temperatur kommt auf Wunsch vom Wetterdienst [Open-Meteo](https://open-meteo.com), dafür wird der auf rund einen Kilometer gerundete Standort übermittelt.

## Lizenz

MIT, siehe [LICENSE](LICENSE). Enthält [fflate](https://github.com/101arrowz/fflate) (MIT) und die Schrift Barlow (SIL Open Font License, siehe `frontend/fonts/OFL.txt`).

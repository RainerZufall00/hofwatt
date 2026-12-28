# Hofwatt in Home Assistant

Hofwatt läuft hier komplett in einem Add-on (in neueren Home-Assistant-Versionen heißen Add-ons „Apps“). Den MQTT-Broker stellt das Add-on **Mosquitto broker**, die Zugangsdaten dafür holt sich Hofwatt selbst.

## Mosquitto wird schon von einem anderen Zähler genutzt?

Das stört nicht. Ein Broker verteilt die Nachrichten beliebig vieler Geräte, getrennt nach Topics. Hofwatt liest nur mit, und zwar nur diese beiden Topics:

- `tele/hofwatt_z1/SENSOR`
- `tele/hofwatt_z2/SENSOR`

Alles andere am Broker lässt Hofwatt unberührt. Wichtig ist nur, dass jedes Gerät ein eigenes Topic hat.

**Soll genau dieser schon vorhandene Lesekopf in Hofwatt erscheinen?** Dann muss er unter `hofwatt_z1` bzw. `hofwatt_z2` senden und das Hofwatt-Script benutzen (Schritt 3). In Home Assistant können die bisherigen Sensoren dieses Kopfs dadurch einen neuen Namen bekommen. Automationen und das Energie-Dashboard danach prüfen.

## Einrichtung

1. **Mosquitto broker** installieren und starten, falls noch nicht geschehen.
2. **Hofwatt** installieren. Unter **Konfiguration** eintragen:
   - **Wandlerfaktor** je Zähler (z. B. 250/5 A = 50, ohne Wandler 1). Unsicher? 50 lassen und später korrigieren, das wirkt rückwirkend.
   - **PIN** für die Einstellungen in der App, z. B. 6 Ziffern. Ohne PIN lassen sie sich nur ansehen.

   Dann **starten** und auf der Info-Seite **Watchdog** und **In Seitenleiste anzeigen** einschalten.
3. **Leseköpfe** nach der [Tasmota-Anleitung](https://github.com/RainerZufall00/hofwatt/blob/main/tasmota/README.md) einrichten, mit diesen MQTT-Angaben:
   - Host: IP von Home Assistant, Port 1883
   - Benutzer und Passwort: ein Benutzer von Home Assistant (am besten ein eigener nur für MQTT) oder ein Login aus der Konfiguration des Mosquitto-Add-ons
   - Topic: `hofwatt_z1` bzw. `hofwatt_z2`
4. In Hofwatt unter **Einstellungen** Strompreise und PV-Anlagen eintragen. Bei nur einem Zähler dort unter **Zähler in Betrieb** den anderen abschalten.

Nach etwa einer Minute stehen die ersten Werte in der App. Kommt nichts an, das **Protokoll** von Hofwatt öffnen: Dort muss `Connected [tcp://core-mosquitto:1883]` stehen. Steht im Protokoll von Mosquitto „not authorised“, stimmen Benutzer oder Passwort im Lesekopf nicht.

Wurde das Mosquitto-Add-on neu installiert, Hofwatt einmal neu starten, damit es die neuen Zugangsdaten holt.

## Backup

- **Backup von Home Assistant:** Enthält die Datenbank und die Einstellungen von Hofwatt, wenn das Add-on im Backup ausgewählt ist. Hofwatt wird dafür kurz angehalten. Die Zählerstände laufen im Zähler weiter, es geht also keine Energie verloren. Zurückgeholt wird es über die Wiederherstellung von Home Assistant.
- **Nächtlicher Export um 2:30 Uhr** nach `/share/hofwatt`: Voll-Export (14 Tage, dazu 12 Monatsstände) und eine CSV-Datei pro Tag (für immer). Damit bleiben die Daten auch ohne Hofwatt und ohne Home Assistant lesbar.

Beides liegt zunächst auf demselben Gerät. Backups deshalb zusätzlich woanders ablegen (Einstellungen → System → Backups).

## Umzug von der Synology

1. Add-on einrichten, unter **Konfiguration → Netzwerk** den Port `8428` auf `8428` setzen und neu starten.
2. Am PC das neueste Backup der NAS (`docker/hofwatt/backup/voll/hofwatt-<Datum>.native.gz`) einspielen:

   ```bash
   curl -X POST -H "Content-Encoding: gzip" --data-binary @hofwatt-<Datum>.native.gz http://<HA-IP>:8428/api/v1/import/native
   ```

   (In der Windows-PowerShell `curl.exe` statt `curl` und den Dateinamen samt `@` in Anführungszeichen schreiben.) Mehrfaches Einspielen schadet nicht.
3. Den Port `8428` wieder leeren und neu starten: Er nimmt Messwerte ohne Passwort an.
4. **Einstellungen:** `hofwatt-<Datum>.einstellungen.json` als `einstellungen.json` in den Konfigurationsordner des Add-ons legen (`addon_configs/…_hofwatt`, z. B. mit dem Samba-Add-on, in neueren Versionen `app_configs/…_hofwatt`) und Hofwatt neu starten. Oder in der App neu eintragen.
5. Die Leseköpfe auf Home Assistant umstellen (MQTT-Host, Benutzer, Passwort) und das Projekt auf der NAS stoppen. Einen Lesekopf an zwei Broker gleichzeitig senden zu lassen, geht nicht.

## Zugriff ohne Home Assistant

- **Oberfläche ohne HA-Benutzer:** Unter **Konfiguration → Netzwerk** (evtl. „Deaktivierte Ports anzeigen“ einschalten) bei `8080/tcp` einen Port eintragen, z. B. `8080`, speichern und neu starten. Danach `http://<HA-IP>:8080` öffnen, auf dem Handy auf den Startbildschirm legen. Ansehen kann die Seite dann jeder im Heimnetz ohne Anmeldung, Ändern geht weiterhin nur mit PIN.
- **Grafana:** Port `8428` freigeben und als Prometheus-Datenquelle eintragen.

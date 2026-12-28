# Tasmota-Einrichtung (Hichi IR WiFi)

Ein Hichi-Kopf pro Zähler. Die Köpfe senden **Rohwerte** – also genau das, was auf dem Zählerdisplay steht.
Den Wandlerfaktor rechnet Hofwatt ein (`HOFWATT_FAKTOR_Z1` / `HOFWATT_FAKTOR_Z2` in der Projekt-Konfiguration auf der NAS).

## 1. WLAN und MQTT

In der Tasmota-Weboberfläche des Kopfs:

- **Konfiguration → MQTT**
  - Host: IP der Synology
  - Port: 1883 (bzw. die linke Zahl bei `mosquitto` → `ports:`, falls geändert)
  - Benutzer / Passwort: `MQTT_USER` / `MQTT_PASSWORD` aus der Projekt-Konfiguration (bei mosquitto)
  - Mit dem Home-Assistant-Add-on stattdessen: Host = IP von Home Assistant, Benutzer / Passwort = ein Benutzer von Home Assistant (siehe [homeassistant/DOCS.md](../homeassistant/DOCS.md))
  - Topic: `hofwatt_z1` (Zähler 1) bzw. `hofwatt_z2` (Zähler 2)
  - Full Topic: `%prefix%/%topic%/` (Standard lassen)
- **Konsole**:
  ```
  TelePeriod 10
  ```

## 2. Script

**Werkzeuge → Script bearbeiten**, Haken bei „Script enable“, Inhalt aus [`zaehler.tas`](zaehler.tas) einfügen, speichern.

Das Script ist für beide Köpfe gleich und nutzt den Meter-Namen `SML`. Welcher Zähler es ist, ergibt sich aus dem MQTT-Topic.

Der Empfangspin steht in der Zeile `+1,3,s,0,9600,SML` (hier GPIO3). Bei manchen Hichi-Versionen ist es ein anderer Pin – siehe Aufdruck bzw. Herstellerangabe.

## 3. Prüfen

In der Tasmota-Hauptseite müssen Bezug, Einspeisung und Leistung erscheinen. Dann:

1. **Zählerstand vergleichen:** Der Wert „Bezug“ in Tasmota muss exakt der Anzeige 1.8.0 am Zähler entsprechen (ohne Faktor).
2. **Vorzeichen der Leistung prüfen:** Bei Einspeisung sollte `Leistung` **negativ** sein, bei Bezug positiv. Ist es bei einem Zähler umgekehrt, in der Projekt-Konfiguration eintragen: `HOFWATT_LEISTUNG_INVERTIERT: "z2"` (bzw. `"z1"` oder `"z1,z2"`) bei telegraf und bei app, dann das Projekt neu erstellen.
3. **Telegraf/Datenbank:** In der App muss bei den Zählerständen hinter „Display:“ der Wert vom Zähler stehen.
4. **Wandlerfaktor prüfen (nach ein bis zwei Tagen):** Die Tageswerte in der App müssen zur Anlage passen – 40 kWp Volleinspeisung liefern im Winter etwa 10–60 kWh am Tag, im Sommer höchstens etwa 250 kWh. Rund 50-mal zu viel heißt: Das Display zeigt schon echte Werte, Faktor 1 eintragen. Ein falscher Faktor lässt sich jederzeit in der Projekt-Konfiguration korrigieren, die App rechnet dann alle Daten neu (siehe ZAEHLERWECHSEL.md).

Ohne PIN zeigt der Zähler keine Leistung (16.7.0) und ggf. gerundete Zählerstände. Die PIN gibt es beim Messstellenbetreiber; eingegeben wird sie mit der Taschenlampe an der optischen Schnittstelle.

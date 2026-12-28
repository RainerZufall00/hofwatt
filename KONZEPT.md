# Hofwatt – Konzept

Stand: 13.10.2026. Ergebnis der Konzeptrunde; ersetzt in allen Abweichungen das ursprüngliche Projekt-Markdown („Strom am Hof“).

## Ziel

1. Zwei Stromzähler einer PV-Anlage auf dem Hof dauerhaft erfassen – in einer **Standard-Zeitreihendatenbank**, unabhängig von der eigenen App.
2. Daten für **Nicht-Techniker** verständlich zeigen (Tag / Woche / Monat / Jahr, blättern).
3. Entscheidungsgrundlage liefern: **Lohnt sich ein Akku für den Hof?**

**Grundsatz:** Die App „Hofwatt“ ist nur eine lesende Oberfläche. Fällt sie weg, bleiben alle Daten vollständig und mit Standard-Werkzeugen (Prometheus-API, CSV) lesbar.

## Zähler

| | Zähler 1 (Z1) | Zähler 2 (Z2) |
|---|---|---|
| Zweck | Netzbezug + Überschusseinspeisung (Eigenverbrauchsanlage) | Volleinspeisung |
| Typ | Landis+Gyr E320, Wandlermessung | vermutlich E320 – **offen** |
| Wandlerfaktor | 50 (250/5 A) | **offen** |
| Erfasst | 1.8.0, 2.8.0, 16.7.0 | 1.8.0, 2.8.0, 16.7.0 |

- Betrieb **nur mit PIN** (volle Auflösung, Momentanleistung 16.7.0).
- PV-Anlagen: mehrere Anlagen/Wechselrichter, **100 kWp gesamt: 60 kWp Eigenverbrauchsanlage (hinter Z1), 40 kWp Volleinspeisung (Z2)**, keine Wechselrichter-Schnittstelle.
- Hofverbrauch: ca. **30.000 kWh/Jahr**.

## Architektur

```
Hichi WiFi (Z1) ─┐
                 ├─ MQTT ─ mosquitto (eigener Broker, nur Hofwatt)
Hichi WiFi (Z2) ─┘                │
                               telegraf  (Faktor, Plausibilität, Schema)
                                  │
                           victoriametrics ──── backup (nachts: Export + CSV, Rotation)
                                  │
                            hofwatt-app (read-only, Python/FastAPI + Vanilla JS)
```

Alles läuft als `docker compose` auf der Synology DS220+ (x86). Home Assistant und dessen MQTT-Broker bleiben unberührt.
Zusätzlich (12/2026) gibt es dieselben Dienste als Home-Assistant-Add-on in einem Container (`homeassistant/`), dort mit dem Mosquitto von Home Assistant statt eines eigenen Brokers.

| Dienst | Aufgabe |
|---|---|
| mosquitto | eigener Broker, eigener User; unabhängig von Home Assistant |
| telegraf | `tele/hofwatt_z1/SENSOR` u. a. → VictoriaMetrics; verwirft Werte ≤ 0; schreibt Rohwerte und (für Fremdwerkzeuge) Werte × aktuellem Faktor |
| victoriametrics | Zeitreihen-DB, `-retentionPeriod=100y` |
| backup | nächtlicher Voll-Export (verlustfrei) + CSV, Rotation 14 täglich / 12 monatlich |
| hofwatt-app | Web-Oberfläche, nur lesend über `/api/v1/query(_range)` |

Kein Grafana (README beschreibt die spätere Anbindung).

## Datenmodell

- Tasmota sendet **Rohwerte** (1:1 wie auf dem Zählerdisplay).
- Telegraf schreibt **beides**: Rohwerte und Werte × aktuellem Faktor.
- **Maßgeblich sind die Rohwerte.** Die App rechnet Faktor und Zähler-/Wandlertausch selbst ein (Änderung 12/2026): Eine Korrektur des Faktors in der Konfiguration wirkt rückwirkend, ein späterer Faktorwechsel bricht die Zeitreihe nicht.

```
strom_bezug_kwh_roh{zaehler="z1|z2"}         # Display-Wert, Grundlage der App
strom_einspeisung_kwh_roh{zaehler="z1|z2"}   # z1 = Überschuss, z2 = Volleinspeisung
strom_leistung_w_roh{zaehler="z1|z2"}        # vorzeichenbehaftet, wie vom Zähler
strom_bezug_kwh / strom_einspeisung_kwh      # × Faktor zum Zeitpunkt des Speicherns (für Grafana)
strom_leistung_w                             # × Faktor, + Bezug / − Einspeisung (HOFWATT_LEISTUNG_INVERTIERT berücksichtigt)
```

Offen gehalten für später: `strom_erzeugung_kwh{anlage="…"}` (falls die PV-Erzeugung je gemessen wird).

## Rechenregeln

- Mengen = **Differenz von Zählerständen**, nie Summe von Leistungswerten.
- Intervallgrenzen in **Europe/Berlin** (Mitternacht lokal, korrekt über Sommer-/Winterzeit). Backend holt stündliche Stützwerte und rechnet die Grenzen selbst.
- **Rückgänge** im Zählerstand werden ignoriert (Delta = 0, weiter vom bisherigen Maximum).
- **Wandlerfaktor**: `HOFWATT_FAKTOR_Zx` ist der aktuelle Faktor; eine Korrektur gilt für alle Daten.
- **Zähler- und Wandlertausch** werden explizit eingetragen (Seite „Einstellungen“: Zeitpunkt, Ausbau-/Einbaustände, ggf. alter Faktor), keine Heuristik. Die App setzt den echten Zählerstand nahtlos fort. Passen neue Werte nicht zum bisherigen Stand (Tausch nicht eingetragen), zeigt die App einen Hinweis.
- **Datenlücken** an Grenzen: linear interpolieren, betroffene Balken markieren („enthält Schätzung“).
- Beginnt die Messung mitten im Zeitraum (oder ist der Lesekopf gerade offline), zählt der vorhandene Teil. Der %-Vergleich erscheint nur, wenn der Vorzeitraum vollständig gemessen ist.
- **Netzbezug gesamt** = Bezug Z1 + Bezug Z2 (Z2 = Standby der Wechselrichter), aufgeschlüsselt anzeigen.
- **Hof-Verbrauch** ist nicht berechenbar (PV-Erzeugung der Eigenverbrauchsanlage unbekannt). Gezeigt wird nur Messbares: **Nachtverbrauch / Grundlast** (nachts gilt Verbrauch = Bezug).
- **Vergleich zum Vorzeitraum** bei laufendem Zeitraum über die **gleiche Spanne** (heute bis 11 Uhr vs. gestern bis 11 Uhr).
- **Live-Box** nur, wenn `strom_leistung_w` aktuell vorliegt; sonst ausgeblendet.

## App „Hofwatt“

Design: **Entwurf A „Klar“** (`docs/mockups/a-klar.html`).


- Python/FastAPI-Backend + statisches Vanilla-JS-Frontend; Diagramme als eigenes SVG (keine Chart-Bibliothek, kein CDN).
- Deutsch, hell, ruhig, große Schrift und Touch-Ziele, handytauglich.
- Zugriff: Hof-LAN und vorhandenes VPN, **kein Login**.
- Code-Bezeichner englisch; UI, README, Metriknamen deutsch.

### Nutzung als App (PWA)

- Hauptsächlich auf **Handy (vor allem iPhone) und Tablet** als App auf dem Startbildschirm: Manifest, Icons, Service Worker, Vollbild, Ränder für Notch/Home-Indikator.
- Handy: Navigation (Übersicht / Akku) als Leiste unten, Zeitraum-Steuerung bleibt beim Scrollen oben, Wischen blättert. Tablet/PC: Reiter oben.
- Zugriff vorerst per **HTTP** im LAN/VPN (iPhone: Vollbild-App; Android: Lesezeichen). HTTPS über DSM-Reverse-Proxy kann später nachgerüstet werden (README).

### Übersicht

- Kopf: „Hofwatt“, „Zuletzt aktualisiert vor X s“, Live-Box (Einspeisung / Bezug in kW).
- Zeitraum: Tag | Woche | Monat | Jahr, ◀ Label ▶ (rechts in der Gegenwart deaktiviert; links bis zum ersten Datenpunkt), Button **„Heute“** außerhalb des aktuellen Zeitraums.
- **Kalender** (Tipp aufs Datum): Monatsraster, jeder Tag mit eingespeisten kWh und Farbintensität; Tipp öffnet die Tagesansicht.
- Kacheln: **Eingespeist gesamt** (+ % zum Vorzeitraum), Volleinspeisung (Z2), Überschuss (Z1), Netzbezug (Z1 + Z2).
- Gestapeltes Balkendiagramm: Einspeisung nach oben, Bezug nach unten; Tag → Stunden, Woche/Monat → Tage, Jahr → Monate; Tipp auf Balken zeigt Werte.
- Zählerstände beider Zähler (mit Hinweis auf Faktor).
- Farben: Volleinspeisung dunkelblau, Überschuss hellblau, Netzbezug orange (auch ohne Farbsehen unterscheidbar).

### Akku-Seite „Lohnt sich ein Akku?“

- Simulation auf echten Daten: Akku lädt aus Z1-Überschuss, deckt Z1-Bezug.
- Rechnung **im Browser** auf 5-Minuten-Raster (einmal laden, Regler reagieren sofort).
- Regler: Kapazität (kWh nutzbar), Lade-/Entladeleistung (kW), Strompreis, Einspeisevergütung, Akkupreis (€/kWh); unter „Weitere Annahmen“: Fixkosten, Wirkungsgrad, Alterung, Lebensdauer, laufende Kosten. Vorgaben aus den Einstellungen, Reglerstellungen werden nicht gespeichert.
- Einspeisevergütung je PV-Anlage (Einstellungen): Der Überschuss an Zähler 1 wird nach kWp auf die Anlagen verteilt (§ 24 Abs. 3 EEG). Je Akku-Jahr gilt bis zum EEG-Ende einer Anlage (31.12. des 20. Jahres nach Inbetriebnahme, oder eingetragen) deren Vergütung, danach die „Vergütung nach EEG-Ende“ (Vorgabe 4 ct); im Jahr des Endes anteilig. Ohne eingetragene Anlagen ein fester Wert.
- **Ehrliche Rechnung über die Lebensdauer** (Änderung 12/2026): Wirkungsgrad AC→AC (Vorgabe 88 %), Eigenverbrauch des Speichers (20 W + 1 W/kWh; aus dem Akku, sonst aus dem Netz), Alterung (2 % der Anfangskapazität pro Jahr), Lebensdauer 15 Jahre, laufende Kosten 0,5 % der Anschaffung pro Jahr (Versicherung + Rücklage für Reparaturen nach der Garantie; Wartung fällt kaum an), Anschaffung = 4.000 € fix + 450 €/kWh. Jedes Jahr verläuft wie das gemessene; Preise konstant, keine Zinsen.
- Ergebnis: Ersparnis im 1. Jahr, Amortisation, Ergebnis nach Lebensdauer (Ersparnis − Anschaffung), Kosten je kWh aus dem Akku; Kurve „Ergebnis nach Lebensdauer je Größe“ mit bester Größe; eingestellte Größe markiert.
- Lebensdauer-Werte erst ab 12 Monaten Daten, vorher ausgegraut mit Hinweis; dann nur die Ersparnis im gemessenen Zeitraum.

## Betrieb

- Repo: privates GitHub; NAS liest per **Deploy-Key**.
- **Betrieb als Container-Manager-Projekt** (Änderung 12/2026, Repo öffentlich): `synology/docker-compose.yml` wird in den Synology Container Manager eingefügt, ohne Git-Klon und ohne `.env`. Die Datei ist bewusst schlicht (keine YAML-Anker, kein `x-`-Block, nur ASCII), weil der Container Manager sonst ohne Meldung abbricht; Werte für zwei Dienste (MQTT-Passwort, Faktoren, Vorzeichen, Löschschlüssel) stehen deshalb zweimal, `tests/test_compose.py` prüft die Vorlage. Platzhalter `bitte-aendern`: Mosquitto startet dann nicht, die PIN gilt als nicht gesetzt (die Vorlage ist öffentlich). Projektordner `/volume1/docker/hofwatt` enthält Compose-Datei und Daten (relative Pfade `./victoriametrics`, `./backup`, `./app`, `./mosquitto`; die Unterordner müssen vorher existieren, Docker auf der Synology legt fehlende Bind-Mount-Quellen nicht an); bei der SSH-Variante ist der Ordner ein Git-Klon, die Daten liegen dort getrennt in `/volume1/docker/hofwatt-data`. Wiederherstellen per `restore.sh` im Backup-Container (Terminal im Container Manager).
- **Images:** App, Backup, Mosquitto und Telegraf (je mit eingebauter Konfiguration) baut GitHub Actions bei jedem Push (vorher pytest), Ablage `ghcr.io/rainerzufall00/hofwatt-{app,backup,mosquitto,telegraf}` mit Tag `sha-<7 Zeichen>`, auf `main` zusätzlich `latest`, bei Git-Tags (Releases) der Tag-Name (z. B. `0.9`), nur `linux/amd64` (DS220+). Öffentlich, kein Login nötig.
- Alternative per SSH: Git-Klon + `.env` + `./deploy.sh [commit]`: `git pull --ff-only` (oder Checkout) → `HOFWATT_TAG=sha-<commit>` in die `.env` → `docker compose pull` → `up -d --no-build` → Health-Check → alte Images aufräumen. Fehlt ein Image, baut `deploy.sh` lokal (`build:` bleibt in `docker-compose.yml`). `tests/test_compose.py` prüft, dass beide Compose-Dateien zusammenpassen.
- **Einstellungen** (Änderung 12/2026): Strompreise, PV-Anlagen (EEG-Ende), Akku-Vorgaben und Zählertausch in der App gepflegt (Seite „Einstellungen“, erreichbar über die Fußzeile). Ansehen ohne, Speichern nur mit PIN (`HOFWATT_EINSTELLUNGEN_PIN` in der Konfiguration; nach 10 Fehlversuchen 10 Minuten gesperrt). Prüfung im Backend mit deutschen Fehlermeldungen, Ablage `app/einstellungen.json` im Datenordner (atomar geschrieben, vorige Fassung als `.bak`, nächtlich gesichert), wirksam ohne Neustart. Technik (Faktor, Vorzeichen, Ports, Passwörter) bleibt in der Docker-Konfiguration, weil Telegraf sie braucht.
- **Überwachung** (Änderung 12/2026, `alerts.py`): ab 28 Tagen Messdaten, Vergleich der letzten 7 Tage mit den 28 davor, nur gemessene Stunden, Ergebnis 10 Minuten gecacht, Anzeige oben in der Übersicht (ausblendbar). Ohne Wetterdaten dient die jeweils andere Anlage als „Sonnenmesser“: Volleinspeisung ≈ 0 bei Überschuss an Z1 (≥ 2 h) → Ausfall; ganzer Tag Z2 < 3 % des Üblichen → Ausfall/Schnee; Verhältnis Z2 : Z1-Überschuss mittags (10–15 Uhr) unter 75 % bzw. Z1-Überschuss unter 60 % des Üblichen → Teilausfall; Grundlast 0–4 Uhr +25 % und +0,4 kW über eine Woche oder eine Nacht ≥ 2× → Hinweis mit kWh und € pro Jahr. Mit den Simulatordaten: keine Fehlmeldung an 540 Prüfzeitpunkten, eingebaute Ausfälle erkannt (Teilausfall ab etwa 30–40 %).
- Backup: `backup`-Container nachts – verlustfreier Voll-Export (14 täglich / 12 monatlich) + CSV pro Tag (dauerhaft). Hyper Backup sichert den Backup-Ordner (nicht den laufenden DB-Ordner). `restore.sh` spielt ein Backup zurück (lokal getestet: löschen → wiederherstellen → Summen identisch).

## Entwicklung

- Simulator: 1–2 Jahre Historie direkt in VictoriaMetrics (`/api/v1/import`) + live per MQTT im Tasmota-Format, mit eingebauten Störungen (Lücken, 0-Werte).
- Simulator-Werte: 60 kWp Eigenverbrauch / 40 kWp Volleinspeisung, ~30.000 kWh Verbrauch/Jahr, Lastprofil mit Melkspitzen (Annahme).
- Reihenfolge: Design-Varianten → Auswahl → Stack + Simulator → App → Deploy/Backup → README.

## Liefergegenstände

1. `docker-compose.yml` (mosquitto, telegraf, victoriametrics, backup, hofwatt-app)
2. `telegraf.conf` (MQTT → VictoriaMetrics, Faktor, Rohwerte, Plausibilität)
3. Tasmota-Scripts für beide Zähler (Hichi WiFi)
4. App „Hofwatt“ inkl. Dockerfile
5. Simulator
6. `deploy.sh`, `restore.sh`
7. `README.md`: Einrichtung, Deploy-Key, Backup/Restore, Export ohne App (`/api/v1/export/csv`), Grafana-Anbindung

## Offene Punkte

- [ ] Wandlerfaktor und Typ von Zähler 2
- [ ] PIN beim Messstellenbetreiber
- [ ] Vorzeichen von 16.7.0 an beiden Zählern
- [ ] Tarife: Strompreis, Einspeisevergütung (Überschuss)
- [ ] Freie Ports auf der Synology

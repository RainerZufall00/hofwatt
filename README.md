# Hofwatt

Erfasst die beiden Stromzähler am Hof (Zähler 1: Netzbezug + Überschuss, Zähler 2: Volleinspeisung), speichert die Werte dauerhaft in einer Standard-Zeitreihendatenbank und zeigt sie in einer einfachen App fürs Handy, Tablet und den PC – inklusive Rechner „Lohnt sich ein Akku?“.

**Grundsatz:** Die Daten liegen in VictoriaMetrics. Die App liest nur. Fällt sie weg, sind alle Daten weiter da und mit Standardwerkzeugen lesbar (CSV, Prometheus-API, Grafana). Hintergrund und Entscheidungen: [KONZEPT.md](KONZEPT.md).

```
Hichi-Lesekopf Z1 ─┐
                   ├─ MQTT ─ mosquitto ─ telegraf ─ victoriametrics ─┬─ app (Hofwatt, Port 8080)
Hichi-Lesekopf Z2 ─┘                                                  └─ backup (nachts)
```

| Ordner | Inhalt |
|---|---|
| `app/` | Web-App (Python/FastAPI + HTML/JS), Tests |
| `telegraf/`, `mosquitto/` | Konfiguration der Datenkette |
| `tasmota/` | Scripts und Anleitung für die Leseköpfe |
| `backup/` | Backup-Dienst |
| `simulator/` | Testdaten für die Entwicklung |
| `docs/mockups/` | Designentwürfe aus der Konzeptphase (Archiv, wird nicht mehr gepflegt) |

---

## Einrichtung auf der Synology

Einmalig, dauert etwa 30 Minuten. Alles Weitere läuft danach über `./deploy.sh`.

### 1. Vorbereitung im DSM

1. **Paket-Zentrum:** „Container Manager“ und „Git Server“ installieren (Git Server liefert den Befehl `git`).
2. **Systemsteuerung → Terminal & SNMP:** SSH aktivieren.
3. **File Station:** Im Ordner `docker` zwei Ordner anlegen: `hofwatt` (Programm) und `hofwatt-data` (Daten).

### 2. Zugriff auf das GitHub-Repo (Deploy-Key)

Per SSH auf der NAS anmelden (`ssh <benutzer>@<NAS-IP>`), dann:

```bash
ssh-keygen -t ed25519 -f ~/.ssh/hofwatt_deploy -N "" -C "hofwatt-nas"
```

```bash
printf 'Host github.com\n  IdentityFile ~/.ssh/hofwatt_deploy\n  IdentitiesOnly yes\n' >> ~/.ssh/config && chmod 600 ~/.ssh/config
```

```bash
cat ~/.ssh/hofwatt_deploy.pub
```

Den ausgegebenen Schlüssel bei GitHub eintragen: Repo → **Settings → Deploy keys → Add deploy key**, Haken bei „Allow write access“ **nicht** setzen.

### 3. Code holen und einstellen

```bash
git clone git@github.com:RainerZufall00/hofwatt.git /volume1/docker/hofwatt
```

```bash
cd /volume1/docker/hofwatt && cp .env.example .env && vi .env
```

In der `.env` mindestens anpassen:

- `MQTT_PASSWORD` – eigenes Passwort (brauchen auch die Leseköpfe)
- `HOFWATT_FAKTOR_Z2` – Wandlerfaktor von Zähler 2, sobald bekannt (lässt sich später jederzeit korrigieren, siehe „Wandlerfaktor und Zählertausch“)
- `HOFWATT_STROMPREIS_CT`, `HOFWATT_EINSPEISEVERGUETUNG_CT` – eure Tarife (Vorgaben für den Akku-Rechner)
- Ports, falls 8080, 8428 oder 1883 auf der NAS schon belegt sind

### 4. Starten

```bash
./deploy.sh
```

Das Skript holt den aktuellen Stand, baut die App, startet alle Dienste und prüft, ob sie laufen. Am Ende steht die Adresse der App.

### 5. Leseköpfe einrichten

Siehe [tasmota/README.md](tasmota/README.md). Danach nach einer Minute die App öffnen – „Zuletzt aktualisiert vor … s“ zeigt, dass Daten ankommen.

---

## Aktualisieren und zurückrollen

```bash
cd /volume1/docker/hofwatt && ./deploy.sh
```

Falls eine neue Version Probleme macht, auf einen älteren Stand zurück (Commit-Kennung aus `git log --oneline`):

```bash
./deploy.sh a1b2c3d
```

Die Messdaten bleiben dabei immer unberührt – sie liegen getrennt in `hofwatt-data`.

---

## Wandlerfaktor und Zählertausch

Gespeichert werden immer die **Display-Werte** der Zähler. Den Wandlerfaktor rechnet die App erst beim Anzeigen ein. Deshalb lässt sich alles nachträglich richtigstellen. Nach jeder Änderung in der `.env`: `./deploy.sh`.

### Faktor war falsch eingetragen

`HOFWATT_FAKTOR_Z1` bzw. `HOFWATT_FAKTOR_Z2` in der `.env` korrigieren, `./deploy.sh` – fertig. Die App zeigt danach **alle** Daten, auch die alten, mit dem neuen Faktor.

**Faktor prüfen:** Die Volleinspeisung eines Tages muss zur Anlage passen. 40 kWp liefern im Winter etwa 10–60 kWh am Tag, im Sommer höchstens etwa 250 kWh. Ist der Wert in der App rund 50-mal zu groß, zeigt der Zähler schon echte Werte – dann ist der Faktor 1.

### Zählertausch durch den Messstellenbetreiber

1. Wechselprotokoll aufheben bzw. Stände abfotografieren: Ausbau-Stände des alten Zählers (1.8.0 Bezug, 2.8.0 Einspeisung), Einbau-Stände des neuen Zählers und die Uhrzeit.
2. Lesekopf auf den neuen Zähler setzen. Für die volle Auflösung und die Leistung braucht der neue Zähler wieder die **PIN** (siehe [tasmota/README.md](tasmota/README.md)).
3. In der `.env` eintragen (eine Zeile, Display-Werte ohne Faktor):
   ```
   HOFWATT_ZAEHLERTAUSCH=[{"zaehler":"z1","ab":"2028-05-02 10:00","alt":{"bezug_kwh":2781.4,"einspeisung_kwh":2641.2},"neu":{"bezug_kwh":0,"einspeisung_kwh":0}}]
   ```
4. `./deploy.sh`. Die App setzt den neuen Zähler nahtlos an den alten an; Tag, Monat und Jahr stimmen weiter. Nur die Minuten, in denen kein Zähler eingebaut war, fehlen (der Balken trägt dann ein „≈“).

Solange der Tausch nicht eingetragen ist, zeigt die App einen Hinweis („Die neuen Werte von Zähler 1 passen nicht zum bisherigen Zählerstand …“) und zählt die neuen Werte nicht mit. Verloren geht nichts: Sobald der Eintrag da ist, wird alles nachträglich richtig berechnet.

### Wandlertausch (neuer Faktor ab einem bestimmten Tag)

Der Zähler bleibt, nur der Faktor ändert sich. In der `.env` den **neuen** Faktor bei `HOFWATT_FAKTOR_Zx` eintragen und den **alten** Faktor im Tauscheintrag, mit den Display-Ständen zum Zeitpunkt des Tauschs:

```
HOFWATT_FAKTOR_Z2=40
HOFWATT_ZAEHLERTAUSCH=[{"zaehler":"z2","ab":"2029-03-15 09:00","faktor_alt":50,"alt":{"bezug_kwh":12.4,"einspeisung_kwh":2820.7}}]
```

Mehrere Tausche nacheinander kommen als Liste in dieselbe Zeile: `[{…},{…}]`. Weitere Beispiele stehen in `.env.example`. Ist ein Eintrag fehlerhaft, startet die App nicht und `./deploy.sh` meldet einen Fehler; die Ursache steht dann im Log: `sudo docker compose logs --tail 20 app`.

---

## App aufs Handy und Tablet

Die App ist eine Web-App (PWA) und wird wie eine normale App auf den Startbildschirm gelegt:

- **iPhone / iPad:** In Safari `http://<NAS-IP>:8080` öffnen → Teilen-Symbol → **„Zum Home-Bildschirm“**. Startet danach im Vollbild wie eine App.
- **Android:** In Chrome öffnen → Menü ⋮ → **„Zum Startbildschirm hinzufügen“**. Ohne HTTPS ist das ein Lesezeichen, das im Browser aufgeht (siehe „HTTPS nachrüsten“ unten).
- **Unterwegs:** über das vorhandene VPN ins Hofnetz, dann dieselbe Adresse.

Bedienung: Zeitraum oben wählen, mit ◀ ▶ oder Wischen blättern, aufs Datum tippen für den Kalender, „Heute“ springt zurück. Auf einen Balken tippen zeigt die genauen Werte.

---

## Backup

Der Dienst `backup` sichert jede Nacht um 2:30 Uhr nach `hofwatt-data/backup/`:

| Ordner | Inhalt | Aufbewahrung |
|---|---|---|
| `voll/` | kompletter, verlustfreier Export (für `restore.sh`) | 14 Tage |
| `monat/` | Stand am Monatsersten | 12 Monate |
| `csv/<Jahr>/` | eine lesbare CSV-Datei pro Tag (Zeit in UTC); fehlt eine, wird sie bis zu 7 Tage später nachgeholt | für immer |

Ist die Datenbank beim Backup nicht erreichbar, bricht es ab (Meldung im Log von `backup`): Es entsteht keine leere Datei und die vorhandenen Backups bleiben erhalten.

**Hyper Backup:** den Ordner `docker/hofwatt-data/backup` sichern – **nicht** `hofwatt-data/victoriametrics`, denn die laufende Datenbank lässt sich so nicht konsistent kopieren.

Backup sofort auslösen:

```bash
sudo docker compose exec backup /usr/local/bin/backup.sh
```

### Wiederherstellen

Daten aus einem Backup ergänzen (vorhandene Werte bleiben, doppelte werden zusammengeführt):

```bash
./restore.sh /volume1/docker/hofwatt-data/backup/voll/hofwatt-2026-10-13.native.gz
```

Alles löschen und durch das Backup ersetzen (z. B. auf einer neuen NAS):

```bash
./restore.sh /volume1/docker/hofwatt-data/backup/voll/hofwatt-2026-10-13.native.gz --leeren
```

---

## Daten ohne die App nutzen

Die Datenbank ist im Heimnetz unter `http://<NAS-IP>:8428` erreichbar (Port `VM_PORT`). Lesen geht ohne Passwort, Löschen nur mit dem Schlüssel `VM_DELETE_KEY` aus der `.env`.

**Messreihen** (Tag `zaehler` = `z1` oder `z2`):

```
strom_bezug_kwh_roh        strom_bezug_kwh
strom_einspeisung_kwh_roh  strom_einspeisung_kwh         # z1 = Überschuss, z2 = Volleinspeisung
strom_leistung_w_roh       strom_leistung_w              # + Bezug, − Einspeisung
```

- `*_roh` sind die **Display-Werte** – sie stimmen immer und sind die Grundlage der App.
- Die Reihen ohne `_roh` sind beim Speichern mit dem damals eingetragenen Faktor multipliziert (bequem für Grafana). Wurde der Faktor später korrigiert oder ein Zähler getauscht, stimmen sie für die Zeit davor nicht bzw. machen beim Tausch einen Sprung. Für genaue Auswertungen über lange Zeiträume daher `*_roh` × Faktor nehmen.

**Alles als CSV exportieren** (z. B. für Excel):

```bash
curl -G 'http://<NAS-IP>:8428/api/v1/export/csv' --data-urlencode 'match[]={__name__=~"strom_.*"}' --data-urlencode 'format=__name__,zaehler,__timestamp__:rfc3339,__value__' > hofwatt.csv
```

**Aktueller Zählerstand** (Prometheus-API):

```bash
curl -G 'http://<NAS-IP>:8428/api/v1/query' --data-urlencode 'query=strom_einspeisung_kwh'
```

Mengen für einen Zeitraum immer als **Differenz der Zählerstände** berechnen (Stand am Ende − Stand am Anfang), nicht durch Aufsummieren der Leistung.

### Grafana anbinden

Grafana (z. B. als eigener Container) → **Verbindungen → Datenquelle hinzufügen → Prometheus**, URL `http://<NAS-IP>:8428`. Beispielabfragen:

- Einspeisung pro Stunde: `increase(strom_einspeisung_kwh[1h])`
- Leistung: `strom_leistung_w`

---

## Einstellungen (.env)

| Variable | Bedeutung |
|---|---|
| `HOFWATT_DATA` | Ablage für Datenbank, Backups, MQTT (NAS: `/volume1/docker/hofwatt-data`) |
| `APP_PORT`, `VM_PORT`, `MQTT_PORT` | Ports auf der NAS |
| `MQTT_USER`, `MQTT_PASSWORD` | Zugang zum eigenen MQTT-Broker (Leseköpfe + Telegraf) |
| `VM_DELETE_KEY` | Schlüssel zum Löschen in der Datenbank; legt `deploy.sh` selbst an |
| `HOFWATT_FAKTOR_Z1`, `HOFWATT_FAKTOR_Z2` | aktuelle Wandlerfaktoren; eine Korrektur wirkt auf alle Daten |
| `HOFWATT_MAX_KW` | größte mögliche Leistung; größere Sprünge im Zählerstand gelten als Lesefehler |
| `HOFWATT_LEISTUNG_INVERTIERT` | Zähler mit umgekehrtem Vorzeichen bei der Leistung, z. B. `z2` (gilt für neu gespeicherte Werte und die App) |
| `HOFWATT_ZAEHLERTAUSCH` | Zähler- und Wandlertausche (siehe „Wandlerfaktor und Zählertausch“, Beispiele in `.env.example`) |
| `HOFWATT_STROMPREIS_CT`, `HOFWATT_EINSPEISEVERGUETUNG_CT`, `HOFWATT_AKKUPREIS_EUR_KWH` | Vorgaben für den Akku-Rechner |
| `BACKUP_KEEP_DAILY`, `BACKUP_KEEP_MONTHLY` | Aufbewahrung der Voll-Backups |

Nach einer Änderung: `./deploy.sh`.

---

## Wenn etwas nicht stimmt

- **App zeigt „Zähler … sendet gerade keine Daten“:** Lesekopf hat kein WLAN/Strom oder sitzt nicht richtig. Tasmota-Weboberfläche des Kopfs öffnen.
- **Logs ansehen:** `sudo docker compose logs --tail 50 telegraf` (oder `app`, `mosquitto`, `victoriametrics`).
- **Werte unplausibel:** Display-Wert am Zähler × Faktor mit dem Zählerstand in der App vergleichen; in der App steht der Display-Wert klein darunter. Ist der Faktor falsch, siehe „Wandlerfaktor und Zählertausch“.
- **„Die neuen Werte von Zähler … passen nicht zum bisherigen Zählerstand“:** meist ein Zählertausch, der noch nicht in der `.env` steht (siehe oben). Sonst sitzt der Lesekopf evtl. auf dem falschen Zähler.
- **„≈“ an einem Balken:** In diesem Zeitraum fehlten Messwerte; der Wert ist gleichmäßig verteilt geschätzt. Die Summe über die Lücke stimmt trotzdem.

---

## HTTPS nachrüsten (optional, für Android)

Für eine echte App-Installation auf Android und den Offline-Start braucht die App HTTPS:

1. **Systemsteuerung → Externer Zugriff → DDNS:** eine kostenlose Adresse `<name>.synology.me` anlegen.
2. **Systemsteuerung → Sicherheit → Zertifikat → Hinzufügen:** Let's-Encrypt-Zertifikat für `<name>.synology.me` inkl. Platzhalter `*.<name>.synology.me`.
3. **Systemsteuerung → Anmeldeportal → Erweitert → Reverse Proxy → Erstellen:** Quelle `HTTPS`, `hofwatt.<name>.synology.me`, Port 443 → Ziel `HTTP`, `localhost`, Port `8080`.
4. **Im Router (z. B. Fritzbox → Heimnetz → Netzwerk → DNS-Rebind-Schutz):** `<name>.synology.me` als Ausnahme eintragen und sicherstellen, dass die Adresse im Heimnetz zur NAS führt. Port 443 muss **nicht** ins Internet freigegeben werden, wenn der Zugriff von außen ohnehin per VPN läuft.

Danach `https://hofwatt.<name>.synology.me` aufrufen und die App erneut auf den Startbildschirm legen.

---

## Entwicklung

Lokal mit Docker (Simulator erzeugt ~1,5 Jahre Testdaten und sendet danach live):

```bash
cp .env.example .env
```

In der `.env` `HOFWATT_DATA=./data` setzen, dann:

```bash
docker compose --profile dev up -d --build
```

App: http://localhost:8080 · Datenbank: http://localhost:8428/vmui

Tests:

```bash
docker run --rm -v "$PWD/app":/app -w /app python:3.12-slim sh -c "pip install -q -r requirements.txt pytest && python -m pytest -q tests"
```

App-Icons neu erzeugen: `python3 scripts/make_icons.py`

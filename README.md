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
| `telegraf/`, `mosquitto/` | Konfiguration der Datenkette (landet im jeweiligen Image) |
| `synology/docker-compose.yml` | Projekt-Datei zum Einfügen in den Synology Container Manager |
| `homeassistant/`, `repository.yaml` | Hofwatt als Add-on für Home Assistant |
| `tasmota/` | Scripts und Anleitung für die Leseköpfe |
| `ZAEHLERWECHSEL.md` | Anleitung: Faktor ändern, Zähler- oder Wandlertausch |
| `TEST-CHECKLISTE.md` | Was bei der ersten Inbetriebnahme zu prüfen ist |
| `backup/` | Backup-Dienst |
| `simulator/` | Testdaten für die Entwicklung |
| `docs/mockups/` | Designentwürfe aus der Konzeptphase (Archiv, wird nicht mehr gepflegt) |

**Zwei Wege zur Installation:** auf der [Synology](#einrichtung-auf-der-synology) mit eigenem MQTT-Broker oder als [Add-on in Home Assistant](#einrichtung-in-home-assistant) mit dem Broker, der dort schon läuft. Beide haben dieselben Funktionen, man braucht nur einen.

---

## Einrichtung in Home Assistant

Braucht Home Assistant OS (oder Supervised) auf einem 64-Bit-Gerät, z. B. Raspberry Pi 4/5, Home Assistant Green oder einem Mini-PC. Home Assistant als reiner Docker-Container kennt keine Add-ons, dann den Weg über Docker Compose nehmen. Das Add-on ist neu und noch als experimentell gekennzeichnet.

1. **Einstellungen → Add-ons → Add-on-Store** (in neueren Versionen **Apps → App-Store**) → ⋮ → **Repositories** → `https://github.com/RainerZufall00/hofwatt` hinzufügen.
2. **Hofwatt** installieren und nach der Anleitung im Reiter **Dokumentation** einrichten ([homeassistant/DOCS.md](homeassistant/DOCS.md), auch für den Umzug von der Synology).

Hängt am Mosquitto von Home Assistant schon ein anderer Stromzähler, stört das nicht: Hofwatt liest nur die Topics `tele/hofwatt_z1/SENSOR` und `tele/hofwatt_z2/SENSOR` mit.

Updates bietet Home Assistant von selbst an.

---

## Einrichtung auf der Synology

Einmalig, dauert etwa 20 Minuten, alles in der DSM-Oberfläche (kein SSH nötig). Was man dabei und in den ersten Wochen prüfen sollte, steht zum Abhaken in [TEST-CHECKLISTE.md](TEST-CHECKLISTE.md).

### Was installiert wird

Hofwatt besteht aus fünf Docker-Containern, die als **Projekt im Container Manager** zusammen laufen. Alle Images werden fertig geladen, auf der NAS wird nichts gebaut:

| Container | Aufgabe | Image | Port auf der NAS |
|---|---|---|---|
| `mosquitto` | MQTT-Broker, empfängt die Werte der Leseköpfe | `ghcr.io/rainerzufall00/hofwatt-mosquitto` | `1883` |
| `telegraf` | liest MQTT und schreibt in die Datenbank | `ghcr.io/rainerzufall00/hofwatt-telegraf` | – |
| `victoriametrics` | Zeitreihendatenbank, hält alle Messwerte | `victoriametrics/victoria-metrics` | `8428` (nur auf der NAS selbst) |
| `app` | die Hofwatt-App | `ghcr.io/rainerzufall00/hofwatt-app` | `8080` |
| `backup` | nächtliches Backup | `ghcr.io/rainerzufall00/hofwatt-backup` | – |

Die vier `hofwatt-*`-Images (und das Add-on `hofwatt-homeassistant`) baut GitHub bei jeder Änderung selbst (`.github/workflows/images.yml`, vorher laufen die Tests), mit der Konfiguration schon darin. Deshalb braucht das Projekt auf der NAS nur eine einzige Datei: [`synology/docker-compose.yml`](synology/docker-compose.yml).

Alles liegt im Projektordner `/volume1/docker/hofwatt`:

- `docker-compose.yml` – die Projekt-Konfiguration (legt der Container Manager an)
- `victoriametrics/` – die Datenbank
- `backup/` – die nächtlichen Backups. **Das ist der wertvolle Teil**, der per Hyper Backup extern gesichert wird.
- `app/` – die Einstellungen der App (Preise, PV-Anlagen, Zählertausch)
- `mosquitto/` – Zwischenspeicher des MQTT-Brokers

Die Unterordner werden in Schritt 2 angelegt.

### 1. Voraussetzungen

1. **DSM 7.2 oder neuer**, im **Paket-Zentrum** den **Container Manager** installieren.
2. **Feste IP für die NAS:** im Router (z. B. Fritzbox → Heimnetz → Netzwerk → Gerät → „Diesem Netzwerkgerät immer die gleiche IPv4-Adresse zuweisen“). Die Leseköpfe senden an diese Adresse.
3. **Ports:** Hofwatt braucht 8080 (App), 1883 (MQTT) und nur auf der NAS selbst 8428 (Datenbank). Läuft auf der NAS schon ein anderer MQTT-Broker (z. B. von Home Assistant) oder etwas auf 8080, in Schritt 3 nur die **linke** Zahl ändern (z. B. `"1884:1883"`) und den Port später auch in Tasmota eintragen.

### 2. Ordner anlegen

In der **File Station** im freigegebenen Ordner `docker` den Ordner **`hofwatt`** anlegen und darin die vier Unterordner (fehlt `docker`, unter Systemsteuerung → Freigegebener Ordner erstellen):

```
docker/hofwatt
docker/hofwatt/victoriametrics
docker/hofwatt/mosquitto
docker/hofwatt/app
docker/hofwatt/backup
```

Die Unterordner sind Pflicht: Docker auf der Synology legt sie nicht selbst an, sonst bricht der Start mit „Bind mount failed … does not exist“ ab.

### 3. Projekt im Container Manager anlegen

1. **Container Manager → Projekt → Erstellen**
2. **Projektname:** `hofwatt` · **Pfad:** `/docker/hofwatt` · **Quelle:** „docker-compose.yml erstellen“
3. In das Textfeld den kompletten Inhalt von [`synology/docker-compose.yml`](synology/docker-compose.yml) kopieren (Rohfassung zum Kopieren: <https://raw.githubusercontent.com/RainerZufall00/hofwatt/main/synology/docker-compose.yml>).
4. Die Zeilen mit **EINSTELLUNG** anpassen. Werte, die zwei Dienste brauchen, stehen zweimal und müssen an beiden Stellen gleich sein:
   - `MQTT_PASSWORD` bei **mosquitto und telegraf** – eigenes Passwort, **Pflicht** (brauchen auch die Leseköpfe). Bleibt `bitte-aendern` stehen, startet der MQTT-Broker nicht.
   - `HOFWATT_EINSTELLUNGEN_PIN` bei **app** – eigene PIN, z. B. 6 Ziffern. Mit `bitte-aendern` lassen sich die Einstellungen in der App nur ansehen.
   - `HOFWATT_FAKTOR_Z1`, `HOFWATT_FAKTOR_Z2` bei **telegraf und app** – Wandlerfaktoren (z. B. 250/5 A → 50). Unsicher? Erst einmal 50 lassen, später korrigieren – die App rechnet dann alle Daten neu ([ZAEHLERWECHSEL.md](ZAEHLERWECHSEL.md)).
   - `-deleteAuthKey=…` bei **victoriametrics** und `VM_DELETE_KEY` bei **backup** – eine beliebige lange Zeichenfolge (Buchstaben und Ziffern), schützt die Datenbank vor dem Löschen.
5. **Weiter** → „Web-Portal über Web Station einrichten“ **nicht** anhaken → **Weiter** → Haken bei „Projekt nach Erstellung starten“ → **Fertig**.

Der Container Manager lädt jetzt die Images (beim ersten Mal 2–5 Minuten) und startet alles. Die eingetragenen Werte stehen nur auf der NAS, nicht bei GitHub.

**Fehler „denied“ oder „unauthorized“ beim Laden:** Die Images bei GitHub sind nicht öffentlich. Auf github.com → Profil → **Packages** → jedes `hofwatt-*`-Paket → **Package settings** → **Change visibility** → **Public**.

### 4. Prüfen, ob alles läuft

**Container Manager → Projekt → hofwatt:** Alle fünf Container müssen „Wird ausgeführt“ zeigen. Dann im Browser `http://<NAS-IP>:8080` öffnen – ohne Leseköpfe steht dort „Noch keine Daten“, das ist richtig.

Startet ein Container immer wieder neu: **Container → Container anklicken → Protokoll**. Dort steht die Ursache, z. B. beim MQTT-Broker „MQTT_PASSWORD … steht noch auf bitte-aendern“.

**Firewall:** Ist in DSM die Firewall aktiv (Systemsteuerung → Sicherheit → Firewall), die Ports 8080 und 1883 für das Heimnetz freigeben, 8428 nur, wenn Grafana o. Ä. von einem anderen Gerät zugreifen soll (siehe [Daten ohne die App nutzen](#daten-ohne-die-app-nutzen)).

### 5. Einstellungen in der App

In der App ganz unten auf **Einstellungen** tippen (oder `http://<NAS-IP>:8080/#einstellungen`), PIN eingeben, **Bearbeiten**:

- **Zähler:** Hat der Hof nur einen Zähler (oder nur einen Lesekopf), hier den anderen abschalten. Er wird dann nicht angezeigt, mitgerechnet oder überwacht; gespeicherte Messwerte bleiben erhalten.
- **Strompreise:** Arbeitspreis für den Netzbezug und die Vergütung nach Ende der EEG-Vergütung (netto)
- **PV-Anlagen:** jede Anlage einzeln mit Zähler, kWp, EEG-Vergütung und Inbetriebnahme. Das Ende der EEG-Vergütung rechnet die App selbst aus (31.12. des 20. Jahres), es lässt sich aber auch eintragen. Der Akku-Rechner nutzt die Anlagen an Zähler 1.
- **Vorgaben für den Akku-Rechner:** Akkupreis, Fixkosten, Wirkungsgrad, Alterung, Lebensdauer, laufende Kosten
- **Zähler- und Wandlertausch:** siehe [ZAEHLERWECHSEL.md](ZAEHLERWECHSEL.md)

Gespeichert wird in `docker/hofwatt/app/einstellungen.json`, die nächtlich mitgesichert wird. Änderungen wirken sofort, ohne Neustart. Wandlerfaktor, Vorzeichen der Leistung, Ports und Passwörter stehen in der Projekt-Konfiguration (die Seite zeigt sie unter „Technik“ nur an), weil auch Telegraf sie braucht.

### 6. Leseköpfe einrichten

Siehe [tasmota/README.md](tasmota/README.md): MQTT-Server = IP der NAS, Port 1883, Benutzer `hofwatt` und das `MQTT_PASSWORD` aus Schritt 3, Topic `hofwatt_z1` bzw. `hofwatt_z2`.

Nach einer Minute die App öffnen – „Zuletzt aktualisiert vor … s“ und die Zählerstände unten zeigen, dass alles durchläuft. Den Display-Wert am Zähler mit dem kleinen „Display: …“ unter dem Zählerstand vergleichen.

Kommt nichts an: **Container → hofwatt-mosquitto-1 → Protokoll**. Steht dort „not authorised“, stimmen Benutzer oder Passwort in Tasmota nicht.

### 7. App aufs Handy

Siehe [App aufs Handy und Tablet](#app-aufs-handy-und-tablet).

### 8. Am nächsten Morgen

- **Backup prüfen:** Es läuft nachts um 2:30 Uhr. In der File Station unter `docker/hofwatt/backup/voll` müssen `hofwatt-<Datum>.native.gz` (und, sobald etwas gespeichert wurde, `hofwatt-<Datum>.einstellungen.json`) liegen.
- **Hyper Backup** einrichten: den Ordner `docker/hofwatt/backup` auf ein externes Ziel sichern (siehe [Backup](#backup)).
- Nach ein bis zwei Tagen **Wandlerfaktor plausibel?** (siehe tasmota/README.md, Punkt „Prüfen“).
- Alles Weitere für die Testphase (Gegenprobe von Hand, Ausfall testen, nach 4 Wochen, nach 12 Monaten): [TEST-CHECKLISTE.md](TEST-CHECKLISTE.md).

### Bedienung im Container Manager

| Was | Wo |
|---|---|
| Status | Projekt → hofwatt |
| Protokoll eines Dienstes | Container → z. B. `hofwatt-app-1` → Protokoll |
| Neu starten | Projekt → hofwatt → Aktion → Stoppen, dann Starten |
| Einstellung ändern (Passwort, PIN, Faktor, Vorzeichen, Ports) | Projekt → hofwatt → Stoppen → Registerkarte **YAML-Konfiguration** → Bearbeiten (doppelte Werte an beiden Stellen) → Speichern → Projekt **Erstellen** bzw. Starten (die Container werden mit den neuen Werten neu angelegt) |
| Backup sofort auslösen | Container → `hofwatt-backup-1` → Terminal → Erstellen ▸ **Mit Befehl starten**: `backup.sh` |

Die Container nicht einzeln über „Container“ löschen oder bearbeiten, immer über das Projekt. Die Daten in den Unterordnern von `docker/hofwatt` bleiben erhalten, wenn Container oder Images neu angelegt werden.

---

## Aktualisieren und zurückrollen

Neue Versionen erscheinen auf GitHub unter **Releases**; das Projekt lädt mit `latest` immer den neuesten Stand von `main`.

**Aktualisieren:**

1. Container Manager → **Projekt → hofwatt → Aktion → Stoppen**
2. **Image:** die vier Images `ghcr.io/rainerzufall00/hofwatt-…` markieren → **Löschen**
3. **Projekt → hofwatt → Aktion → Erstellen** – lädt die neuen Images und startet.

(Zeigt der Container Manager unter „Image“ bei den hofwatt-Images „Update verfügbar“, geht auch: dort **Aktualisieren**, danach das Projekt stoppen und neu erstellen.)

Hat sich die `synology/docker-compose.yml` selbst geändert (steht dann in den Release-Hinweisen), die neue Fassung in der YAML-Konfiguration übernehmen und dabei die eigenen Werte (Zeilen mit EINSTELLUNG) wieder eintragen.

**Bestimmte Version festhalten oder zurückrollen:** In der YAML-Konfiguration bei allen vier `hofwatt-*`-Images `:latest` durch eine Version ersetzen, z. B. `:0.9` (Release) oder `:sha-a5585f9` (einzelner Stand, Liste auf GitHub unter Packages), dann das Projekt neu erstellen.

Die Messdaten bleiben dabei immer unberührt – sie liegen in den Ordnern, nicht in den Images.

<details>
<summary>Alternative: Installation per SSH mit <code>deploy.sh</code> (Git-Klon auf der NAS)</summary>

Für alle, die lieber auf der Kommandozeile arbeiten. Hier ist `/volume1/docker/hofwatt` ein Git-Klon, die Daten liegen deshalb getrennt in `/volume1/docker/hofwatt-data`. Nicht gleichzeitig mit dem Container-Manager-Projekt betreiben (gleiche Ports und Namen).

```bash
git clone https://github.com/RainerZufall00/hofwatt.git /volume1/docker/hofwatt
cd /volume1/docker/hofwatt
cp .env.example .env && vi .env      # MQTT_PASSWORD, Faktoren, HOFWATT_DATA=/volume1/docker/hofwatt-data
./deploy.sh                          # holt main, lädt die Images passend zum Stand, startet, legt PIN und Löschschlüssel an
```

Danach läuft alles Weitere über `./deploy.sh` (aktualisieren) bzw. `./deploy.sh a1b2c3d` (zurückrollen). Einstellungen stehen in der `.env`, nach einer Änderung `./deploy.sh`. Gibt es die Images für einen Stand nicht, baut `deploy.sh` sie selbst. Nützlich: `sudo docker compose ps`, `sudo docker compose logs --tail 50 app`.
</details>

---

## Wandlerfaktor und Zählertausch

Faktor falsch eingetragen, Zähler oder Wandler getauscht? → **[ZAEHLERWECHSEL.md](ZAEHLERWECHSEL.md)**: Schritt-für-Schritt-Anleitung mit Checklisten und Hilfe bei Fehlern.

Kurz: Gespeichert werden immer die Display-Werte, Faktor und Tausch rechnet die App erst beim Anzeigen ein. Ein falscher Faktor wird in der Projekt-Konfiguration korrigiert (Container Manager → Projekt → YAML-Konfiguration, siehe [Bedienung](#bedienung-im-container-manager)), ein Tausch in der App unter „Einstellungen“ eingetragen – in beiden Fällen stimmen alle Daten rückwirkend.

---

## App aufs Handy und Tablet

Die App ist eine Web-App (PWA) und wird wie eine normale App auf den Startbildschirm gelegt:

- **iPhone / iPad:** In Safari `http://<NAS-IP>:8080` öffnen → Teilen-Symbol → **„Zum Home-Bildschirm“**. Startet danach im Vollbild wie eine App.
- **Android:** In Chrome öffnen → Menü ⋮ → **„Zum Startbildschirm hinzufügen“**. Ohne HTTPS ist das ein Lesezeichen, das im Browser aufgeht (siehe „HTTPS nachrüsten“ unten).
- **Unterwegs:** über das vorhandene VPN ins Hofnetz, dann dieselbe Adresse.

Hell oder dunkel richtet sich nach der Einstellung des Geräts.

Bedienung: Zeitraum oben wählen, mit ◀ ▶ oder Wischen blättern, aufs Datum tippen für den Kalender, „Heute“ springt zurück. Auf einen Balken tippen zeigt die genauen Werte.

---

## Backup

Der Dienst `backup` sichert jede Nacht um 2:30 Uhr nach `docker/hofwatt/backup/`:

| Ordner | Inhalt | Aufbewahrung |
|---|---|---|
| `voll/` | kompletter, verlustfreier Export (für `restore.sh`) | 14 Tage |
| `monat/` | erster Stand des Monats | 12 Monate |
| `csv/<Jahr>/` | eine lesbare CSV-Datei pro Tag (Zeit in UTC); fehlt eine, wird sie bis zu 7 Tage später nachgeholt | für immer |
| `voll/*.einstellungen.json` | Einstellungen der App (Preise, PV-Anlagen, Zählertausch) | 14 Tage |

Ist die Datenbank beim Backup nicht erreichbar oder plötzlich leer, bricht es ab (Meldung im Log von `backup`): Es entsteht keine leere Datei und die vorhandenen Backups bleiben erhalten. Ist sie viel kleiner als bisher, entsteht ein Backup, alte werden aber nicht mehr gelöscht.

**Hyper Backup:** den Ordner `docker/hofwatt/backup` sichern – **nicht** `docker/hofwatt/victoriametrics`, denn die laufende Datenbank lässt sich so nicht konsistent kopieren.

Backup sofort auslösen: Container Manager → Container → `hofwatt-backup-1` → Terminal → Erstellen ▸ **Mit Befehl starten**: `backup.sh` (per SSH: `sudo docker exec hofwatt-backup-1 backup.sh`).

### Wiederherstellen

Das Wiederherstellen läuft im Backup-Container: Container Manager → **Container → `hofwatt-backup-1` → Terminal → Erstellen ▸ Mit Befehl starten: `sh`**. Dann im Terminal:

```sh
ls /backup/voll /backup/monat                                      # vorhandene Backups
restore.sh /backup/voll/hofwatt-2026-10-13.native.gz                # Backup ergänzen (vorhandene Werte bleiben, doppelte werden zusammengeführt)
restore.sh /backup/voll/hofwatt-2026-10-13.native.gz --leeren       # alles löschen und durch das Backup ersetzen (z. B. auf einer neuen NAS)
```

Das Skript fragt vor dem Einspielen nach (`ja` eintippen). Ein Backup von woanders vorher mit der File Station nach `docker/hofwatt/backup/voll` kopieren. Per SSH (Installation mit `deploy.sh`) geht dasselbe mit `./restore.sh /volume1/docker/hofwatt-data/backup/voll/… [--leeren]`.

**Einstellungen der App zurückholen:** In der File Station `docker/hofwatt/backup/voll/hofwatt-<Datum>.einstellungen.json` nach `docker/hofwatt/app/` kopieren und in `einstellungen.json` umbenennen (die vorhandene Datei ersetzen), dann das Projekt stoppen und starten. Die Fassung vor dem letzten Speichern liegt außerdem als `einstellungen.bak` daneben.

---

## Daten ohne die App nutzen

Die Datenbank ist zunächst nur auf der NAS selbst erreichbar: per SSH unter `http://localhost:8428` (Port `VM_PORT`). Lesen **und Schreiben** gehen dort ohne Passwort, Löschen nur mit dem Schlüssel `VM_DELETE_KEY` aus der Projekt-Konfiguration.

Für den Zugriff von anderen Geräten oder Containern (Grafana, Export am PC) den Port öffnen – danach kann ihn aber jedes Gerät im Heimnetz nutzen, auch um falsche Messwerte zu schreiben:

- **Container Manager:** in der Projekt-Konfiguration bei victoriametrics aus `"127.0.0.1:8428:8428"` `"8428:8428"` machen und das Projekt neu erstellen.
- **Installation per SSH:** in der `.env` `VM_BIND=0.0.0.0` setzen, dann `./deploy.sh`.

**Messreihen** (Tag `zaehler` = `z1` oder `z2`):

```
strom_bezug_kwh_roh        strom_bezug_kwh
strom_einspeisung_kwh_roh  strom_einspeisung_kwh         # z1 = Überschuss, z2 = Volleinspeisung
strom_leistung_w_roh       strom_leistung_w              # + Bezug, − Einspeisung
```

- `*_roh` sind die **Display-Werte** – sie stimmen immer und sind die Grundlage der App.
- Die Reihen ohne `_roh` sind beim Speichern mit dem damals eingetragenen Faktor multipliziert (bequem für Grafana). Wurde der Faktor später korrigiert oder ein Zähler getauscht, stimmen sie für die Zeit davor nicht bzw. machen beim Tausch einen Sprung. Für genaue Auswertungen über lange Zeiträume daher `*_roh` × Faktor nehmen.

**Alles als CSV exportieren** (z. B. für Excel; auf der NAS selbst `localhost` statt `<NAS-IP>`):

```bash
curl -G 'http://<NAS-IP>:8428/api/v1/export/csv' --data-urlencode 'match[]={__name__=~"strom_.*"}' --data-urlencode 'format=__name__,zaehler,__timestamp__:rfc3339,__value__' > hofwatt.csv
```

**Aktueller Zählerstand** (Prometheus-API):

```bash
curl -G 'http://<NAS-IP>:8428/api/v1/query' --data-urlencode 'query=strom_einspeisung_kwh'
```

Mengen für einen Zeitraum immer als **Differenz der Zählerstände** berechnen (Stand am Ende − Stand am Anfang), nicht durch Aufsummieren der Leistung.

### Grafana anbinden

Zuerst den Port der Datenbank öffnen (siehe oben). Dann in Grafana (z. B. als eigener Container) → **Verbindungen → Datenquelle hinzufügen → Prometheus**, URL `http://<NAS-IP>:8428`. Beispielabfragen:

- Einspeisung pro Stunde: `increase(strom_einspeisung_kwh[1h])`
- Leistung: `strom_leistung_w`

---

## Einstellungen der Technik

Im Container Manager stehen sie in der Projekt-Konfiguration bei den Zeilen mit EINSTELLUNG (Werte für zwei Dienste stehen dort zweimal), bei der Installation per SSH in der `.env` (Vorlage `.env.example`).

| Variable | Bedeutung |
|---|---|
| `HOFWATT_DATA` | nur `.env`: Ablage für Datenbank, Backups, MQTT und die Einstellungen der App (SSH-Installation: `/volume1/docker/hofwatt-data`) |
| `APP_PORT`, `VM_PORT`, `MQTT_PORT` | nur `.env`: Ports auf der NAS |
| `VM_BIND` | nur `.env`: wer die Datenbank erreicht – `127.0.0.1` (Vorgabe) nur die NAS selbst, `0.0.0.0` das ganze Heimnetz |
| `MQTT_USER`, `MQTT_PASSWORD` | Zugang zum eigenen MQTT-Broker (Leseköpfe + Telegraf) |
| `VM_DELETE_KEY` | Schlüssel zum Löschen in der Datenbank (nötig für `restore.sh --leeren`); `deploy.sh` legt ihn selbst an |
| `HOFWATT_FAKTOR_Z1`, `HOFWATT_FAKTOR_Z2` | aktuelle Wandlerfaktoren; eine Korrektur wirkt auf alle Daten |
| `HOFWATT_MAX_KW` | größte mögliche Leistung; größere Sprünge im Zählerstand gelten als Lesefehler |
| `HOFWATT_LEISTUNG_INVERTIERT` | Zähler mit umgekehrtem Vorzeichen bei der Leistung, z. B. `z2` (gilt für neu gespeicherte Werte und die App) |
| `HOFWATT_EINSTELLUNGEN_PIN` | PIN zum Ändern der Einstellungen in der App (`bitte-aendern` = nur ansehen); `deploy.sh` legt sie selbst an |
| `BACKUP_KEEP_DAILY`, `BACKUP_KEEP_MONTHLY` | Aufbewahrung der Voll-Backups |
| `HOFWATT_TAG` | nur `.env`: Version der Images; setzt `deploy.sh` selbst (`sha-<commit>`), nicht von Hand ändern |

Nach einer Änderung: Projekt neu erstellen bzw. `./deploy.sh`. Preise, PV-Anlagen, Akku-Vorgaben und Zählertausch stehen nicht in der `.env`, sondern werden in der App unter „Einstellungen“ gepflegt (siehe oben).

---

## Wenn etwas nicht stimmt

- **Projekt lässt sich nicht erstellen, „denied“ / „unauthorized“:** Die Images bei GitHub sind nicht öffentlich, siehe Schritt 3 der Einrichtung.
- **„port is already allocated“ / „address already in use“:** Ein Port ist belegt. In der Projekt-Konfiguration bei `ports:` die linke Zahl ändern (siehe Schritt 1).
- **„Bind mount failed: '/volume1/docker/hofwatt/…' does not exist“:** Der genannte Unterordner fehlt. In der File Station in `docker/hofwatt` die Ordner `victoriametrics`, `mosquitto`, `app` und `backup` anlegen (Schritt 2), dann Projekt → Aktion → Erstellen.
- **Ein Container startet immer wieder neu:** Container → Container anklicken → **Protokoll**. MQTT-Broker: Passwort steht noch auf `bitte-aendern`. App: meist ein Tippfehler in den Einstellungen (z. B. `HOFWATT_FAKTOR_Z2: "40,0"` statt `"40"`), das Protokoll nennt die Zeile.
- **Einstellungen lassen sich in der App nicht speichern („Ändern ist ausgeschaltet“):** `HOFWATT_EINSTELLUNGEN_PIN` steht noch auf `bitte-aendern`.
- **App zeigt „Zähler … sendet gerade keine Daten“:** Lesekopf hat kein WLAN/Strom oder sitzt nicht richtig. Tasmota-Weboberfläche des Kopfs öffnen.
- **Logs ansehen:** Container Manager → Container → z. B. `hofwatt-telegraf-1` → Protokoll (per SSH: `sudo docker logs --tail 50 hofwatt-telegraf-1`).
- **Werte unplausibel:** Display-Wert am Zähler × Faktor mit dem Zählerstand in der App vergleichen; in der App steht der Display-Wert klein darunter. Ist der Faktor falsch, siehe [ZAEHLERWECHSEL.md](ZAEHLERWECHSEL.md).
- **„Die neuen Werte von Zähler … passen nicht zum bisherigen Zählerstand“:** meist ein Zählertausch, der noch nicht in den Einstellungen steht, siehe [ZAEHLERWECHSEL.md](ZAEHLERWECHSEL.md). Sonst sitzt der Lesekopf evtl. auf dem falschen Zähler.
- **Hinweis oben in der Übersicht (z. B. „Volleinspeisung liefert nichts“, „Grundlast nachts gestiegen“):** Die App vergleicht ab vier Wochen Messdaten jeden Tag mit den Wochen davor. Was genau geprüft wird, steht unter Einstellungen → Überwachung. Ein Hinweis lässt sich ausblenden; tritt die Auffälligkeit später erneut auf, erscheint er wieder.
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

(`--build` baut App und Backup lokal aus dem Code, statt die Images von GitHub zu laden.)

App: http://localhost:8080 · Datenbank: http://localhost:8428/vmui

Tests:

```bash
docker run --rm -v "$PWD":/hofwatt -w /hofwatt/app python:3.12-slim sh -c "pip install -q -r requirements.txt pytest pyyaml && python -m pytest -q tests"
```

**Home-Assistant-Add-on:** `homeassistant/` packt dieselbe App, Datenbank, Telegraf-Konfiguration und dasselbe Backup in ein Image. Home Assistant bietet eine Änderung erst an, wenn in `homeassistant/config.yaml` die `version` erhöht wurde; also bei jeder Änderung, die dort ankommen soll, mit hochzählen und in `homeassistant/CHANGELOG.md` auf Englisch beschreiben (Home Assistant zeigt das beim Update an). Das Release auf GitHub bekommt dieselbe Nummer. Beim ersten Mal muss das Paket `hofwatt-homeassistant` auf GitHub einmalig auf **Public** gestellt werden (Packages → Package settings → Change visibility), sonst schlägt die Installation fehl.

App-Icons neu erzeugen: `python3 scripts/make_icons.py`

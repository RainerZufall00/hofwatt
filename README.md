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
| `ZAEHLERWECHSEL.md` | Anleitung: Faktor ändern, Zähler- oder Wandlertausch |
| `TEST-CHECKLISTE.md` | Was bei der ersten Inbetriebnahme zu prüfen ist |
| `backup/` | Backup-Dienst |
| `simulator/` | Testdaten für die Entwicklung |
| `docs/mockups/` | Designentwürfe aus der Konzeptphase (Archiv, wird nicht mehr gepflegt) |

---

## Einrichtung auf der Synology

Einmalig, dauert etwa 45 Minuten. Danach läuft alles Weitere über `./deploy.sh`. Was man dabei und in den ersten Wochen prüfen sollte, steht zum Abhaken in [TEST-CHECKLISTE.md](TEST-CHECKLISTE.md).

### Was installiert wird

Hofwatt besteht aus fünf Docker-Containern, die gemeinsam über `docker-compose.yml` gestartet werden:

| Container | Aufgabe | Image | Port auf der NAS |
|---|---|---|---|
| `mosquitto` | MQTT-Broker, empfängt die Werte der Leseköpfe | wird geladen (`eclipse-mosquitto`) | `1883` |
| `telegraf` | liest MQTT und schreibt in die Datenbank | wird geladen (`telegraf`) | – |
| `victoriametrics` | Zeitreihendatenbank, hält alle Messwerte | wird geladen (`victoria-metrics`) | `8428` |
| `app` | die Hofwatt-App | wird geladen (`ghcr.io/rainerzufall00/hofwatt-app`), von GitHub gebaut | `8080` |
| `backup` | nächtliches Backup | wird geladen (`ghcr.io/rainerzufall00/hofwatt-backup`), von GitHub gebaut | – |

Die Images von App und Backup baut GitHub bei jeder Änderung selbst (`.github/workflows/images.yml`, vorher laufen die Tests) und legt sie in der GitHub Container Registry (`ghcr.io`) ab. Die NAS lädt sie nur noch herunter. Klappt das nicht, baut `deploy.sh` sie als Rückfall auf der NAS.

Programm und Daten liegen getrennt:

- `/volume1/docker/hofwatt` – das Git-Repo mit Code und `.env`. Kann jederzeit neu geklont werden.
- `/volume1/docker/hofwatt-data` – alle Daten: `victoriametrics/` (Datenbank), `mosquitto/`, `app/` (Einstellungen der App), `backup/`. **Das ist der wertvolle Teil.**

### 1. Voraussetzungen im DSM

1. **DSM 7.2 oder neuer.**
2. **Paket-Zentrum:** **Container Manager** installieren (bringt Docker und Docker Compose mit) und **Git Server** (liefert den Befehl `git`).
3. **Systemsteuerung → Terminal & SNMP:** **SSH-Dienst aktivieren**. Anmelden muss sich ein Benutzer der Gruppe `administrators`, denn Docker braucht `sudo`.
4. **Systemsteuerung → Benutzer und Gruppe → Erweitert:** **Benutzer-Home-Dienst aktivieren**. Sonst hat der Benutzer kein Home-Verzeichnis, und der Schlüssel für GitHub (Schritt 3) lässt sich nicht anlegen.
5. **Feste IP für die NAS:** im Router (z. B. Fritzbox → Heimnetz → Netzwerk → Gerät → „Diesem Netzwerkgerät immer die gleiche IPv4-Adresse zuweisen“). Die Leseköpfe senden an diese Adresse.
6. **File Station:** Im freigegebenen Ordner `docker` zwei Ordner anlegen: `hofwatt` und `hofwatt-data`. (Fehlt der Ordner `docker`, legt ihn der Container Manager beim ersten Start an, oder unter Systemsteuerung → Freigegebener Ordner selbst anlegen.)

### 2. Per SSH anmelden

Am PC ein Terminal öffnen (Windows: PowerShell, Mac: Terminal):

```bash
ssh <benutzer>@<NAS-IP>
```

Alle folgenden Befehle laufen auf der NAS. Fragt `sudo` nach einem Passwort, ist es das DSM-Passwort des Benutzers.

Kurzer Test, ob Docker und Git da sind:

```bash
sudo docker compose version && git --version
```

Beides muss eine Versionsnummer ausgeben. (Bei älteren Versionen heißt der Befehl `docker-compose` mit Bindestrich – `deploy.sh` kommt mit beidem zurecht.)

### 3. Zugriff auf das GitHub-Repo (Deploy-Key)

Das Repo ist privat. Die NAS bekommt einen eigenen Schlüssel, der nur lesen darf:

```bash
mkdir -p ~/.ssh && chmod 700 ~/.ssh && ssh-keygen -t ed25519 -f ~/.ssh/hofwatt_deploy -N "" -C "hofwatt-nas"
```

```bash
printf 'Host github.com\n  IdentityFile ~/.ssh/hofwatt_deploy\n  IdentitiesOnly yes\n' >> ~/.ssh/config && chmod 600 ~/.ssh/config
```

```bash
cat ~/.ssh/hofwatt_deploy.pub
```

Die ausgegebene Zeile (beginnt mit `ssh-ed25519`) bei GitHub eintragen: Repo → **Settings → Deploy keys → Add deploy key**, Titel z. B. „Synology“, Haken bei „Allow write access“ **nicht** setzen.

Test (die Frage nach dem Fingerabdruck mit `yes` beantworten):

```bash
ssh -T git@github.com
```

Erwartet: „Hi RainerZufall00/hofwatt! You've successfully authenticated …“.

### 4. Code holen

```bash
git clone git@github.com:RainerZufall00/hofwatt.git /volume1/docker/hofwatt
```

```bash
cd /volume1/docker/hofwatt
```

### 5. `.env` anlegen

Die `.env` enthält Passwörter und Technik-Einstellungen. Sie liegt nur auf der NAS und kommt nie ins Git.

```bash
cp .env.example .env && vi .env
```

(`vi`: `i` zum Schreiben, `Esc` und dann `:wq` + Enter zum Speichern und Beenden, `:q!` zum Abbrechen ohne Speichern.)

Anpassen:

- `MQTT_PASSWORD` – eigenes Passwort, **Pflicht** (brauchen auch die Leseköpfe). Ohne Änderung bricht `deploy.sh` ab.
- `HOFWATT_FAKTOR_Z1`, `HOFWATT_FAKTOR_Z2` – Wandlerfaktoren (z. B. 250/5 A → 50). Unsicher? Erst einmal 50 lassen, später korrigieren – die App rechnet dann alle Daten neu ([ZAEHLERWECHSEL.md](ZAEHLERWECHSEL.md)).
- `HOFWATT_DATA` – bleibt `/volume1/docker/hofwatt-data`.
- `VM_DELETE_KEY` und `HOFWATT_EINSTELLUNGEN_PIN` leer lassen, die legt `deploy.sh` an.

### 6. Ports prüfen

Hofwatt braucht auf der NAS die Ports 8080 (App), 8428 (Datenbank) und 1883 (MQTT). Prüfen, ob schon etwas darauf läuft:

```bash
sudo netstat -tlnp | grep -E ':(8080|8428|1883) '
```

Keine Ausgabe = alles frei. Sonst in der `.env` einen anderen Port wählen, z. B. `APP_PORT=8090`. **Häufig belegt:** 1883 durch einen MQTT-Broker von Home Assistant auf derselben NAS → `MQTT_PORT=1884` setzen und diesen Port dann auch in den Leseköpfen eintragen.

### 7. Images laden und Container starten

#### 7a. Einmalig: Zugriff auf die Images bei GitHub

Das Repo ist privat, deshalb auch die Images. Die NAS braucht einmalig einen Lese-Schlüssel:

1. Auf github.com: Profilbild → **Settings** → **Developer settings** → **Personal access tokens** → **Tokens (classic)** → **Generate new token (classic)**.
2. Name z. B. `hofwatt-nas`, Ablauf nach Wunsch (bei „No expiration“ muss man nie wieder ran), als Recht **nur `read:packages`** anhaken. Token erzeugen und kopieren, er wird nur einmal angezeigt.
   (Die neueren „Fine-grained tokens“ funktionieren mit `ghcr.io` nicht, es muss ein klassischer sein.)
3. Auf der NAS anmelden (Token statt `ghp_…` einsetzen):

```bash
echo ghp_DEINTOKEN | sudo docker login ghcr.io -u RainerZufall00 --password-stdin
```

Erwartet: `Login Succeeded`. Docker merkt sich die Anmeldung dauerhaft, auch nach einem Neustart der NAS. Der Token kann nur Images lesen, nichts ändern.

Ohne diesen Schritt läuft trotzdem alles: `deploy.sh` meldet dann „nicht verfügbar – baue auf der NAS“ und baut die Images selbst (dauert einige Minuten länger).

#### 7b. Starten

```bash
./deploy.sh
```

Das Skript erledigt alles:

1. prüft die `.env`, erzeugt Löschschlüssel und PIN (die PIN wird angezeigt)
2. holt den neuesten Stand von GitHub (Branch `main`)
3. legt die Datenordner in `hofwatt-data` an
4. lädt alle Images (`docker compose pull`). App und Backup kommen genau in der Version, die zum geholten Stand passt: `deploy.sh` trägt dafür `HOFWATT_TAG=sha-…` in die `.env` ein. Gibt es die Images (noch) nicht, baut es sie auf der NAS
5. erstellt und startet alle fünf Container (`docker compose up -d`)
6. wartet, bis App und Datenbank antworten, und zeigt den Status
7. räumt alte Images auf

Der erste Lauf dauert 2–5 Minuten (Images laden), spätere Läufe meist unter einer Minute.

**Wann gibt es die Images?** Nach jeder Änderung auf `main` braucht GitHub etwa 2 Minuten. Ob es fertig ist, steht im Repo unter **Actions** (grüner Haken bei „Images bauen“). Wer `./deploy.sh` direkt nach einer Änderung startet, bekommt evtl. den Rückfall „baue auf der NAS“; das ist kein Fehler. Am Ende steht:

```
✓ Hofwatt läuft: http://192.168.x.y:8080
  Einstellungen: http://192.168.x.y:8080/#einstellungen (PIN: HOFWATT_EINSTELLUNGEN_PIN in der .env)
```

<details>
<summary>Dasselbe von Hand (ohne <code>deploy.sh</code>)</summary>

Nur zum Verständnis oder zur Fehlersuche – im Alltag immer `./deploy.sh` nehmen.

```bash
cd /volume1/docker/hofwatt
mkdir -p /volume1/docker/hofwatt-data/victoriametrics /volume1/docker/hofwatt-data/mosquitto /volume1/docker/hofwatt-data/backup /volume1/docker/hofwatt-data/app
git pull                         # neuesten Stand holen
sudo docker compose pull         # alle Images laden (App und Backup in der Version HOFWATT_TAG aus der .env)
sudo docker compose up -d        # Container erstellen und starten
sudo docker compose ps           # Status
```

`VM_DELETE_KEY` und `HOFWATT_EINSTELLUNGEN_PIN` müssen dann selbst in die `.env` eingetragen werden. Mit `HOFWATT_TAG=latest` kommt immer der neueste Stand von `main`; `deploy.sh` setzt stattdessen die genaue Version zum geholten Code. Ohne Zugriff auf `ghcr.io` statt `pull` die Images bauen: `sudo docker compose build --pull app backup`.
</details>

### 8. Prüfen, ob alles läuft

```bash
sudo docker compose ps
```

Alle fünf Container müssen `Up` bzw. `running` zeigen, die App nach etwa 30 Sekunden zusätzlich `(healthy)`. Dann im Browser `http://<NAS-IP>:8080` öffnen – ohne Leseköpfe steht dort „Noch keine Daten“, das ist richtig.

Die Container erscheinen auch im **Container Manager** unter „Container“. Dort bitte nichts bearbeiten oder löschen: Gesteuert wird Hofwatt nur über `./deploy.sh` und `docker compose` im Ordner `/volume1/docker/hofwatt`.

**Firewall:** Ist in DSM die Firewall aktiv (Systemsteuerung → Sicherheit → Firewall), die Ports 8080 und 1883 für das Heimnetz freigeben, 8428 nur, wenn Grafana o. Ä. von einem anderen Gerät zugreifen soll.

### 9. Einstellungen in der App

In der App ganz unten auf **Einstellungen** tippen (oder `http://<NAS-IP>:8080/#einstellungen`), PIN eingeben, **Bearbeiten**:

- **Strompreise:** Arbeitspreis für den Netzbezug und die Vergütung nach Ende der EEG-Vergütung (netto)
- **PV-Anlagen:** jede Anlage einzeln mit Zähler, kWp, EEG-Vergütung und Inbetriebnahme. Das Ende der EEG-Vergütung rechnet die App selbst aus (31.12. des 20. Jahres), es lässt sich aber auch eintragen. Der Akku-Rechner nutzt die Anlagen an Zähler 1.
- **Vorgaben für den Akku-Rechner:** Akkupreis, Fixkosten, Wirkungsgrad, Alterung, Lebensdauer, laufende Kosten
- **Zähler- und Wandlertausch:** siehe [ZAEHLERWECHSEL.md](ZAEHLERWECHSEL.md)

Gespeichert wird in `hofwatt-data/app/einstellungen.json`, die nächtlich mitgesichert wird. Änderungen wirken sofort, ohne Neustart. Wandlerfaktor, Vorzeichen der Leistung, Ports und Passwörter bleiben in der `.env` (die Seite zeigt sie unter „Technik“ nur an), weil auch Telegraf sie braucht. Die PIN steht in der `.env`:

```bash
grep PIN /volume1/docker/hofwatt/.env
```

### 10. Leseköpfe einrichten

Siehe [tasmota/README.md](tasmota/README.md): MQTT-Server = IP der NAS, Port = `MQTT_PORT`, Benutzer/Passwort aus der `.env`, Topic `hofwatt_z1` bzw. `hofwatt_z2`.

Prüfen, ob Werte ankommen (zeigt die nächsten zwei Nachrichten der Köpfe, Passwort aus der `.env` einsetzen):

```bash
sudo docker compose exec mosquitto mosquitto_sub -u hofwatt -P '<MQTT_PASSWORD>' -t 'tele/+/SENSOR' -v -C 2
```

Danach nach einer Minute die App öffnen – „Zuletzt aktualisiert vor … s“ und die Zählerstände unten zeigen, dass alles durchläuft. Den Display-Wert am Zähler mit dem kleinen „Display: …“ unter dem Zählerstand vergleichen.

### 11. App aufs Handy

Siehe [App aufs Handy und Tablet](#app-aufs-handy-und-tablet).

### 12. Am nächsten Morgen

- **Backup prüfen:** Es läuft nachts um 2:30 Uhr.
  ```bash
  ls -lh /volume1/docker/hofwatt-data/backup/voll/
  ```
  Dort müssen `hofwatt-<Datum>.native.gz` (und, sobald etwas gespeichert wurde, `hofwatt-<Datum>.einstellungen.json`) liegen.
- **Hyper Backup** einrichten: den Ordner `docker/hofwatt-data/backup` auf ein externes Ziel sichern (siehe [Backup](#backup)).
- Nach ein bis zwei Tagen **Wandlerfaktor plausibel?** (siehe tasmota/README.md, Punkt „Prüfen“).
- Alles Weitere für die Testphase (Gegenprobe von Hand, Ausfall testen, nach 4 Wochen, nach 12 Monaten): [TEST-CHECKLISTE.md](TEST-CHECKLISTE.md).

### Nützliche Befehle

Immer im Ordner `/volume1/docker/hofwatt`:

| Was | Befehl |
|---|---|
| Status aller Container | `sudo docker compose ps` |
| Logs ansehen | `sudo docker compose logs --tail 50 app` (oder `telegraf`, `mosquitto`, `victoriametrics`, `backup`) |
| Logs live verfolgen | `sudo docker compose logs -f telegraf` (Ende mit Strg+C) |
| Einen Container neu starten | `sudo docker compose restart app` |
| Alles anhalten / wieder starten | `sudo docker compose stop` / `sudo docker compose start` |
| `.env` geändert | `./deploy.sh` |
| Neueste Version installieren | `./deploy.sh` |
| Images selbst auf der NAS bauen (Rückfall) | `sudo docker compose build --pull app backup && sudo docker compose up -d` |
| Backup sofort auslösen | `sudo docker compose exec backup /usr/local/bin/backup.sh` |

`sudo docker compose down` entfernt die Container (nicht die Daten); `./deploy.sh` erstellt sie wieder. Die Daten in `hofwatt-data` bleiben bei allen Befehlen erhalten.

---

## Aktualisieren und zurückrollen

```bash
cd /volume1/docker/hofwatt && ./deploy.sh
```

Falls eine neue Version Probleme macht, auf einen älteren Stand zurück (Commit-Kennung aus `git log --oneline`):

```bash
./deploy.sh a1b2c3d
```

Die Messdaten bleiben dabei immer unberührt – sie liegen getrennt in `hofwatt-data`. GitHub hält die Images jeder Version vor; für Stände von vor der Umstellung auf fertige Images baut `deploy.sh` sie auf der NAS.

---

## Wandlerfaktor und Zählertausch

Faktor falsch eingetragen, Zähler oder Wandler getauscht? → **[ZAEHLERWECHSEL.md](ZAEHLERWECHSEL.md)**: Schritt-für-Schritt-Anleitung mit Checklisten und Hilfe bei Fehlern.

Kurz: Gespeichert werden immer die Display-Werte, Faktor und Tausch rechnet die App erst beim Anzeigen ein. Ein falscher Faktor wird in der `.env` korrigiert (dann `./deploy.sh`), ein Tausch in der App unter „Einstellungen“ eingetragen – in beiden Fällen stimmen alle Daten rückwirkend.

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
| `voll/*.einstellungen.json` | Einstellungen der App (Preise, PV-Anlagen, Zählertausch) | 14 Tage |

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

Einstellungen der App zurückholen (die aktuelle Datei wird dabei ersetzt; die Fassung vor dem letzten Speichern liegt außerdem als `einstellungen.bak` daneben):

```bash
cp /volume1/docker/hofwatt-data/backup/voll/hofwatt-2026-10-13.einstellungen.json /volume1/docker/hofwatt-data/app/einstellungen.json
sudo docker compose restart app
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
| `HOFWATT_DATA` | Ablage für Datenbank, Backups, MQTT und die Einstellungen der App (NAS: `/volume1/docker/hofwatt-data`) |
| `APP_PORT`, `VM_PORT`, `MQTT_PORT` | Ports auf der NAS |
| `MQTT_USER`, `MQTT_PASSWORD` | Zugang zum eigenen MQTT-Broker (Leseköpfe + Telegraf) |
| `VM_DELETE_KEY` | Schlüssel zum Löschen in der Datenbank; legt `deploy.sh` selbst an |
| `HOFWATT_FAKTOR_Z1`, `HOFWATT_FAKTOR_Z2` | aktuelle Wandlerfaktoren; eine Korrektur wirkt auf alle Daten |
| `HOFWATT_MAX_KW` | größte mögliche Leistung; größere Sprünge im Zählerstand gelten als Lesefehler |
| `HOFWATT_LEISTUNG_INVERTIERT` | Zähler mit umgekehrtem Vorzeichen bei der Leistung, z. B. `z2` (gilt für neu gespeicherte Werte und die App) |
| `HOFWATT_EINSTELLUNGEN_PIN` | PIN zum Ändern der Einstellungen in der App; legt `deploy.sh` selbst an |
| `BACKUP_KEEP_DAILY`, `BACKUP_KEEP_MONTHLY` | Aufbewahrung der Voll-Backups |
| `HOFWATT_TAG` | Version der Images von App und Backup; setzt `deploy.sh` selbst (`sha-<commit>`), nicht von Hand ändern |

Nach einer Änderung: `./deploy.sh`. Preise, PV-Anlagen, Akku-Vorgaben und Zählertausch stehen nicht in der `.env`, sondern werden in der App unter „Einstellungen“ gepflegt (siehe oben).

---

## Wenn etwas nicht stimmt

- **`deploy.sh` meldet „Fertige Images … nicht verfügbar – baue auf der NAS“:** Entweder fehlt der Login bei `ghcr.io` (Schritt 7a; prüfen mit `sudo docker pull ghcr.io/rainerzufall00/hofwatt-app:latest`, bei „unauthorized“ oder „denied“ Login wiederholen, evtl. ist der Token abgelaufen) oder GitHub baut die Images gerade noch (Repo → Actions). Die App läuft trotzdem, nur mit selbst gebauten Images.
- **`./deploy.sh` bricht beim Bauen ab** (z. B. „temporary error“, „could not resolve“): Die NAS kommt beim Bauen nicht ins Internet (Pakete für Python bzw. Alpine). DNS und Gateway unter Systemsteuerung → Netzwerk prüfen, dann erneut `./deploy.sh`.
- **„permission denied … docker.sock“:** Docker-Befehle mit `sudo` aufrufen (`deploy.sh` macht das selbst).
- **„port is already allocated“ / „address already in use“:** Ein Port ist belegt, siehe Schritt 6 der Einrichtung.
- **„App oder Datenbank antworten nicht“ nach `./deploy.sh`:** `sudo docker compose logs --tail 30 app` zeigt die Ursache, meist ein Tippfehler in der `.env` (z. B. `HOFWATT_FAKTOR_Z2=40,0` statt `40`).
- **App zeigt „Zähler … sendet gerade keine Daten“:** Lesekopf hat kein WLAN/Strom oder sitzt nicht richtig. Tasmota-Weboberfläche des Kopfs öffnen.
- **Logs ansehen:** `sudo docker compose logs --tail 50 telegraf` (oder `app`, `mosquitto`, `victoriametrics`).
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
docker run --rm -v "$PWD/app":/app -w /app python:3.12-slim sh -c "pip install -q -r requirements.txt pytest && python -m pytest -q tests"
```

App-Icons neu erzeugen: `python3 scripts/make_icons.py`

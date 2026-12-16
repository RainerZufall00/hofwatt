# Checkliste für die erste Inbetriebnahme

Zum Abhaken während der Testphase. Die Einrichtung selbst steht im [README](README.md#einrichtung-auf-der-synology), hier steht, **was man prüfen sollte** und woran man erkennt, dass es stimmt.

## Vorher besorgen

- [ ] **PIN der Zähler** beim Messstellenbetreiber anfragen und eingeben (Taschenlampe an der optischen Schnittstelle). Ohne PIN gibt es keine Leistung und evtl. gerundete Zählerstände.
- [ ] **Wandlerfaktoren** beider Zähler herausfinden: Typenschild der Wandler (z. B. 250/5 A → 50), Rechnung oder Netzbetreiber.
- [ ] **PV-Anlagen** an Zähler 1 zusammenstellen: kWp, EEG-Vergütung in ct/kWh, Monat und Jahr der Inbetriebnahme (steht auf den Abrechnungen des Netzbetreibers). Dazu die Anlage an Zähler 2.
- [ ] **Strompreis** (Arbeitspreis netto) von der letzten Stromrechnung.
- [ ] **GitHub-Token** für die NAS anlegen (README, Schritt 7a).

## Tag 1: Einrichten

- [ ] Einrichtung nach README, Schritte 1–8. `./deploy.sh` meldet „Fertige Images geladen (sha-…)“.
  Steht dort „baue auf der NAS“: Login bei `ghcr.io` prüfen (README, Schritt 7a). Läuft aber trotzdem.
- [ ] `sudo docker compose ps`: alle fünf Container `Up`, die App `(healthy)`.
- [ ] App im Browser öffnen: „Noch keine Daten“ ist richtig, solange die Leseköpfe noch nicht senden.
- [ ] **Einstellungen** in der App eintragen (PIN steht in der `.env`): Strompreis, alle PV-Anlagen, Vergütung nach EEG-Ende.
- [ ] Leseköpfe einrichten ([tasmota/README.md](tasmota/README.md)) und mit dem `mosquitto_sub`-Befehl aus Schritt 10 prüfen, dass Nachrichten ankommen.

## Tag 1: Stimmen die Werte?

- [ ] **Zählerstand:** Unter jedem Zählerstand in der App steht klein „Display: …“. Der Wert muss genau der Anzeige am Zähler entsprechen (1.8.0 Bezug, 2.8.0 Einspeisung).
- [ ] **Vorzeichen bei Sonne:** Die Übersicht muss bei Sonne **Einspeisung** zeigen, nicht Bezug. Ist es bei einem Zähler umgekehrt: `HOFWATT_LEISTUNG_INVERTIERT=z2` (bzw. `z1`) in die `.env`, dann `./deploy.sh`.
- [ ] **Leistung plausibel:** Die angezeigte Einspeisung mit der Anzeige der Wechselrichter vergleichen. Zähler 2 sollte grob das liefern, was die Wechselrichter der 40-kWp-Anlage gerade zeigen.

## Tag 2

- [ ] **Backup** ist gelaufen: `ls -lh /volume1/docker/hofwatt-data/backup/voll/` zeigt eine Datei `hofwatt-<Datum>.native.gz` und die Einstellungen `hofwatt-<Datum>.einstellungen.json`.
- [ ] **Hyper Backup** für `docker/hofwatt-data/backup` eingerichtet.
- [ ] **Wandlerfaktor:** Die Tageswerte müssen zur Anlage passen. Die 40 kWp an Zähler 2 liefern im Winter etwa 10–60 kWh am Tag, im Sommer höchstens etwa 250 kWh. Etwa 50-mal zu viel heißt: Das Display zeigt schon echte Werte, Faktor 1 eintragen ([ZAEHLERWECHSEL.md](ZAEHLERWECHSEL.md)).
- [ ] **App aufs Handy** legen (README, „App aufs Handy und Tablet“).

## Woche 1: Gegenprobe von Hand

Einmal am Tag zur gleichen Uhrzeit die Displays ablesen und hier notieren. Die Differenz zweier Tage × Faktor muss zur Tagesansicht in der App passen (bis auf wenige kWh, weil die Uhrzeit beim Ablesen nicht genau stimmt).

| Datum, Uhrzeit | Z1 Bezug (1.8.0) | Z1 Einspeisung (2.8.0) | Z2 Einspeisung (2.8.0) |
|---|---|---|---|
| | | | |
| | | | |
| | | | |

- [ ] **Ausfall testen:** Einen Lesekopf für etwa eine Stunde vom Strom nehmen. Danach muss die App die Lücke mit „≈“ zeigen, und die Tagessumme muss trotzdem zur Gegenprobe passen.
- [ ] **Neustart der NAS:** Nach einem Neustart müssen alle Container von selbst wieder laufen (`sudo docker compose ps`).

## Nach 4 Wochen

- [ ] Unter **Einstellungen → Überwachung** steht „aktiv“ statt „Startet in … Tagen“.
- [ ] Kommen Hinweise, die sich nicht erklären lassen (zu viele oder zu wenige), notieren. Die Schwellen lassen sich anpassen.

## Nach 12 Monaten

- [ ] Die Akku-Seite rechnet mit einem vollen Jahr echter Daten. Jetzt sind die Zahlen aussagekräftig.
- [ ] Mit echten Angeboten (Preis je kWh, Fixkosten, Garantie) die Vorgaben in den Einstellungen anpassen.

## Wenn etwas hakt

README, Abschnitt [„Wenn etwas nicht stimmt“](README.md#wenn-etwas-nicht-stimmt). Die Ursache steht fast immer in:

```bash
cd /volume1/docker/hofwatt && sudo docker compose logs --tail 30 app
```

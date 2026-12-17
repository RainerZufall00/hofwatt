# Checkliste für die erste Inbetriebnahme

Zum Abhaken während der Testphase. Die Einrichtung selbst steht im [README](README.md#einrichtung-auf-der-synology), hier steht, **was man prüfen sollte** und woran man erkennt, dass es stimmt.

## Vorher besorgen

- [ ] **PIN der Zähler** beim Messstellenbetreiber anfragen und eingeben (Taschenlampe an der optischen Schnittstelle). Ohne PIN gibt es keine Leistung und evtl. gerundete Zählerstände.
- [ ] **Wandlerfaktoren** beider Zähler herausfinden: Typenschild der Wandler (z. B. 250/5 A → 50), Rechnung oder Netzbetreiber.
- [ ] **PV-Anlagen** an Zähler 1 zusammenstellen: kWp, EEG-Vergütung in ct/kWh, Monat und Jahr der Inbetriebnahme (steht auf den Abrechnungen des Netzbetreibers). Dazu die Anlage an Zähler 2.
- [ ] **Strompreis** (Arbeitspreis netto) von der letzten Stromrechnung.
- [ ] **MQTT-Passwort und PIN** ausdenken und notieren (kommen in die Projekt-Konfiguration).

## Tag 1: Einrichten

- [ ] Einrichtung nach README, Schritte 1–4: Ordner `docker/hofwatt` mit den Unterordnern `victoriametrics`, `mosquitto`, `app`, `backup` angelegt, Projekt `hofwatt` im Container Manager erstellt.
- [ ] Container Manager → Projekt → hofwatt: alle fünf Container „Wird ausgeführt“, keiner startet ständig neu.
- [ ] App im Browser öffnen: „Noch keine Daten“ ist richtig, solange die Leseköpfe noch nicht senden.
- [ ] **Einstellungen** in der App eintragen (PIN aus der Projekt-Konfiguration): Strompreis, alle PV-Anlagen, Vergütung nach EEG-Ende.
- [ ] Leseköpfe einrichten ([tasmota/README.md](tasmota/README.md)) und nach einer Minute in der App prüfen, dass „Zuletzt aktualisiert vor … s“ erscheint (sonst README, Schritt 6).

## Tag 1: Stimmen die Werte?

- [ ] **Zählerstand:** Unter jedem Zählerstand in der App steht klein „Display: …“. Der Wert muss genau der Anzeige am Zähler entsprechen (1.8.0 Bezug, 2.8.0 Einspeisung).
- [ ] **Vorzeichen bei Sonne:** Die Übersicht muss bei Sonne **Einspeisung** zeigen, nicht Bezug. Ist es bei einem Zähler umgekehrt: `HOFWATT_LEISTUNG_INVERTIERT: "z2"` (bzw. `"z1"`) in der Projekt-Konfiguration (bei telegraf und bei app), dann das Projekt neu erstellen.
- [ ] **Leistung plausibel:** Die angezeigte Einspeisung mit der Anzeige der Wechselrichter vergleichen. Zähler 2 sollte grob das liefern, was die Wechselrichter der 40-kWp-Anlage gerade zeigen.

## Tag 2

- [ ] **Backup** ist gelaufen: In der File Station liegt unter `docker/hofwatt/backup/voll` eine Datei `hofwatt-<Datum>.native.gz` und die Einstellungen `hofwatt-<Datum>.einstellungen.json`.
- [ ] **Hyper Backup** für `docker/hofwatt/backup` eingerichtet.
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
- [ ] **Neustart der NAS:** Nach einem Neustart müssen alle Container von selbst wieder laufen (Container Manager → Projekt → hofwatt).

## Nach 4 Wochen

- [ ] Unter **Einstellungen → Überwachung** steht „aktiv“ statt „Startet in … Tagen“.
- [ ] Kommen Hinweise, die sich nicht erklären lassen (zu viele oder zu wenige), notieren. Die Schwellen lassen sich anpassen.

## Nach 12 Monaten

- [ ] Die Akku-Seite rechnet mit einem vollen Jahr echter Daten. Jetzt sind die Zahlen aussagekräftig.
- [ ] Mit echten Angeboten (Preis je kWh, Fixkosten, Garantie) die Vorgaben in den Einstellungen anpassen.

## Wenn etwas hakt

README, Abschnitt [„Wenn etwas nicht stimmt“](README.md#wenn-etwas-nicht-stimmt). Die Ursache steht fast immer im Protokoll des Containers: Container Manager → Container → z. B. `hofwatt-app-1` → Protokoll.

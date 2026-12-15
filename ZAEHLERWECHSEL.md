# Wandlerfaktor ändern und Zählertausch

Diese Anleitung gilt, wenn

- ein **Wandlerfaktor falsch eingetragen** war,
- der Messstellenbetreiber einen **Zähler tauscht** oder
- die **Stromwandler getauscht** werden und sich dadurch der Faktor ändert.

**Wichtig vorab:** Es geht dabei nie etwas verloren. Hofwatt speichert immer die Display-Werte der Zähler. Faktor und Tausch rechnet die App erst beim Anzeigen ein. Ein vergessener oder falscher Eintrag lässt sich also jederzeit nachholen, und danach stimmt alles rückwirkend.

---

## Welcher Fall liegt vor?

| Was ist passiert? | Was ist zu tun? | Abschnitt |
|---|---|---|
| Der Faktor war von Anfang an falsch (z. B. 50 statt 40, oder das Display zeigt schon echte Werte) | nur `HOFWATT_FAKTOR_Zx` ändern | [1](#1-faktor-war-falsch-eingetragen) |
| Neuer Zähler eingebaut, Wandler bleiben | Tausch eintragen (alte + neue Stände) | [2](#2-zählertausch) |
| Neue Wandler, Zähler bleibt | neuen Faktor eintragen **und** Tausch eintragen (alter Faktor + Stände) | [3](#3-wandlertausch-neuer-faktor-ab-einem-tag) |
| Neuer Zähler **und** neue Wandler | neuen Faktor eintragen **und** Tausch eintragen (alter Faktor + alte + neue Stände) | [4](#4-zähler-und-wandler-gleichzeitig) |

Alle Änderungen passieren in der Datei `.env` auf der NAS:

```bash
cd /volume1/docker/hofwatt && vi .env
```

(`i` zum Schreiben, `Esc` und dann `:wq` zum Speichern und Beenden.)

Danach immer:

```bash
./deploy.sh
```

---

## 1. Faktor war falsch eingetragen

**So erkennt man es:** Die Tageswerte passen nicht zur Anlage. 40 kWp Volleinspeisung liefern im Winter etwa 10–60 kWh am Tag, im Sommer höchstens etwa 250 kWh. Ist der Wert in der App rund 50-mal zu groß, zeigt das Display schon echte Werte, dann ist der richtige Faktor **1**. Der Faktor steht auch auf der Rechnung des Messstellenbetreibers („Wandlerfaktor“, „Übersetzung“, z. B. 250/5 A = 50).

**Zu tun:**

1. In der `.env` den Faktor korrigieren, z. B.:
   ```
   HOFWATT_FAKTOR_Z2=40
   ```
2. `./deploy.sh`

Die App rechnet danach **alle** Daten mit dem neuen Faktor, auch die alten.

> Gab es schon einen Wandlertausch (Abschnitt 3), gilt `HOFWATT_FAKTOR_Zx` nur für die Zeit **danach**. Ein falscher alter Faktor wird dann im Tauscheintrag bei `faktor_alt` korrigiert.

---

## 2. Zählertausch

### Am Tag des Tauschs

Notieren oder fotografieren (meist steht es auch im Wechselprotokoll des Messstellenbetreibers):

- [ ] **Uhrzeit** des Tauschs (auf eine Stunde genau reicht)
- [ ] **Alter Zähler beim Ausbau:** Stand 1.8.0 (Bezug) und 2.8.0 (Einspeisung), so wie er auf dem Display steht
- [ ] **Neuer Zähler beim Einbau:** Stand 1.8.0 und 2.8.0 (oft 0)
- [ ] Hat sich der **Wandlerfaktor** geändert? (Normalerweise nicht, wenn nur der Zähler getauscht wurde.)

### Lesekopf auf den neuen Zähler

1. Hichi-Kopf auf die optische Schnittstelle des neuen Zählers setzen.
2. **PIN** für den neuen Zähler beim Messstellenbetreiber anfragen und eingeben (Taschenlampe). Ohne PIN fehlt die Leistung und die Stände sind gerundet.
3. In der Tasmota-Weboberfläche prüfen: Bezug und Einspeisung müssen dem Display entsprechen. Ist der neue Zähler ein anderer Typ, ggf. das Script anpassen (siehe [tasmota/README.md](tasmota/README.md)).
4. **Vorzeichen der Leistung** erneut prüfen (bei Einspeisung negativ). Ist es umgekehrt: `HOFWATT_LEISTUNG_INVERTIERT` in der `.env` anpassen.

### In der .env eintragen

Alles in **einer** Zeile. Alle Stände sind Display-Werte **ohne** Faktor:

```
HOFWATT_ZAEHLERTAUSCH=[{"zaehler":"z1","ab":"2028-05-02 10:00","alt":{"bezug_kwh":2781.4,"einspeisung_kwh":2641.2},"neu":{"bezug_kwh":0,"einspeisung_kwh":0}}]
```

| Angabe | Bedeutung |
|---|---|
| `zaehler` | `"z1"` (Netzbezug + Überschuss) oder `"z2"` (Volleinspeisung) |
| `ab` | Zeitpunkt des Tauschs, Ortszeit, Format `"JJJJ-MM-TT HH:MM"` |
| `alt` | Stände des alten Zählers beim Ausbau |
| `neu` | Stände des neuen Zählers beim Einbau |

Dann `./deploy.sh`.

---

## 3. Wandlertausch (neuer Faktor ab einem Tag)

Der Zähler bleibt, nur die Stromwandler und damit der Faktor ändern sich.

### Am Tag des Tauschs

- [ ] **Uhrzeit** des Tauschs
- [ ] **Alter** und **neuer** Wandlerfaktor (aus dem Protokoll des Messstellenbetreibers)
- [ ] Stand 1.8.0 und 2.8.0 auf dem Display **zum Zeitpunkt des Tauschs** (oder in der App unter „Zählerstände“ → „Display: …“)

### In der .env eintragen

Zwei Stellen ändern: oben den **neuen** Faktor, unten den Tausch mit dem **alten** Faktor. `neu` entfällt, weil der Zähler derselbe bleibt:

```
HOFWATT_FAKTOR_Z2=40
HOFWATT_ZAEHLERTAUSCH=[{"zaehler":"z2","ab":"2029-03-15 09:00","faktor_alt":50,"alt":{"bezug_kwh":12.4,"einspeisung_kwh":2820.7}}]
```

| Angabe | Bedeutung |
|---|---|
| `faktor_alt` | Wandlerfaktor **vor** dem Tausch |
| `alt` | Display-Stände zum Zeitpunkt des Tauschs |

Dann `./deploy.sh`.

---

## 4. Zähler und Wandler gleichzeitig

Wie Abschnitt 2, zusätzlich oben den neuen Faktor eintragen und im Tausch den alten als `faktor_alt`:

```
HOFWATT_FAKTOR_Z1=40
HOFWATT_ZAEHLERTAUSCH=[{"zaehler":"z1","ab":"2028-05-02 10:00","faktor_alt":50,"alt":{"bezug_kwh":2781.4,"einspeisung_kwh":2641.2},"neu":{"bezug_kwh":0,"einspeisung_kwh":0}}]
```

---

## Mehrere Tausche

Jeder Tausch bleibt für immer in der Liste stehen, denn er wird für die alten Daten gebraucht. Ein neuer Tausch kommt mit Komma dazu, alles in **einer** Zeile:

```
HOFWATT_ZAEHLERTAUSCH=[{"zaehler":"z1","ab":"2028-05-02 10:00","alt":{…},"neu":{…}},{"zaehler":"z2","ab":"2029-03-15 09:00","faktor_alt":50,"alt":{…}}]
```

Die Reihenfolge in der Liste ist egal. Die `{…}` oben stehen nur als Platzhalter, dort gehören die Stände hin.

---

## Danach prüfen

- [ ] `./deploy.sh` endet mit „✓ Hofwatt läuft“.
- [ ] In der App ist **kein** gelber Hinweis „Die neuen Werte von Zähler … passen nicht zum bisherigen Zählerstand“ zu sehen. Der Hinweis prüft alle 10 Minuten. Nach dem Deploy die App neu öffnen.
- [ ] Unter **Zählerstände** steht der Display-Wert des neuen Zählers und der richtige Faktor.
- [ ] Die **Tagesansicht** des Tauschtags sieht normal aus. Die Stunde des Tauschs trägt evtl. ein „≈“, weil dort kurz kein Zähler eingebaut war.
- [ ] **Monat** und **Jahr** zeigen keinen Einbruch oder Sprung.

---

## Wenn etwas nicht klappt

**`./deploy.sh` meldet „App oder Datenbank antworten nicht“.** Dann ist der Eintrag in der `.env` fehlerhaft und die App startet nicht. Die Ursache steht im Log:

```bash
sudo docker compose logs --tail 20 app
```

Beispiel: `HOFWATT_ZAEHLERTAUSCH, Eintrag 1: Angabe 'alt' fehlt`. Häufige Fehler:

- Zeile umgebrochen: Der ganze Eintrag muss in **einer** Zeile stehen.
- Komma statt Punkt bei Zahlen: richtig ist `2781.4`, nicht `2781,4`.
- Anführungszeichen vergessen oder typografische Anführungszeichen („ “) statt gerader (`"`), z. B. durch Kopieren aus Word.
- Klammer vergessen: Die Liste beginnt mit `[` und endet mit `]`, jeder Eintrag steht in `{ }`.

**Der gelbe Hinweis bleibt.** Dann passt der Eintrag nicht zu den Messwerten:

- Stimmt die Uhrzeit `ab` ungefähr? Sie muss **nach** dem letzten Wert des alten und **vor** dem ersten Wert des neuen Zählers liegen. Im Zweifel die Uhrzeit nehmen, zu der der Lesekopf auf dem neuen Zähler saß.
- Sind `alt` und `neu` richtig herum und ohne Faktor eingetragen?
- Ist der richtige Zähler (`z1`/`z2`) angegeben?

**Werte sehen nach dem Faktorwechsel um einen festen Faktor falsch aus.** Dann ist der Faktor vertauscht: oben (`HOFWATT_FAKTOR_Zx`) muss der **neue**, im Tausch (`faktor_alt`) der **alte** stehen.

---

## Was man nicht tun sollte

- **Keine Messdaten löschen**, um nach einem Tausch „sauber neu anzufangen“. Das ist nicht nötig, und die Historie (z. B. für den Akku-Rechner) wäre weg.
- **Bei einem Wandlertausch nicht nur `HOFWATT_FAKTOR_Zx` ändern.** Ohne Tauscheintrag würde der neue Faktor auch für die Zeit davor gelten.
- **Einen alten Tauscheintrag nicht entfernen**, auch Jahre später nicht.

---

## Hintergrund

Gespeichert werden die Display-Werte (`strom_*_roh`). Die App rechnet daraus einen durchgehenden Zählerstand: Display × Faktor, und nach jedem Tausch wird der neue Zähler nahtlos an den alten angesetzt. Mengen sind immer Differenzen dieses Zählerstands.

Die zusätzlich gespeicherten Werte ohne `_roh` (für Grafana) hat Telegraf mit dem jeweils eingetragenen Faktor multipliziert. Nach einer Korrektur oder einem Tausch stimmen sie für die Zeit davor nicht bzw. springen beim Tausch. Für eigene Auswertungen deshalb die `_roh`-Werte nehmen (siehe [README](README.md#daten-ohne-die-app-nutzen)).

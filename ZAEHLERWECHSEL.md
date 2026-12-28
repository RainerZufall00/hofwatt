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
| Der Faktor war von Anfang an falsch (z. B. 50 statt 40, oder das Display zeigt schon echte Werte) | nur `HOFWATT_FAKTOR_Zx` in der Projekt-Konfiguration ändern | [1](#1-faktor-war-falsch-eingetragen) |
| Neuer Zähler eingebaut, Wandler bleiben | Tausch in der App eintragen (alte + neue Stände) | [2](#2-zählertausch) |
| Neue Wandler, Zähler bleibt | neuen Faktor in der Projekt-Konfiguration **und** Tausch in der App (alter Faktor + Stände) | [3](#3-wandlertausch-neuer-faktor-ab-einem-tag) |
| Neuer Zähler **und** neue Wandler | neuen Faktor in der Projekt-Konfiguration **und** Tausch in der App (alter Faktor + alte + neue Stände) | [4](#4-zähler-und-wandler-gleichzeitig) |

Es gibt zwei Stellen:

- **Der Tausch** wird in der App eingetragen: ganz unten auf **Einstellungen** tippen, PIN eingeben (`HOFWATT_EINSTELLUNGEN_PIN` in der Projekt-Konfiguration), **Bearbeiten**, Abschnitt **„Zähler- und Wandlertausch“** → **+ Tausch eintragen** → **Speichern**. Das wirkt sofort, ohne Neustart.
- **Der aktuelle Wandlerfaktor** steht in der Projekt-Konfiguration auf der NAS, weil auch Telegraf ihn braucht. Ändern: **Container Manager → Projekt → hofwatt → Stoppen → Registerkarte „YAML-Konfiguration“ → Bearbeiten**, den Wert **bei telegraf und bei app** ändern (z. B. `HOFWATT_FAKTOR_Z2: "40"`, steht zweimal), **Speichern**, Projekt neu **erstellen** bzw. starten.
  (Bei der Installation per SSH: Wert in der `.env` ändern, dann `./deploy.sh`.)
  **In Home Assistant** stehen Faktor und PIN stattdessen einmal unter **Add-on Hofwatt → Konfiguration**. Danach das Add-on neu starten. Das gilt überall, wo unten „Projekt-Konfiguration“ steht.

Die App zeigt unter **Einstellungen → Technik** an, welcher Faktor gerade gilt.

---

## 1. Faktor war falsch eingetragen

**So erkennt man es:** Die Tageswerte passen nicht zur Anlage. 40 kWp Volleinspeisung liefern im Winter etwa 10–60 kWh am Tag, im Sommer höchstens etwa 250 kWh. Ist der Wert in der App rund 50-mal zu groß, zeigt das Display schon echte Werte, dann ist der richtige Faktor **1**. Der Faktor steht auch auf der Rechnung des Messstellenbetreibers („Wandlerfaktor“, „Übersetzung“, z. B. 250/5 A = 50).

**Zu tun:**

1. In der Projekt-Konfiguration den Faktor korrigieren (siehe oben), z. B.:
   ```
   HOFWATT_FAKTOR_Z2: "40"
   ```
   (bei telegraf und bei app)
2. Speichern und das Projekt neu erstellen.

Die App rechnet danach **alle** Daten mit dem neuen Faktor, auch die alten. In der App ist dafür nichts einzutragen.

> Gab es schon einen Wandlertausch (Abschnitt 3), gilt `HOFWATT_FAKTOR_Zx` nur für die Zeit **danach**. Ein falscher alter Faktor wird dann im Tauscheintrag in der App bei „Wandlerfaktor vor dem Tausch“ korrigiert.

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
4. **Vorzeichen der Leistung** erneut prüfen (bei Einspeisung negativ). Ist es umgekehrt: `HOFWATT_LEISTUNG_INVERTIERT` in der Projekt-Konfiguration anpassen und das Projekt neu erstellen.

### In der App eintragen

**Einstellungen → Bearbeiten → Zähler- und Wandlertausch → + Tausch eintragen:**

| Feld | Eintrag |
|---|---|
| Zähler | Zähler 1 (Netzbezug + Überschuss) oder Zähler 2 (Volleinspeisung) |
| Was wurde getauscht? | **Zählertausch** |
| Zeitpunkt | Uhrzeit des Tauschs (Ortszeit) |
| Alter Zähler beim Ausbau | Bezug (1.8.0) und Einspeisung (2.8.0) vom Display, **ohne** Faktor, z. B. 2781,4 und 2641,2 |
| Neuer Zähler beim Einbau | Bezug und Einspeisung des neuen Zählers, meist 0 |

Dann **Speichern**. Fehlt etwas oder ist ein Wert unmöglich, markiert die App das Feld rot und speichert nicht.

---

## 3. Wandlertausch (neuer Faktor ab einem Tag)

Der Zähler bleibt, nur die Stromwandler und damit der Faktor ändern sich.

### Am Tag des Tauschs

- [ ] **Uhrzeit** des Tauschs
- [ ] **Alter** und **neuer** Wandlerfaktor (aus dem Protokoll des Messstellenbetreibers)
- [ ] Stand 1.8.0 und 2.8.0 auf dem Display **zum Zeitpunkt des Tauschs** (oder in der App unter „Zählerstände“ → „Display: …“)

### Eintragen – zwei Stellen

1. **In der App** (Einstellungen → Bearbeiten → + Tausch eintragen):
   - Was wurde getauscht? **Wandlertausch**
   - Zeitpunkt, Display-Stände zum Zeitpunkt des Tauschs
   - **Wandlerfaktor vor dem Tausch**, z. B. 50

   → **Speichern**
2. **In der Projekt-Konfiguration** den **neuen** Faktor eintragen (bei telegraf und bei app), z. B. `HOFWATT_FAKTOR_Z2: "40"`, dann das Projekt neu erstellen.

Die Reihenfolge ist egal. Bis beides erledigt ist, können die Werte seit dem Tausch kurz falsch aussehen; danach stimmt alles rückwirkend.

---

## 4. Zähler und Wandler gleichzeitig

Wie Abschnitt 2, aber bei „Was wurde getauscht?“ **Zähler- und Wandlertausch** wählen: Dann fragt die App die Stände des alten und des neuen Zählers **und** den Wandlerfaktor vor dem Tausch ab. Zusätzlich den neuen Faktor in der Projekt-Konfiguration eintragen und das Projekt neu erstellen.

---

## Mehrere Tausche

Jeder Tausch bleibt für immer in der Liste stehen, denn er wird für die alten Daten gebraucht. Ein weiterer Tausch kommt einfach mit **+ Tausch eintragen** dazu. Die App sortiert die Einträge selbst nach Zeitpunkt.

Ein falsch eingetragener Tausch lässt sich jederzeit korrigieren: Werte im Eintrag ändern und speichern. Die App rechnet danach sofort alle Daten neu.

---

## Danach prüfen

- [ ] Die App hat „Gespeichert ✓“ gemeldet (und, falls der Faktor geändert wurde, laufen nach dem Neu-Erstellen alle fünf Container und unter Einstellungen → Technik steht der neue Faktor).
- [ ] In der App ist **kein** gelber Hinweis „Die neuen Werte von Zähler … passen nicht zum bisherigen Zählerstand“ zu sehen. Nach dem Speichern wird sofort neu geprüft, sonst alle 10 Minuten. Die Übersicht ggf. neu öffnen.
- [ ] Unter **Zählerstände** steht der Display-Wert des neuen Zählers und der richtige Faktor.
- [ ] Die **Tagesansicht** des Tauschtags sieht normal aus. Die Stunde des Tauschs trägt evtl. ein „≈“, weil dort kurz kein Zähler eingebaut war.
- [ ] **Monat** und **Jahr** zeigen keinen Einbruch oder Sprung.

---

## Wenn etwas nicht klappt

**Die App speichert nicht und markiert Felder rot.** Oben steht, was fehlt, z. B. „Zählertausch 1 › alter Zähler › Einspeisung: fehlt“ oder „Zeitpunkt: liegt in der Zukunft“. Zahlen dürfen mit Komma oder Punkt eingegeben werden.

**„Die PIN stimmt nicht“ / „Zu viele falsche PINs“.** Die PIN steht in der Projekt-Konfiguration auf der NAS (`HOFWATT_EINSTELLUNGEN_PIN`). Nach 10 Fehlversuchen ist das Speichern 10 Minuten gesperrt.

**Die App startet nach der Änderung nicht (Container startet immer wieder neu).** Die Ursache steht im Protokoll: Container Manager → Container → `hofwatt-app-1` → Protokoll.

Meist ist ein Wert keine Zahl (z. B. `HOFWATT_FAKTOR_Z2: "40,0"` statt `"40"`) oder die Einstellungsdatei wurde von Hand bearbeitet und ist fehlerhaft. Dann in der File Station die vorige Fassung zurückholen: `docker/hofwatt/app/einstellungen.bak` nach `einstellungen.json` kopieren (oder eine aus `docker/hofwatt/backup/voll/`, siehe README → Wiederherstellen).

**Der gelbe Hinweis bleibt.** Dann passt der Eintrag nicht zu den Messwerten:

- Stimmt der **Zeitpunkt** ungefähr? Er muss **nach** dem letzten Wert des alten und **vor** dem ersten Wert des neuen Zählers liegen. Im Zweifel die Uhrzeit nehmen, zu der der Lesekopf auf dem neuen Zähler saß.
- Sind die Stände des alten und des neuen Zählers richtig herum und **ohne** Faktor eingetragen?
- Ist der richtige Zähler ausgewählt?

**Werte sehen nach dem Faktorwechsel um einen festen Faktor falsch aus.** Dann ist der Faktor vertauscht: In der Projekt-Konfiguration (`HOFWATT_FAKTOR_Zx`) muss der **neue**, im Tausch in der App („Wandlerfaktor vor dem Tausch“) der **alte** stehen.

---

## Was man nicht tun sollte

- **Keine Messdaten löschen**, um nach einem Tausch „sauber neu anzufangen“. Das ist nicht nötig, und die Historie (z. B. für den Akku-Rechner) wäre weg.
- **Bei einem Wandlertausch nicht nur `HOFWATT_FAKTOR_Zx` ändern.** Ohne Tauscheintrag in der App würde der neue Faktor auch für die Zeit davor gelten.
- **Einen alten Tauscheintrag nicht entfernen**, auch Jahre später nicht.

---

## Hintergrund

Gespeichert werden die Display-Werte (`strom_*_roh`). Die Tauscheinträge liegen in `app/einstellungen.json` im Datenordner und werden jede Nacht mitgesichert. Die App rechnet daraus einen durchgehenden Zählerstand: Display × Faktor, und nach jedem Tausch wird der neue Zähler nahtlos an den alten angesetzt. Mengen sind immer Differenzen dieses Zählerstands.

Die zusätzlich gespeicherten Werte ohne `_roh` (für Grafana) hat Telegraf mit dem jeweils eingetragenen Faktor multipliziert. Nach einer Korrektur oder einem Tausch stimmen sie für die Zeit davor nicht bzw. springen beim Tausch. Für eigene Auswertungen deshalb die `_roh`-Werte nehmen (siehe [README](README.md#daten-ohne-die-app-nutzen)).

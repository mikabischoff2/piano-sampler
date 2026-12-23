# Piano-Sampler

**Hol dir die Klänge deines E-Pianos als WAV-Dateien.** Die App spielt dein Piano über USB von selbst durch, nimmt jede Taste in mehreren Anschlagstärken auf und speichert alles als fertiges Sample-Paket.

*In English: a browser app that plays your digital piano over MIDI, records every key at several velocities and exports WAV files plus an SFZ instrument. The interface is in German.*

**App öffnen:** https://mikabischoff2.github.io/piano-sampler/ (in Chrome oder Edge am Computer)

Ohne Internet geht es auch: oben auf „Code“ → „Download ZIP“, entpacken und `index.html` öffnen.

## Was die App kann

- Nimmt bis zu 88 Tasten einzeln auf, es wird nichts umgerechnet.
- Sucht selbst, bei welchen Anschlagstärken das Piano den Klang wechselt.
- Nimmt mehrere Klänge nacheinander auf und schaltet sie auf Wunsch per MIDI um.
- Sichert jeden Ton sofort. Du kannst anhalten und später weitermachen.
- Zeigt übersteuerte und stumme Töne an, einzelne Töne lassen sich neu aufnehmen.
- Läuft komplett im Browser. Die Aufnahmen werden nirgendwo hochgeladen.

Ein Klang mit 88 Tasten und acht Anschlagstärken dauert höchstens etwa anderthalb Stunden.

> **Stand:** Bisher nur mit einem simulierten Piano getestet. Probier zuerst den Testton und ein paar Tasten aus, bevor du alles aufnimmst.

## Was du brauchst

- Einen Computer mit **Chrome oder Edge**. Safari kann kein Web MIDI.
- Das **USB-Kabel** vom Piano (USB to Host) zum Rechner.
- Ein **AUX-Kabel** (3,5 mm Klinke, stereo) vom Kopfhörer- oder Line-Ausgang des Pianos in den **Line-In** des Rechners. Bei einem 6,3-mm-Ausgang brauchst du einen Adapter. Ohne Line-In geht ein kleines USB-Audio-Interface.
- Manche Pianos schicken den Ton direkt über USB. Dann erscheint das Piano in der Liste der Eingänge und das AUX-Kabel entfällt.

## So geht's

1. Seite öffnen, „Piano und Audio verbinden“ drücken und beide Freigaben erlauben.
2. Line-In auswählen und den Testton machen. Ideal sind −12 bis −3 dB. Danach die Lautstärke am Piano nicht mehr ändern.
3. „Stufen automatisch erkennen“ drücken.
4. „Aufnahme starten“. Jeder Ton wird sofort gesichert, nach einer Unterbrechung geht es an derselben Stelle weiter. Der Rechner darf dabei nicht in den Ruhezustand gehen.
5. Klang anhören und als ZIP speichern.

Hall und andere Effekte am Piano vorher ausschalten, sonst sind sie fest mit drauf.

## Was im ZIP liegt

- `samples/060_C4_v127.wav`: MIDI-Nummer, Ton, Anschlagstärke. Die Lautstärken bleiben, wie sie waren.
- `….sfz`: fertiges Instrument für SFZ-Player wie sforzando.
- `samples.json`: dieselbe Liste zum Einlesen in eigene Programme.

## Grenzen

- Töne enden nach der eingestellten Länge mit einer kurzen Ausblendung. Dauertöne wie Orgel oder Streicher werden nicht geloopt.
- Die Klänge gehören dem Hersteller des Pianos. Für dich selbst aufnehmen ist etwas anderes als die Samples zu veröffentlichen, deshalb gehören sie nicht in dieses Repository.

## Tests

`npm install && npm test` spielt alles mit einem virtuellen Piano durch.

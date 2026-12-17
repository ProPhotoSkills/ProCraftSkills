# procraftskills – Worker v4 (17.12.2026) · NICHT deployt

v4 = v3 mit Space-Aufbau: kompakter Kopf als Karte, drei Spalten (Filter · Inhalt · Info), Landschaft Ollantaytambo als Seitenhintergrund (public/bilder/hg_landschaft.jpg). Ältere Stände: procraftskills_v3, v2, v1.

Helle Oberfläche „Sonne“, echte Fotos aus Peru. Neu in v3:
- **Linke Spalte:** Länder (Peru aktiv, Mexiko/Guatemala/Bolivien/Ecuador/Kolumbien/Dänemark „bald“), Regionen, Handwerk – mit Fotos im Hintergrund.
- **Kategorien** als eigener Bereich mit Foto-Kacheln (Weberei, Strick, Stickerei, Leder, Malerei, Holz & Metall, Pflanzenfasern, Läden & Märkte).
- **Profilseite je Werkstatt:** `/#w=M04` usw.
- **15 Sprachen** (Auswahl oben rechts): Deutsch, Englisch, Spanisch, Portugiesisch, Französisch, Italienisch, Japanisch, Chinesisch, Koreanisch, Russisch, Arabisch (von rechts nach links), Hindi, Türkisch, Niederländisch, Polnisch. Übersetzt ist die Oberfläche; Beitragstexte bleiben in der Originalsprache.
- **Hochladen:** Seite `/hochladen` mit Passwort. Fotos werden im Browser auf 1600 px verkleinert, im Bucket R2 gespeichert, mit Datum und Prüfsumme (SHA-256). Neue Beiträge erscheinen sofort oben im Feed und lassen sich dort wieder löschen.

## Routen
| Route | |
|---|---|
| GET / | die Seite |
| GET /hochladen | Formular zum Hochladen (nicht für Suchmaschinen) |
| GET /api/werkstaetten | Werkstätten als JSON |
| GET /api/beitraege | hochgeladene Beiträge (neueste zuerst, max. 40) |
| POST /api/hochladen | neuer Beitrag, Kopfzeile `X-Upload-Key` = Passwort, bis 8 Fotos à 6 MB |
| DELETE /api/beitraege/<id> | Beitrag löschen (mit Passwort) |
| GET /u/<datei> | hochgeladenes Foto |

## Dateien
| Datei | Inhalt |
|---|---|
| index.ts | Worker, VERSION 4 |
| app.html + werkstaetten.json | Fassung **mit Namen** (37 Werkstätten) – nur intern |
| anon/app.html + anon/werkstaetten.json | Fassung **ohne Namen/Schilder/Kontakte** (23) – für eine öffentliche Live-Demo |
| hochladen.html | Hochlade-Seite |
| public/bilder, public/logo | Fotos und Icon |
| wrangler.toml | Name `procraftskills-v4`, Assets, R2-Bucket `BILDER` |

## Live schalten (einmalig)
1. Cloudflare → R2 → Bucket `procraftskills-bilder` anlegen.
2. Gewählte Fassung nach oben kopieren (für öffentlich: `anon/app.html` und `anon/werkstaetten.json`).
3. Repo bei GitHub, dann Cloudflare → Workers & Pages → Erstellen → Repository importieren.
4. Im Worker → Einstellungen → Variablen und Geheimnisse: Geheimnis `UPLOAD_KEY` = selbst gewähltes Passwort.
5. Danach: `https://<worker>/hochladen` aufrufen, Passwort eingeben, Fotos hochladen.

Ohne R2-Bucket läuft die Seite trotzdem, nur Hochladen geht dann nicht. Die Beispiel-Beiträge sind erfunden, die Aussteller haben nicht zugestimmt.

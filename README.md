# Oeffi Web

Einfache Web-App für Echtzeit-Ankünfte, Abfahrten und Fahrtverläufe auf Basis von [Transitous](https://transitous.org) / [MOTIS](https://github.com/motis-project/motis). Ohne API-Key.

## Starten

Mit Docker:

```bash
cd backend
docker compose up --build
```

Ohne Docker:

```bash
cd frontend && npm ci && npm run build
cd ../backend && go run .
```

Die App läuft danach unter `http://localhost:8080`, die API-Dokumentation unter `/swagger` bzw. `/openapi.yaml`.

## Datenquellen & Lizenz

- Fahrplan- und Echtzeitdaten: [Transitous](https://transitous.org) ([Quellen](https://transitous.org/sources/), [API-Hinweise](https://transitous.org/api/))
- Kartendaten: © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)
- Code: [MIT-Lizenz](LICENSE)

Beim eigenen Hosting bitte `TRANSITOUS_USER_AGENT` auf die eigene Projekt-URL oder Kontaktadresse setzen. Alle Fahrplanangaben ohne Gewähr.

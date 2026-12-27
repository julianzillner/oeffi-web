# Backend

Go-Backend (Echo v5) für die [Transitous / MOTIS 2 API](https://transitous.org). Liefert zusätzlich das gebaute Angular-Frontend aus `FRONTEND_DIR` aus.

## Starten

```bash
go run .
```

Docker:

```bash
docker compose up --build
```

Swagger UI: `/swagger` · OpenAPI YAML: `/openapi.yaml`

## Optionale Umgebungsvariablen

| Variable | Standard |
| --- | --- |
| `PORT` | `8080` |
| `FRONTEND_DIR` | `../frontend/dist/frontend/browser` |
| `TRANSITOUS_BASE_URL` | `https://api.transitous.org` |
| `TRANSITOUS_USER_AGENT` | `Oeffi-Web/1.0 (https://github.com/julianzillner/oeffi-Web)` |
| `SITE_OWNER` | *(leer)* |
| `IMPRESSUM_URL` | *(leer)* |

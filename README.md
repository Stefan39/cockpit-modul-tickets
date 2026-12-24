# Cockpit-Modul „Tickets“

Offenes Modul für das [Cockpit](https://github.com/Stefan39/cockpit): offene Tickets aus Jira im Cockpit sehen. Eine Liste
mit Filtern nach Projekt, Status und Zuständigen, die Widgets „Meine offenen Tickets“ und „Tickets nach Status“ und die
Fähigkeit „Ticket erzeugen“ für andere Module.

## Voraussetzungen

- Cockpit **2.6.0** oder neuer
- Jira Cloud (Links führen nur auf `atlassian.net`)
- ein Agent `tickets-sync`, der Jira in das Fachschema `tickets` abgleicht; die n8n-Vorlage folgt

Einrichten: siehe [`docs/handbuch/betreuer/tickets.md`](docs/handbuch/betreuer/tickets.md).

## Inhalt

| Pfad | Was |
| --- | --- |
| `cockpit-modul.yaml` | Modul-Manifest: Menü, Widgets, Agent, Ereignis, Fähigkeit, die Seite (`ansicht`) |
| `sql/tickets/` | Fachmigrationen des Schemas `tickets` |
| `sql/cockpit/` | Modul-View und Widget-Views |
| `demo/tickets.sql` | erfundene Tickets für eine Demo-Instanz |
| `docs/handbuch/benutzer/tickets.md` | Liste, Filter, Widgets |
| `docs/handbuch/admin/tickets.md` | Sichtbarkeit, Meldungen, Widgets |
| `docs/handbuch/betreuer/tickets.md` | Einrichten, Agentenrolle, Entwicklung |
| `test/` | Manifest, Views, Einspielen und Rechte |

## Entwicklung

```bash
npm ci
TEST_DATABASE_URL=postgres://postgres:dev@localhost:5432/tickets_modul_test npm test   # Name muss auf _test enden
npm run typecheck
npm run lint
npm run secretscan
```

Die Datenbank-Tests brauchen PostgreSQL 16 (etwa den Dev-Stack des Kerns, `docker/compose.dev.yaml`); ohne
`TEST_DATABASE_URL` werden sie übersprungen, und das zählt nicht als grün.

## Lizenz

Apache-2.0, siehe [LICENSE](LICENSE).

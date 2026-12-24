# Cockpit-Modul „Tickets“

Offenes Modul für das [Cockpit](https://github.com/Stefan39/cockpit): offene Tickets aus Jira im Cockpit sehen. Eine Liste
mit Filtern nach Projekt, Status und Zuständigen, die Widgets „Meine offenen Tickets“ und „Tickets nach Status“ und die
Fähigkeit „Ticket erzeugen“ für andere Module.

## Ereignisse

| Ereignis | Wann |
| --- | --- |
| `tickets.auftrag-gescheitert` | Jira hat das Ticket zu einem Auftrag abgelehnt (je Auftrag höchstens einmal am Tag) |
| `tickets.abgleich-gestoert` | der Abgleich mit Jira war gestört (höchstens einmal am Tag) |

## Voraussetzungen

- Cockpit **2.6.0** oder neuer
- Jira Cloud (Links führen nur auf `atlassian.net`)
- n8n für den Agenten `tickets-sync` (Vorlage in `vorlagen/`)

Einrichten: siehe [`docs/handbuch/betreuer/tickets.md`](docs/handbuch/betreuer/tickets.md).

## Inhalt

| Pfad | Was |
| --- | --- |
| `cockpit-modul.yaml` | Modul-Manifest: Menü, Widgets, Agent, Ereignis, Fähigkeit, die Seite (`ansicht`) |
| `sql/tickets/` | Fachmigrationen des Schemas `tickets` |
| `sql/cockpit/` | Modul-View und Widget-Views |
| `vorlagen/` | n8n-Vorlage `tickets-sync`, ihre Logik und SQL |
| `demo/tickets.sql` | erfundene Tickets für eine Demo-Instanz |
| `docs/handbuch/benutzer/tickets.md` | Liste, Filter, Widgets |
| `docs/handbuch/admin/tickets.md` | Sichtbarkeit, Meldungen, Widgets |
| `docs/handbuch/betreuer/tickets.md` | Einrichten, Agentenrolle, Entwicklung |
| `test/` | Manifest, Views, Einspielen, Rechte und der ganze Abgleich |

## Entwicklung

```bash
npm ci
TEST_DATABASE_URL=postgres://postgres:dev@localhost:5432/tickets_modul_test npm test   # Name muss auf _test enden
npm run typecheck
npm run lint
npm run secretscan
npm run vorlage   # nach Änderungen an vorlagen/ oder scripts/vorlage-bauen.mjs
```

Die Datenbank-Tests brauchen PostgreSQL 16 (etwa den Dev-Stack des Kerns, `docker/compose.dev.yaml`); ohne
`TEST_DATABASE_URL` werden sie übersprungen, und das zählt nicht als grün.

## Lizenz

Apache-2.0, siehe [LICENSE](LICENSE).

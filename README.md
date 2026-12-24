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

- Cockpit **2.8.0** oder neuer mit eingerichtetem Installer
- Jira Cloud (Links führen nur auf `atlassian.net`)
- n8n für den Agenten `tickets-sync` (Vorlage in `vorlagen/`)

Installieren: im Cockpit unter Verwaltung → Module mit der Adresse `https://github.com/Stefan39/cockpit-modul-tickets` und
der Version `0.2.0`. Danach den Agenten einrichten, oder von 0.1.0 umsteigen: siehe
[`docs/handbuch/betreuer/tickets.md`](docs/handbuch/betreuer/tickets.md).

## Inhalt

| Pfad | Was |
| --- | --- |
| `cockpit-modul.yaml` | Modul-Manifest: Menü, Widgets, Agent, Ereignis, Fähigkeit, die Seite (`ansicht`) |
| `sql/tickets/` | Fachmigrationen des Schemas `tickets` |
| `sql/views/` | Modul-View und Widget-Views |
| `sql/rechte.sql` | Rechte der Rolle `tickets_agent` |
| `vorlagen/` | n8n-Vorlage `tickets-sync`, ihre Logik und SQL |
| `demo/tickets.sql` | erfundene Tickets für eine Demo-Instanz |
| `docs/handbuch/benutzer/tickets.md` | Liste, Filter, Widgets |
| `docs/handbuch/admin/tickets.md` | Sichtbarkeit, Meldungen, Widgets |
| `docs/handbuch/betreuer/tickets.md` | Installieren, Umstieg von 0.1.0, Abgleich |
| `test/` | Manifest, Views, Installation und Umstieg, Rechte und der ganze Abgleich |

## Entwicklung

```bash
docker run -d --rm --name tickets-test-pg -e POSTGRES_PASSWORD=test -p 127.0.0.1:55432:5432 postgres:16-alpine
npm ci
TEST_DATABASE_URL=postgres://postgres:test@localhost:55432/tickets_modul_test npm test   # Name muss auf _test enden
npm run typecheck
npm run lint
npm run secretscan
npm run vorlage   # nach Änderungen an vorlagen/ oder scripts/vorlage-bauen.mjs
docker stop tickets-test-pg
```

Die Datenbank-Tests brauchen ein **eigenes** PostgreSQL 16 mit einem Superuser: sie legen die Rollen `tickets_modul` und
`tickets_agent` an und entfernen sie wieder, und Rollen gelten für den ganzen Server. Nicht den Dev-Stack verwenden, wenn
dort das Modul eingerichtet ist. Ohne `TEST_DATABASE_URL` werden sie übersprungen, und das zählt nicht als grün.

## Lizenz

Apache-2.0, siehe [LICENSE](LICENSE).

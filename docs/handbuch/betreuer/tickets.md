# Modul „Tickets“ einrichten (Betreuer)

Voraussetzung: Cockpit **2.6.0** oder neuer (`kern: ">=2.6.0"` im Manifest). Das Cockpit spielt weder Fachmigrationen noch
Views ein und schreibt nie in `tickets.*`: das tut der Einrichter, die Daten schreibt der Agent.

> Die n8n-Vorlage für den Agenten `tickets-sync` liegt diesem Stand noch nicht bei. Ohne Agenten bleibt die Liste leer und
> Aufträge bleiben offen.

## Aufbau

| Teil | Datei | Wer schreibt |
| --- | --- | --- |
| Fachschema `tickets` (Tabelle `ticket`, Buchführung `_migration`) | `sql/tickets/0001_ticket.sql` | der Agent `tickets-sync` |
| Modul-View | `sql/cockpit/v_modul_tickets_ticket.sql` | niemand |
| Widget-Views | `sql/cockpit/v_modul_tickets_widget_meine.sql`, `…_status.sql` | niemand |
| Manifest | `cockpit-modul.yaml` | – |
| Demo-Daten | `demo/tickets.sql` | nur für eine Demo-Instanz |

## Was die Views rechnen

- **Offen** ist jede Zeile ohne `geloescht_am` mit `status_kategorie` `offen` oder `in_arbeit`. Erledigte erscheinen nirgends.
- **Überfällig** (rot) ist, was vor dem heutigen Tag in Europe/Berlin fällig war (`tickets.heute()`), unabhängig von der
  Zeitzone der Datenbank. Sonst ist „in Arbeit“ gelb, alles andere grün.
- **Meine:** `zustaendig_email` gleich der E-Mail des Cockpit-Kontos (Groß- und Kleinschreibung egal). Jira gibt Adressen
  nicht immer heraus; ist die Spalte leer, steht das Ticket in der Liste, aber bei niemandem unter „Meine“.

## Links

Erlaubt sind nur `https`-Adressen unter `atlassian.net`. Liegt Ihr Ticketsystem woanders, ändern Sie `domains` bei der Spalte
`link` im Manifest **vor** dem Einspielen; sonst steht die Adresse nur als Text da.

## Einrichten

Reihenfolge wie bei jedem Fachmodul: Fachmigration → Rolle → Views → Manifest. `<pg>` steht für den Postgres-Dienst, `<db>`
für die Datenbank des Cockpits.

### 1. Fachmigration

Genau einmal (eine schon gebuchte bricht mit „schon eingespielt“ ab); die Herkunft kommt über `PGOPTIONS` in die
Buchführung `tickets._migration`:

```bash
docker compose exec -T -e PGOPTIONS="-c fach.herkunft=cockpit-modul-tickets@<commit>:tickets/0001_ticket.sql" <pg> \
  psql -U postgres -v ON_ERROR_STOP=1 -d <db> < sql/tickets/0001_ticket.sql
```

### 2. Rolle für den Agenten

Der Agent schreibt nur in `tickets`, nie in `cockpit`. Eine eigene Rolle, angelegt vom Einrichter (nicht von der Migration):

```sql
CREATE ROLE tickets_agent LOGIN PASSWORD '<aus dem Passwortspeicher>';
GRANT USAGE ON SCHEMA tickets TO tickets_agent;
GRANT SELECT, INSERT, UPDATE ON tickets.ticket TO tickets_agent;
GRANT SELECT ON tickets._migration TO tickets_agent;
-- kein DELETE (die Tabellen lehnen es ohnehin ab), kein Recht auf cockpit.*, kein CREATE
```

Mit dem Cockpit spricht der Agent nur über die Agenten-API: ein Token mit `vorgang_lesen` (Aufträge lesen) und
`modul_schreiben` (Aufträge annehmen und erledigen, Ereignisse auslösen):

```bash
docker compose exec cockpit node dist/cli/index.js api-token-erzeugen --name tickets-sync --scope vorgang_lesen --scope modul_schreiben
```

Den Token legt der Einrichter beim Agenten ab, nie im Repo.

### 3. Views

```bash
for v in v_modul_tickets_ticket v_modul_tickets_widget_meine v_modul_tickets_widget_status; do
  docker compose exec -T <pg> psql -U postgres -v ON_ERROR_STOP=1 -d <db> < sql/cockpit/$v.sql
done
```

Jede Datei übergibt ihre View am Ende der Rolle `cockpit`.

### 4. Manifest

```bash
docker compose exec -T cockpit node dist/cli/index.js modul-einspielen \
  --herkunft "cockpit-modul-tickets@<commit>:cockpit-modul.yaml" < cockpit-modul.yaml
docker compose exec cockpit node dist/cli/index.js module-auflisten
```

`modul-einspielen` prüft Schema und Kernversion, dass `tickets` mindestens bis 0001 eingespielt ist, und die Modul-View gegen
den Vertrag. Die Widget-Views prüft der Kern erst beim Lesen.

## Demo

```bash
docker compose exec -T <pg> psql -U postgres -v ON_ERROR_STOP=1 -d <db> < demo/tickets.sql
```

Zehn erfundene Tickets, davon eines erledigt. „Meine offenen Tickets“ zeigt sie nur einem Konto mit
`erika.beispiel@demo.invalid` oder `max.muster@demo.invalid`.

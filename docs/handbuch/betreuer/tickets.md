# Modul „Tickets“ einrichten (Betreuer)

Voraussetzung: Cockpit **2.6.0** oder neuer (`kern: ">=2.6.0"` im Manifest). Das Cockpit spielt weder Fachmigrationen noch
Views ein und schreibt nie in `tickets.*`: das tut der Einrichter, die Daten schreibt der Agent.

Der Agent `tickets-sync` ist ein n8n-Workflow (`vorlagen/tickets-sync.n8n.json`, unten „Abgleich“). Ohne ihn bleibt die
Liste leer und Aufträge bleiben offen.

## Aufbau

| Teil | Datei | Wer schreibt |
| --- | --- | --- |
| Fachschema `tickets` (Tabelle `ticket`, Buchführung `_migration`) | `sql/tickets/0001_ticket.sql` | der Agent `tickets-sync` |
| Buchführung des Agenten (`sperre`, `auftrag`) | `sql/tickets/0002_abgleich.sql` | der Agent `tickets-sync` |
| n8n-Vorlage | `vorlagen/tickets-sync.n8n.json` (erzeugt aus `vorlagen/tickets.js`, `knoten/`, `sql/`) | – |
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

In Nummernfolge, jede Datei genau einmal (eine schon gebuchte bricht mit „schon eingespielt“ ab); die Herkunft kommt über
`PGOPTIONS` in die Buchführung `tickets._migration`:

```bash
for f in 0001_ticket 0002_abgleich; do
  docker compose exec -T -e PGOPTIONS="-c fach.herkunft=cockpit-modul-tickets@<commit>:tickets/$f.sql" <pg> \
    psql -U postgres -v ON_ERROR_STOP=1 -d <db> < sql/tickets/$f.sql
done
```

### 2. Rolle für den Agenten

Der Agent schreibt nur in `tickets`, nie in `cockpit`. Eine eigene Rolle, angelegt vom Einrichter (nicht von der Migration):

```sql
CREATE ROLE tickets_agent LOGIN PASSWORD '<aus dem Passwortspeicher>';
GRANT USAGE ON SCHEMA tickets TO tickets_agent;
GRANT SELECT, INSERT, UPDATE ON tickets.ticket, tickets.sperre, tickets.auftrag TO tickets_agent;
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

`modul-einspielen` prüft Schema und Kernversion, dass `tickets` mindestens bis 0002 eingespielt ist, und die Modul-View gegen
den Vertrag. Die Widget-Views prüft der Kern erst beim Lesen.

## Abgleich (n8n-Vorlage `tickets-sync`)

Alle 5 Minuten. Jeder Schritt läuft für **alle** Aufträge des Laufs, erst dann folgt der nächste (also erst alle annehmen,
dann für alle suchen, dann alle anlegen):

1. Einstellungen prüfen (ein nicht ausgefüllter Platzhalter `<…>` bricht ab), dann die Sperre nehmen. Läuft schon ein Lauf,
   endet dieser sofort.
2. Offene Tickets der Leseprojekte aus Jira lesen und in `tickets.ticket` schreiben. Was nicht mehr geliefert wird, wird
   `erledigt`, aber nur nach einem vollständigen Lesen ohne Fehler und ohne Warnung und nicht in den ersten 30 Minuten eines
   Tickets (die Suche von Jira läuft nach). Gelöscht wird nie; ein wiedergekehrtes Ticket ist wieder offen. **Wird ein
   Projekt aus `leseProjekte` entfernt, gelten seine Tickets als erledigt.**
3. Aufträge „Ticket erzeugen“ holen, höchstens 20 je Lauf (zuerst neue, dann die am längsten nicht bearbeiteten; der Rest
   folgt im nächsten Lauf): annehmen → nach dem Label `cockpit-<instanz>-auftrag-<nummer>` suchen → Merker schreiben →
   fehlende anlegen → melden → eintragen.
4. Sperre freigeben; war etwas gestört, das Ereignis „Abgleich mit Jira gestört“ (höchstens einmal am Tag) und die
   Ausführung in n8n als gescheitert beenden.

Der Workflow ruft in Jira nur zwei Dinge auf: die Suche (`GET /search/jql`) und das Anlegen (`POST /issue`).

**Kein zweites Ticket:** War ein Auftrag schon vor dem Lauf angenommen (ein früherer Lauf ist abgebrochen) und findet die
Suche nichts, wartet der Agent und legt frühestens 10 Minuten nach dem letzten Versuch an. Scheitert die Suche,
legt er nie an. Den Stand dazu hält `tickets.auftrag`. Die Sperre in `tickets.sperre` läuft nach 15 Minuten von selbst ab,
ein Lauf höchstens 10 Minuten (Zeitgrenze des Workflows). **Die Zeitgrenze (Workflow → Settings → Timeout Workflow) nicht
entfernen oder über 15 Minuten setzen.** Ein Lauf, der die Sperre nicht mehr hält, legt nichts an und markiert nichts als
erledigt.

### Jira-Token

Ein API-Token **mit Scopes** (Atlassian-Konto → Sicherheit → API-Token), nur `read:jira-work` und `write:jira-work`. Er gehört
zu einem Konto und kann in dessen Projekten mehr, als der Workflow nutzt: am besten ein eigenes Konto, das nur die
Leseprojekte sieht und im Zielprojekt Vorgänge anlegen darf. Tokens mit Scopes gelten nur über
`https://api.atlassian.com/ex/jira/<cloudId>/rest/api/3/…`. Die Cloud-ID zeigt
`https://<instanz>.atlassian.net/_edge/tenant_info`. Tokens laufen ab: das Datum vormerken.

Im Zielprojekt muss unter Projekteinstellungen die Standardzuweisung auf **„Nicht zugewiesen“** stehen: der Workflow setzt
niemanden, sonst weist Jira selbst jemanden zu.

### Einrichten in n8n

Voraussetzung ist n8n **1.123.0** oder neuer. Die Vorlage ist darauf ausgelegt, wie n8n 1.123.0 und 2.39.4 bei einem
gescheiterten Postgres-Knoten die Eingabe weiterreichen; nachgestellt in den Tests, noch nicht auf einer laufenden Instanz
erprobt. Ältere Versionen sind nicht geprüft.

1. **Zugänge anlegen** (n8n → Credentials), genau mit diesen Namen:

   | Name | Typ | Inhalt |
   | --- | --- | --- |
   | `Jira (tickets-sync)` | Basic Auth | Benutzer: E-Mail des Jira-Kontos, Passwort: der API-Token |
   | `Cockpit tickets-sync` | Header Auth | Name `Authorization`, Wert `Bearer <cpk_…>` aus `api-token-erzeugen` (oben) |
   | `Cockpit DB tickets-sync` | Postgres | die Rolle `tickets_agent` (oben), Datenbank des Cockpits |

2. **Importieren:** n8n → Workflows → Import from File → `vorlagen/tickets-sync.n8n.json`. Er ist inaktiv. **Danach JEDEN
   HTTP- und Postgres-Knoten öffnen und den Zugang prüfen.** n8n ordnet die Zugänge beim Import nicht zuverlässig über den
   Namen zu, und oft fehlt dann nicht einmal das Warnzeichen.

   | Knoten | Zugang |
   | --- | --- |
   | „Jira lesen“, „Label suchen“, „Jira anlegen“ | `Jira (tickets-sync)` |
   | „Aufträge holen“, „Annehmen“, „Angelegtes melden“, „Gefundenes melden“, „Ablehnung melden“, „Störung melden“ | `Cockpit tickets-sync` |
   | alle Postgres-Knoten: „Sperre nehmen“, „Bestand lesen“, „Tickets schreiben“, „Reihenfolge lesen“, „Merker lesen“, „Merker schreiben“, „Schlüssel merken“, „Ticket eintragen“, „Ablehnung prüfen“, „Ablehnung vermerken“, „Sperre freigeben“, „Störung prüfen“, „Störung vermerken“ | `Cockpit DB tickets-sync` |

   Die Knoten nicht verschieben: ihre Lage bestimmt, welcher Zweig zuerst läuft.
3. **Knoten „Einstellungen“** ausfüllen. Ab Werk steht überall ein Platzhalter `<…>`; solange einer übrig ist, bricht der
   Lauf ab.

   | Feld | Inhalt |
   | --- | --- |
   | `cloudId` | Cloud-ID der Jira-Instanz |
   | `jiraSeite` | `https://<instanz>.atlassian.net`, für die Links |
   | `leseProjekte` | Projektschlüssel, durch Komma getrennt; das Zielprojekt liest er immer mit |
   | `zielProjekt` | Schlüssel des Projekts, in dem neue Tickets entstehen |
   | `vorgangstyp` | Name des Vorgangstyps, meist `Task` (in manchen Projekten `Aufgabe`) |
   | `cockpitUrl` | Adresse des Cockpits ohne `/` am Ende, oder `http://cockpit:3000` im selben Docker-Netz |
   | `instanz` | Kurzname dieser Cockpit-Instanz, etwa das Kürzel; Teil des Labels. Teilen sich mehrere Instanzen ein Jira-Projekt, muss er je Instanz verschieden sein. Später nicht ändern. |

4. **Erster Lauf von Hand**, noch nicht aktivieren: „Execute workflow“. Prüfen: die offenen Tickets stehen in der Liste im
   Cockpit, Zahl und Projekte passen zu Jira, ein zweiter Lauf ändert nichts. Dann an einer Testzeile „Ticket erzeugen“:
   genau ein Ticket mit dem Label, niemand zugewiesen, der Link steht an der Zeile.
5. **Aktivieren.**

### Störungen

| Meldung | Ursache und Abhilfe |
| --- | --- |
| `Lesen aus Jira (HTTP 401)` oder `(nicht angemeldet)` | Token abgelaufen, falsche E-Mail oder Zugang im Knoten nicht ausgewählt |
| `Lesen aus Jira (HTTP 400)` | ein Projektschlüssel in den Einstellungen stimmt nicht oder das Konto sieht das Projekt nicht |
| `Lesen aus Jira (HTTP 404)` | Cloud-ID falsch |
| `Lesen aus Jira (HTTP 429)` | Jira begrenzt die Anfragen; der nächste Lauf versucht es wieder |
| `Lesen aus Jira (Warnung von Jira)` oder `(Antwort gekürzt)` | die Antwort in der n8n-Ausführung ansehen, meist ein Projekt in den Einstellungen; nichts wird als erledigt markiert |
| `Lesen aus Jira (keine Treffer bei offenem Bestand)` | Jira liefert gar nichts, obwohl offene Tickets da sind: Recht des Kontos und `leseProjekte` prüfen. Sind wirklich alle erledigt, siehe unten |
| `Lesen aus Jira (nicht alle Seiten gelesen)` | mehr als 5.000 offene Tickets: Leseprojekte einschränken |
| `Aufträge holen`, `Auftrag annehmen`, `Rückmeldung an das Cockpit` | Cockpit-Token oder -Adresse prüfen; bei `HTTP 422` an der Rückmeldung passt `jiraSeite` nicht zu den Domains des Auftrags |
| `Datenbank bei einem Auftrag` | die Ausführung in n8n zeigt den Fehler im Postgres-Knoten; meist Rechte der Rolle oder fehlende Fachmigration 0002 |
| `Anlegen in Jira (…)` | Jira hat nicht sicher geantwortet; der Agent sucht zuerst nach dem Ticket und legt frühestens 10 Minuten später erneut an |

Fehler der Datenbank beim Abgleich selbst beenden die Ausführung in n8n ohne Ereignis; der nächste Lauf nach Ablauf der Sperre macht weiter.
Eine n8n-Fehlerbenachrichtigung für den Workflow lohnt sich. Liefert Jira dem Konto plötzlich die Tickets eines von mehreren
Projekten nicht mehr, ohne einen Fehler zu melden (Berechtigung entzogen), gelten sie als erledigt; mit der Berechtigung
kommen sie wieder.

**Wirklich keine offenen Tickets mehr** (in keinem Leseprojekt): der Abgleich markiert dann nichts und meldet die Störung.
Einmal von Hand in der Datenbank des Cockpits erledigen:

```sql
UPDATE tickets.ticket SET status_kategorie = 'erledigt', aktualisiert_am = now() WHERE quelle = 'jira' AND status_kategorie <> 'erledigt';
```

### Jira lehnt einen Auftrag ab

Das Ereignis „Ticket zu einem Auftrag nicht angelegt“ nennt Auftragsnummer und Statuscode; die Antwort von Jira steht in
n8n unter der Ausführung im Knoten „Jira anlegen“. Häufig: Vorgangstyp oder Zielprojekt falsch (400), Pflichtfeld im
Zielprojekt (400), fehlendes Recht zum Anlegen (403). Ursache beheben, sonst nichts: der Auftrag bleibt „In Arbeit“, und der
Agent versucht es weiter (etwa alle 10 bis 15 Minuten). Soll das Ticket stattdessen von Hand entstehen, bekommt es das Label
`cockpit-<instanz>-auftrag-<nummer>`: dann meldet der nächste Lauf genau dieses. Ohne das Label legt der Agent nach der
Behebung ein zweites an.

## Demo

**Nur für eine Demo-Instanz:** Die Zeilen lassen sich nie löschen, nur markieren, und ein zweiter Lauf scheitert am
Primärschlüssel.

```bash
docker compose exec -T <pg> psql -U postgres -v ON_ERROR_STOP=1 -d <db> < demo/tickets.sql
```

Zehn erfundene Tickets, davon eines erledigt. „Meine offenen Tickets“ zeigt sie nur einem Konto mit
`erika.beispiel@demo.invalid` oder `max.muster@demo.invalid`. Der Abgleich fasst die Demo-Zeilen nicht an (Quelle `demo`).

Nach Änderungen an `vorlagen/tickets.js`, `vorlagen/knoten/`, `vorlagen/sql/` oder `scripts/vorlage-bauen.mjs`:
`npm run vorlage`.

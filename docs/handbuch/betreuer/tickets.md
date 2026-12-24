# Modul „Tickets“ einrichten (Betreuer)

Voraussetzung: Cockpit **2.8.0** oder neuer (`kern: ">=2.8.0"` im Manifest) mit eingerichtetem
[Installer](https://github.com/Stefan39/cockpit/blob/main/docs/handbuch/betreuer/ersteinrichtung.md#installer-einrichten-freiwillig).
Der Installer legt Schema, Tabellen, Views und Datenbankrollen an; die Daten schreibt der Agent. Das Cockpit selbst
schreibt nie in `tickets.*`.

Der Agent `tickets-sync` ist ein n8n-Workflow (`vorlagen/tickets-sync.n8n.json`, unten „Abgleich“). Ohne ihn bleibt die
Liste leer und Aufträge bleiben offen.

Von Hand eingerichtet (Version 0.1.0)? Dann weiter bei [„Von 0.1.0 umsteigen“](#von-010-umsteigen). Das Einrichten ohne
Installer beschreibt nur noch
[der Stand 0.1.0](https://github.com/Stefan39/cockpit-modul-tickets/blob/31e48f1/docs/handbuch/betreuer/tickets.md).

## Aufbau

| Teil | Datei | Wer schreibt |
| --- | --- | --- |
| Fachschema `tickets` (Tabelle `ticket`, Buchführung `_migration`) | `sql/tickets/0001_ticket.sql` | der Agent `tickets-sync` |
| Buchführung des Agenten (`sperre`, `auftrag`) | `sql/tickets/0002_abgleich.sql` | der Agent `tickets-sync` |
| Rechte der Rolle `tickets_agent` | `sql/rechte.sql` | – |
| n8n-Vorlage | `vorlagen/tickets-sync.n8n.json` (erzeugt aus `vorlagen/tickets.js`, `knoten/`, `sql/`) | – |
| Modul-View | `sql/views/v_modul_tickets_ticket.sql` | niemand |
| Widget-Views | `sql/views/v_modul_tickets_widget_meine.sql`, `…_status.sql` | niemand |
| Manifest | `cockpit-modul.yaml` | – |
| Demo-Daten | `demo/tickets.sql` | nur für eine Demo-Instanz |

## Was die Views rechnen

- **Offen** ist jede Zeile ohne `geloescht_am` mit `status_kategorie` `offen` oder `in_arbeit`. Erledigte erscheinen nirgends.
- **Überfällig** (rot) ist, was vor dem heutigen Tag in Europe/Berlin fällig war (`tickets.heute()`), unabhängig von der
  Zeitzone der Datenbank. Sonst ist „in Arbeit“ gelb, alles andere grün.
- **Meine:** `zustaendig_email` gleich der E-Mail des Cockpit-Kontos (Groß- und Kleinschreibung egal). Jira gibt Adressen
  nicht immer heraus; ist die Spalte leer, steht das Ticket in der Liste, aber bei niemandem unter „Meine“.

## Links

Erlaubt sind nur `https`-Adressen unter `atlassian.net`; alles andere steht nur als Text da. Liegt Ihr Ticketsystem
woanders, lässt sich das nicht mehr vor dem Installieren aus diesem Repo ändern. Sie brauchen ein eigenes Repo:

1. Dieses Repo auf github.com forken (öffentlich).
2. In `cockpit-modul.yaml` bei der Spalte `link` die `domains` ändern und `quelle` auf den Fork setzen
   (`git+https://github.com/<besitzer>/<repo>.git`).
3. Den Stand mit `v<version>` taggen (gleich der `version` im Manifest) und den Fork installieren.

Ein Fork ist eine **fremde Quelle**: Installieren darf ihn nur ein Betriebs-Admin (auf der Betreiber-Instanz auch der
Betreuer), mit dem Häkchen „Ich vertraue dieser Quelle“. Neue Versionen aus diesem Repo übernehmen Sie selbst in den Fork.

## Einrichten

### 1. Installieren

Eine Sicherung der Datenbank anlegen, dann im Cockpit unter **Verwaltung → Module → Modul hinzufügen**:

| Feld | Wert |
| --- | --- |
| Adresse | `https://github.com/Stefan39/cockpit-modul-tickets` |
| Version | `0.2.0` |

**Paket prüfen**, dann **Installation beantragen**. Wer freigibt, steht im
[Admin-Handbuch des Cockpits](https://github.com/Stefan39/cockpit/blob/main/docs/handbuch/admin/module.md). Spätere
Versionen installieren Sie genauso; das Passwort des Agenten bleibt dabei.

### 2. Zugänge für den Agenten

Das Passwort der Datenbankrolle `tickets_agent` (sie schreibt nur in `tickets`, kein `DELETE`, nichts in `cockpit`):

```bash
docker compose exec cockpit-installer node dist/cli/index.js agent-zugang tickets
```

Es erscheint einmal; jeder weitere Aufruf ersetzt es.

Mit dem Cockpit spricht der Agent nur über die Agenten-API: ein Token mit `vorgang_lesen` (Aufträge lesen) und
`modul_schreiben` (Aufträge annehmen und erledigen, Ereignisse auslösen):

```bash
docker compose exec cockpit node dist/cli/index.js api-token-erzeugen --name tickets-sync --scope vorgang_lesen --scope modul_schreiben
```

Passwort und Token legt der Einrichter beim Agenten ab, nie im Repo.

## Von 0.1.0 umsteigen

Für eine Instanz, auf der das Modul von Hand eingerichtet wurde. Tickets und Buchführung bleiben, der Agent behält Rolle
und Passwort, in n8n ändert sich nichts. `<pg>` steht für den Postgres-Dienst, `<db>` für die Datenbank des Cockpits.

Bis einschließlich Schritt 4 arbeitet das alte Modul weiter, dort dürfen Sie auch aufhören. **Nach der Installation führt nur
noch die Sicherung zurück:** `modul-einspielen` lehnt das alte Manifest dann ab.

1. Cockpit auf 2.8.0 oder neuer bringen und den
   [Installer einrichten](https://github.com/Stefan39/cockpit/blob/main/docs/handbuch/betreuer/ersteinrichtung.md#installer-einrichten-freiwillig).
2. Den Workflow in n8n deaktivieren **und warten, bis keine Ausführung mehr läuft** (höchstens 10 Minuten; das Deaktivieren
   beendet eine laufende nicht). Die Übergabe in Schritt 4 wartet auf jede offene Transaktion an den Tabellen.
3. **Sicherung** der Datenbank anlegen, samt Rollen:
   [Sicherung und Wiederherstellung](https://github.com/Stefan39/cockpit/blob/main/docs/handbuch/betreuer/sicherung.md).
4. Das vorhandene Schema an den Installer übergeben. Das SQL erzeugt der Container `cockpit-installer`, denn nur er kennt die
   Rollennamen Ihrer Instanz:

   ```bash
   docker compose run --rm --no-deps -T cockpit-installer node dist/cli/index.js installer-sql --schema tickets > installer.sql
   docker compose cp installer.sql <pg>:/tmp/installer.sql
   docker compose exec <pg> psql -U postgres -d <db>
   ```

   In `psql`, mit den Passwörtern aus der `.env` der Instanz (die Datei setzt sie neu); bei eigenen Rollennamen nennt sie der
   Kopf der Datei:

   ```
   \set ON_ERROR_STOP on
   \prompt 'Passwort für cockpit_installer: ' installer_passwort
   \prompt 'Passwort für cockpit_leser: ' leser_passwort
   \i /tmp/installer.sql
   \q
   ```

   Danach die Datei an beiden Orten entfernen:

   ```bash
   docker compose exec <pg> rm /tmp/installer.sql
   rm installer.sql
   ```

   In Coolify gelten die Befehle aus
   [Ersteinrichtung, Schritte 2 und 3](https://github.com/Stefan39/cockpit/blob/main/docs/handbuch/betreuer/ersteinrichtung.md#2-das-sql-f%C3%BCr-die-rollen-erzeugen), mit
   `--schema tickets` am Ende. Ohne diese Übergabe lehnt der Installer die Installation ab.
5. Version 0.2.0 installieren wie oben unter „Installieren“.
6. Liste und Widgets prüfen, den Workflow wieder aktivieren. `agent-zugang` ist nicht nötig (es ersetzte das Passwort).
7. **Alte Views entfernen.** Die drei Views im Schema `cockpit` bleiben nach dem Umstieg stehen und stören nicht. Sie hängen
   aber an den Tabellen: eine spätere Version, die den Typ einer Spalte ändert, scheitert, solange es sie gibt. Wenn das
   Modul läuft, als Superuser:

   ```bash
   docker compose exec -T <pg> psql -U postgres -v ON_ERROR_STOP=1 -d <db> -c \
     "DROP VIEW cockpit.v_modul_tickets_ticket, cockpit.v_modul_tickets_widget_meine, cockpit.v_modul_tickets_widget_status;"
   ```

8. Freiwillig: Die Rolle `cockpit` hat danach noch die Leserechte aus 0.1.0 am Schema `tickets`, die niemand mehr braucht.
   Entziehen, erst nach Schritt 7:

   ```bash
   docker compose exec -T <pg> psql -U postgres -v ON_ERROR_STOP=1 -d <db> <<'SQL'
   REVOKE ALL ON tickets.ticket, tickets._migration FROM cockpit;
   REVOKE ALL ON FUNCTION tickets.heute(timestamptz) FROM cockpit;
   REVOKE ALL ON SCHEMA tickets FROM cockpit;
   SQL
   ```

**Mit geänderten `domains` (Fork):** Haben Sie `domains` in Ihrem Manifest geändert, installieren Sie nicht aus diesem
Repo (die Änderung ginge verloren), sondern aus einem eigenen Fork (oben unter „Links“). Der Installer ersetzt nur ein Modul mit derselben `quelle`. Setzen Sie deshalb vor
Schritt 5 in Ihrem eingespielten Manifest (Stand 0.1.0) `quelle` auf den Fork und spielen Sie es noch einmal ein:

```bash
docker compose exec -T cockpit node dist/cli/index.js modul-einspielen < cockpit-modul.yaml
```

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
ein Lauf höchstens 10 Minuten (Zeitgrenze des Workflows). **Die Zeitgrenze (Workflow → Settings → Timeout Workflow) bei
10 Minuten lassen.** Ein Lauf, der die Sperre nicht mehr hält, legt nichts an und markiert nichts als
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
   | `Cockpit DB tickets-sync` | Postgres | die Rolle `tickets_agent` mit dem Passwort aus `agent-zugang` (oben), Datenbank des Cockpits |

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
| `Datenbank bei einem Auftrag` | die Ausführung in n8n zeigt den Fehler im Postgres-Knoten; meist Rechte der Rolle: die Version noch einmal installieren stellt sie wieder her |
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

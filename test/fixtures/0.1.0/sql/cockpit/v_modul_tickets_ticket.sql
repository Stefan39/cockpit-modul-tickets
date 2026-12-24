-- Modul „Tickets“ (COPI-260): die Modul-View über `tickets.ticket` (Fachmigration 0001), zur `ansicht` in
-- `cockpit-modul.yaml` (Liste+Detail mit Filtern).
--
-- Nur offene Tickets: nicht erledigt und nicht als gelöscht markiert. `status`: überfällig (Fälligkeit vor dem heutigen
-- Tag in Europe/Berlin) `rot`, sonst in Arbeit `gelb`, sonst `gruen`; die Wörter stehen in `statuswoerter` im Manifest.
-- Der Status aus dem Ticketsystem ist die Textspalte `ticket_status`. Die E-Mail der Zuständigen gehört nicht hierher.
--
-- Die Liste sortiert der Kern (Farbe, darin die jüngste Änderung zuerst) und zeigt höchstens 200 Zeilen.
--
-- Eigentümer ist die Rolle `cockpit`; sie braucht `SELECT` auf `tickets.ticket` (Fachmigration 0001).
CREATE OR REPLACE VIEW cockpit.v_modul_tickets_ticket AS
SELECT t.id,
       t.titel,
       CASE WHEN t.faellig_am < tickets.heute() THEN 'rot'
            WHEN t.status_kategorie = 'in_arbeit' THEN 'gelb'
            ELSE 'gruen' END AS status,
       t.aktualisiert_am,
       t.schluessel AS marke,
       t.schluessel,
       t.projekt,
       t.status AS ticket_status,
       t.zustaendig_name AS zustaendig,
       t.typ,
       t.prioritaet,
       to_char(t.faellig_am, 'DD.MM.YYYY') AS faellig,
       t.url AS link
  FROM tickets.ticket t
 WHERE t.geloescht_am IS NULL
   AND t.status_kategorie <> 'erledigt';

ALTER VIEW cockpit.v_modul_tickets_ticket OWNER TO cockpit;

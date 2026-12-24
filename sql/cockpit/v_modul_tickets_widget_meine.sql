-- Modul „Tickets“ (COPI-260): das Widget „Meine offenen Tickets“. Der Kern liest
-- `SELECT titel, wert, einheit, hinweis, stand, ticket_id … WHERE konto_email = <E-Mail des Kontos> LIMIT 6`
-- (`quelle.konto`, `quelle.verweis` im Manifest); ohne E-Mail (NULL) erscheint ein Ticket bei niemandem.
--
-- Sortiert nach Fälligkeit (überfällige damit zuerst, ohne Fälligkeit zuletzt), darin die jüngste Änderung zuerst. Welche
-- Tickets offen sind und was „überfällig“ heißt, wie in `v_modul_tickets_ticket`. Direkt auf der Tabelle (Vertrag: für
-- Kundenrollen keine Zwischen-View).
CREATE OR REPLACE VIEW cockpit.v_modul_tickets_widget_meine AS
SELECT t.titel,
       t.schluessel AS wert,
       NULL::text AS einheit,
       CASE WHEN t.faellig_am < tickets.heute() THEN 'Überfällig seit ' || to_char(t.faellig_am, 'DD.MM.YYYY')
            ELSE concat_ws(' · ',
                           CASE WHEN t.status_kategorie = 'in_arbeit' THEN 'In Arbeit' ELSE 'Offen' END,
                           'fällig ' || to_char(t.faellig_am, 'DD.MM.YYYY'))
            END AS hinweis,
       NULL::text AS stand,
       t.zustaendig_email AS konto_email,
       t.id AS ticket_id
  FROM tickets.ticket t
 WHERE t.geloescht_am IS NULL
   AND t.status_kategorie <> 'erledigt'
 ORDER BY t.faellig_am ASC NULLS LAST, t.aktualisiert_am DESC, t.id;

ALTER VIEW cockpit.v_modul_tickets_widget_meine OWNER TO cockpit;

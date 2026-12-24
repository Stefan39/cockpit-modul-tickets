-- Modul „Tickets“ (COPI-260): das Widget „Tickets nach Status“: alle offenen Tickets je Status des Ticketsystems. Der Kern
-- zeigt höchstens sechs Zeilen: die fünf häufigsten Status, alle weiteren zusammen als „Weitere“. Bei Gleichstand
-- entscheidet der Name. Die Summe der Zeilen ist damit die Zahl aller offenen Tickets. Direkt auf der Tabelle.
CREATE OR REPLACE VIEW cockpit.v_modul_tickets_widget_status AS
SELECT CASE WHEN g.platz <= 5 THEN g.name ELSE 'Weitere' END AS titel,
       sum(g.anzahl)::int AS wert,
       CASE WHEN sum(g.anzahl) = 1 THEN 'Ticket' ELSE 'Tickets' END AS einheit,
       NULL::text AS hinweis,
       NULL::text AS stand
  FROM (
       SELECT t.status AS name,
              count(*) AS anzahl,
              row_number() OVER (ORDER BY count(*) DESC, t.status) AS platz
         FROM tickets.ticket t
        WHERE t.geloescht_am IS NULL
          AND t.status_kategorie <> 'erledigt'
        GROUP BY t.status
  ) g
 GROUP BY least(g.platz, 6), 1
 ORDER BY least(g.platz, 6);

ALTER VIEW cockpit.v_modul_tickets_widget_status OWNER TO cockpit;

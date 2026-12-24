-- n8n-Knoten „Reihenfolge lesen“: wann welcher Auftrag zuletzt bearbeitet wurde (`auftraegeAuswaehlen`). Immer eine Zeile.
SELECT coalesce(jsonb_object_agg(auftrag_id, to_char(bearbeitet_am AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')),
                '{}'::jsonb) AS bearbeitet
  FROM tickets.auftrag;

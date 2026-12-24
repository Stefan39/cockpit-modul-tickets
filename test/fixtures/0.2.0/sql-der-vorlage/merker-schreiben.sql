-- n8n-Knoten „Merker schreiben“: `{auftrag_id, schritt, schluessel}` als Base64-JSON, VOR dem Aufruf von Jira; $2 die Kennung
-- des Laufs. Schreibt nur, solange dieser Lauf die Sperre hält, und liefert nur dann eine Zeile: ohne sie legt der Workflow
-- nichts an und meldet nichts. Beim Anlegen beginnt die Wartezeit neu; bricht der Lauf danach ab, legt erst ein späterer
-- wieder an.
WITH eingabe AS (
    SELECT convert_from(decode($1, 'base64'), 'UTF8')::jsonb AS j
)
INSERT INTO tickets.auftrag AS m (auftrag_id, schluessel)
SELECT j ->> 'auftrag_id', j ->> 'schluessel' FROM eingabe
 WHERE EXISTS (SELECT 1 FROM tickets.sperre WHERE name = 'tickets-sync' AND inhaber = $2 AND bis > now())
ON CONFLICT (auftrag_id) DO UPDATE
   SET wartet_seit = CASE WHEN (SELECT j ->> 'schritt' FROM eingabe) = 'anlegen' THEN now() ELSE m.wartet_seit END,
       schluessel = coalesce(EXCLUDED.schluessel, m.schluessel),
       bearbeitet_am = now()
RETURNING auftrag_id, schluessel, (SELECT j ->> 'schritt' FROM eingabe) AS schritt;

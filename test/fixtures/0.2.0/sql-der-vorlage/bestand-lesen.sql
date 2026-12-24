-- n8n-Knoten „Bestand lesen“: was `abgleichPlanen` über die vorhandenen Zeilen wissen muss.
SELECT id,
       quelle,
       status_kategorie,
       to_char(geloescht_am AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS geloescht_am,
       to_char(erstellt_am AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS erstellt_am
  FROM tickets.ticket
 WHERE quelle = 'jira';

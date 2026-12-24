-- n8n-Knoten „Ticket eintragen“: das gemeldete Ticket sofort zeigen (`{titel, typ, jiraSeite}` als Base64-JSON, $2 der
-- Schlüssel). Kennt der Abgleich die Zeile schon, bleibt sie. Der nächste Lauf ersetzt die vorläufigen Werte.
WITH eingabe AS (
    SELECT convert_from(decode($1, 'base64'), 'UTF8')::jsonb AS j
), neu AS (
    INSERT INTO tickets.ticket (id, quelle, schluessel, titel, typ, status, status_kategorie, url)
    SELECT lower('jira-' || $2), 'jira', $2, j ->> 'titel', nullif(j ->> 'typ', ''), 'Offen', 'offen',
           (j ->> 'jiraSeite') || '/browse/' || $2
      FROM eingabe
    ON CONFLICT (id) DO NOTHING
    RETURNING 1
)
SELECT count(*)::int AS geschrieben FROM neu;

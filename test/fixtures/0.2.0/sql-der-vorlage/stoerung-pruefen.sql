-- n8n-Knoten „Störung prüfen“: höchstens eine Meldung am Tag.
SELECT EXISTS (
    SELECT 1 FROM tickets.sperre WHERE name = 'tickets-sync' AND gemeldet_am IS DISTINCT FROM tickets.heute()
) AS neu;

-- n8n-Knoten „Ablehnung prüfen“: je Auftrag höchstens eine Meldung am Tag (das Cockpit entdoppelt Modul-Ereignisse nicht).
SELECT EXISTS (
    SELECT 1 FROM tickets.auftrag WHERE auftrag_id = $1 AND gemeldet_am IS DISTINCT FROM tickets.heute()
) AS neu;

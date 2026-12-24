-- n8n-Knoten „Störung prüfen“: höchstens eine Meldung am Tag je Zeile ($1, aus „Störung“). Fehlt die Zeile (ein Lauf, der vor
-- der Sperre endet), legt sie sie als abgelaufene Sperre an; eine gehaltene Sperre fasst sie nie an. $2 nennt eine Zeile,
-- deren Meldung sich erledigt hat (`-`: keine).
WITH behoben AS (
    UPDATE tickets.sperre SET gemeldet_am = NULL WHERE name = $2 AND gemeldet_am IS NOT NULL
), angelegt AS (
    INSERT INTO tickets.sperre (name, inhaber, bis) VALUES ($1, '', now()) ON CONFLICT (name) DO NOTHING
)
SELECT NOT EXISTS (
    SELECT 1 FROM tickets.sperre WHERE name = $1 AND gemeldet_am IS NOT DISTINCT FROM tickets.heute()
) AS neu;

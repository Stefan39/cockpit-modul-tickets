-- n8n-Knoten „Sperre nehmen“: nimmt die Frist für diesen Lauf, wenn keiner läuft (oder ein abgestürzter abgelaufen ist).
-- Länger als `executionTimeout` des Workflows, damit kein laufender Lauf sie verliert. Liefert immer eine Zeile.
WITH genommen AS (
    INSERT INTO tickets.sperre AS s (name, inhaber, bis)
    VALUES ('tickets-sync', $1, now() + interval '15 minutes')
    ON CONFLICT (name) DO UPDATE SET inhaber = EXCLUDED.inhaber, bis = EXCLUDED.bis WHERE s.bis <= now()
    RETURNING 1
)
SELECT EXISTS (SELECT 1 FROM genommen) AS frei;

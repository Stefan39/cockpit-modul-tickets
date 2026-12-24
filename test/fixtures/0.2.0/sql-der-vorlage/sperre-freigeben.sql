-- n8n-Knoten „Sperre freigeben“: nur die eigene.
UPDATE tickets.sperre SET bis = now() WHERE name = 'tickets-sync' AND inhaber = $1 RETURNING name;

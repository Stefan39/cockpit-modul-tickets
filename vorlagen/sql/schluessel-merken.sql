-- n8n-Knoten „Schlüssel merken“: gleich nach dem Anlegen, vor der Rückmeldung an das Cockpit.
UPDATE tickets.auftrag SET schluessel = $2 WHERE auftrag_id = $1 RETURNING schluessel;

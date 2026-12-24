-- n8n-Knoten „Störung vermerken“: erst, wenn das Cockpit die Meldung angenommen hat.
UPDATE tickets.sperre SET gemeldet_am = tickets.heute() WHERE name = 'tickets-sync' RETURNING name;

-- n8n-Knoten „Ablehnung vermerken“: erst, wenn das Cockpit die Meldung angenommen hat.
UPDATE tickets.auftrag SET gemeldet_am = tickets.heute() WHERE auftrag_id = $1 RETURNING auftrag_id;

-- n8n-Knoten „Merker lesen“: was der Agent zu diesem Auftrag schon weiß. Immer genau eine Zeile.
-- `gelesen` zeigt, dass wirklich die Datenbank geantwortet hat.
SELECT true AS gelesen,
       m.schluessel,
       to_char(m.wartet_seit AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS wartet_seit
  FROM (SELECT 1) AS eine
  LEFT JOIN tickets.auftrag m ON m.auftrag_id = $1;

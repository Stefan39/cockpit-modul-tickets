-- Rechte der Agentenrolle `tickets_agent` (n8n-Vorlage `tickets-sync`). Der Installer führt die Datei bei jeder
-- Installation aus, sie ist wiederholbar. Die Rolle legt er an (Manifest: `datenbank: true`); ihr Passwort setzt
-- `agent-zugang tickets`.
--
-- Kein DELETE (die Tabellen lehnen es ohnehin ab), kein CREATE, nichts außerhalb des Schemas.
GRANT USAGE ON SCHEMA tickets TO tickets_agent;
GRANT SELECT, INSERT, UPDATE ON tickets.ticket, tickets.sperre, tickets.auftrag TO tickets_agent;
GRANT SELECT ON tickets._migration TO tickets_agent;

-- Die Agentenrolle, wie sie das Handbuch von 0.1.0 (Commit 31e48f1) von Hand anlegen ließ.
CREATE ROLE tickets_agent LOGIN PASSWORD :'agent_passwort';
GRANT USAGE ON SCHEMA tickets TO tickets_agent;
GRANT SELECT, INSERT, UPDATE ON tickets.ticket, tickets.sperre, tickets.auftrag TO tickets_agent;
GRANT SELECT ON tickets._migration TO tickets_agent;

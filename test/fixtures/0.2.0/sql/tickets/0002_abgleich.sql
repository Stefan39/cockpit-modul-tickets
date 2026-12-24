-- Modul „Tickets“, Fachmigration 0002 (COPI-260): die Buchführung des Agenten `tickets-sync`. Nur er liest und schreibt
-- hier; das Cockpit braucht keine Rechte.
--
-- `sperre`: eine Zeile je Workflow, damit er nie parallel zu sich selbst läuft. Die Sperre ist eine Frist (`bis`): nach
-- einem Absturz läuft sie von selbst ab. `gemeldet_am` hält fest, an welchem Tag eine Störung zuletzt gemeldet wurde.
--
-- `auftrag`: was der Agent über einen Auftrag aus dem Cockpit wissen muss, das die Agenten-API nicht sagt:
--   * `wartet_seit`: seit wann auf den Suchindex von Jira gewartet wird, beim Anlegen der Zeitpunkt des letzten Versuchs
--     (geschrieben VOR dem Aufruf). Erst wenn er eine Weile zurückliegt, wird (erneut) angelegt.
--   * `schluessel`: das gefundene oder angelegte Ticket; die Rückmeldung braucht dann keine Suche mehr.
--   * `gemeldet_am`: an welchem Tag die Ablehnung durch Jira zuletzt gemeldet wurde.
--   * `bearbeitet_am`: wann ein Lauf den Auftrag zuletzt bearbeitet hat; danach wählt er bei vielen Aufträgen aus.
BEGIN;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM tickets._migration WHERE version = 2) THEN
        RAISE EXCEPTION 'fach_migration: tickets 0002 ist schon eingespielt';
    END IF;
END;
$$;

CREATE TABLE tickets.sperre (
    name        text        PRIMARY KEY,
    inhaber     text        NOT NULL,
    bis         timestamptz NOT NULL,
    gemeldet_am date
);

CREATE TABLE tickets.auftrag (
    -- Die Nummer des Auftrags im Cockpit.
    auftrag_id  text        PRIMARY KEY,
    wartet_seit timestamptz NOT NULL DEFAULT now(),
    schluessel  text,
    gemeldet_am date,
    bearbeitet_am timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT auftrag_id_form CHECK (auftrag_id ~ '^[1-9][0-9]{0,15}$')
);

CREATE TRIGGER sperre_nie_loeschen BEFORE DELETE ON tickets.sperre
    FOR EACH ROW EXECUTE FUNCTION tickets.nie_loeschen();
CREATE TRIGGER auftrag_nie_loeschen BEFORE DELETE ON tickets.auftrag
    FOR EACH ROW EXECUTE FUNCTION tickets.nie_loeschen();

INSERT INTO tickets._migration (version, herkunft)
VALUES (2, coalesce(nullif(current_setting('fach.herkunft', true), ''), 'unbekannt'));

COMMIT;

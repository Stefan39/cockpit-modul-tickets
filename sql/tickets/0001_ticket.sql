-- Modul „Tickets“, Fachmigration 0001 (COPI-260): die Tickets, wie sie der Agent `tickets-sync` aus dem Ticketsystem
-- abgleicht. Eine Zeile ist der Stand beim letzten Abgleich; Beschreibung und Kommentare werden nicht gespeichert. Die
-- Views in `sql/cockpit/` lesen daraus.
--
-- **Wer schreibt:** nur der Agent (eigene Rolle mit Schreibrecht auf `tickets`, siehe Handbuch Betreuer). Das Cockpit
-- schreibt keine Fachtabellen, seine Rolle bekommt nur Leserechte.
--
-- **Nie löschen:** Erledigte Tickets bekommen `status_kategorie = 'erledigt'`; `geloescht_am`/`geloescht_von` markieren
-- Zeilen, die gar nicht mehr erscheinen sollen.
--
-- Voraussetzung: die Rolle `cockpit` (die des Cockpits, `docs/installation.md` im Kern). Fehlt sie, scheitert die Datei am
-- GRANT und rollt ganz zurück.
BEGIN;

CREATE SCHEMA IF NOT EXISTS tickets;

CREATE OR REPLACE FUNCTION tickets.nie_loeschen()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'nie_loeschen: In % wird nie geloescht', TG_TABLE_NAME;
END;
$$;

-- Der Tag, nach dem sich „überfällig“ richtet, unabhängig von der Zeitzone der Sitzung. Der Parameter ist für Tests.
CREATE OR REPLACE FUNCTION tickets.heute(jetzt timestamptz DEFAULT now())
RETURNS date
LANGUAGE sql
STABLE
AS $$ SELECT (jetzt AT TIME ZONE 'Europe/Berlin')::date $$;

CREATE TABLE IF NOT EXISTS tickets._migration (
    version        int         PRIMARY KEY,
    herkunft       text        NOT NULL,
    angewendet_am  timestamptz NOT NULL DEFAULT now(),
    angewendet_von text        NOT NULL DEFAULT current_user
);

DROP TRIGGER IF EXISTS migration_nie_loeschen ON tickets._migration;
CREATE TRIGGER migration_nie_loeschen BEFORE DELETE ON tickets._migration
    FOR EACH ROW EXECUTE FUNCTION tickets.nie_loeschen();

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM tickets._migration WHERE version = 1) THEN
        RAISE EXCEPTION 'fach_migration: tickets 0001 ist schon eingespielt';
    END IF;
END;
$$;

CREATE TABLE tickets.ticket (
    -- `<quelle>-<schluessel>` in Kleinbuchstaben: die `id` der Zeile in der Modul-View und in der Adresse.
    id               text        PRIMARY KEY,
    -- Das Ticketsystem, etwa `jira`.
    quelle           text        NOT NULL,
    -- Der Schlüssel dort, etwa `DEMO-12`.
    schluessel       text        NOT NULL,
    titel            text        NOT NULL,
    projekt          text,
    typ              text,
    -- Der Name des Status im Ticketsystem, wie er dort steht.
    status           text        NOT NULL,
    status_kategorie text        NOT NULL DEFAULT 'offen',
    prioritaet       text,
    zustaendig_name  text,
    -- NULL, wenn das Ticketsystem die Adresse nicht herausgibt; dann steht das Ticket bei niemandem unter „Meine“.
    zustaendig_email text,
    faellig_am       date,
    url              text,
    erstellt_am      timestamptz NOT NULL DEFAULT now(),
    aktualisiert_am  timestamptz NOT NULL DEFAULT now(),
    abgeglichen_am   timestamptz NOT NULL DEFAULT now(),
    geloescht_am     timestamptz,
    geloescht_von    text,
    CONSTRAINT ticket_quelle_form CHECK (quelle ~ '^[a-z][a-z0-9]{0,19}$'),
    CONSTRAINT ticket_schluessel_form CHECK (schluessel ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$'),
    CONSTRAINT ticket_id_form CHECK (id = lower(quelle || '-' || schluessel)),
    CONSTRAINT ticket_titel_laenge CHECK (char_length(titel) BETWEEN 1 AND 500),
    CONSTRAINT ticket_kategorie_bekannt CHECK (status_kategorie IN ('offen', 'in_arbeit', 'erledigt')),
    CONSTRAINT ticket_loeschmarke_vollstaendig CHECK ((geloescht_am IS NULL) = (geloescht_von IS NULL))
);

CREATE INDEX ticket_offen ON tickets.ticket (faellig_am) WHERE geloescht_am IS NULL AND status_kategorie <> 'erledigt';

CREATE TRIGGER ticket_nie_loeschen BEFORE DELETE ON tickets.ticket
    FOR EACH ROW EXECUTE FUNCTION tickets.nie_loeschen();

-- Die Rolle des Cockpits liest, schreibt nie (die Views gehören ihr und lesen mit ihren Rechten).
GRANT USAGE ON SCHEMA tickets TO cockpit;
GRANT SELECT ON tickets.ticket, tickets._migration TO cockpit;
GRANT EXECUTE ON FUNCTION tickets.heute(timestamptz) TO cockpit;

INSERT INTO tickets._migration (version, herkunft)
VALUES (1, coalesce(nullif(current_setting('fach.herkunft', true), ''), 'unbekannt'));

COMMIT;

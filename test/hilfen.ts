/**
 * Gemeinsame Hilfen der Datenbank-Tests: Fachschema `tickets` frisch einspielen, Views anlegen, Tickets schreiben. Kein
 * Testfall.
 *
 * **Rolle `cockpit`:** Die Fachmigration gibt ihr Leserechte, die Views gehören ihr (wie auf einer Instanz).
 */
import { readFileSync } from 'node:fs';
import type pg from 'pg';
import { fachMigrationenEinspielen } from '@stefan39/cockpit/testen/fach-migrationen';

export const MANIFEST_DATEI = 'cockpit-modul.yaml';
export const FACH_ORDNER = 'sql/tickets';
export const VIEW_DATEIEN = [
  'sql/cockpit/v_modul_tickets_ticket.sql',
  'sql/cockpit/v_modul_tickets_widget_meine.sql',
  'sql/cockpit/v_modul_tickets_widget_status.sql',
] as const;
export const DEMO_DATEI = 'demo/tickets.sql';

const PAKET = JSON.parse(readFileSync('package.json', 'utf8')) as { devDependencies: Record<string, string> };
export const KERN_VERSION = (JSON.parse(readFileSync('node_modules/@stefan39/cockpit/package.json', 'utf8')) as { version: string }).version;
/**
 * Solange `package.json` den Kern auf einen Commit statt auf einen Release-Tag festlegt, nennt sich dieser Stand noch
 * 2.5.0, obwohl er 2.6 enthält. Mit dem Tag (`#v2.6.0`) entfällt jede Sonderbehandlung von selbst.
 */
export const KERN_VORLAEUFIG = !/#v\d/.test(PAKET.devDependencies['@stefan39/cockpit'] ?? '');

/** Legt die Rolle an, falls sie fehlt (Cluster-weit, gleichzeitige Worker eingeschlossen). */
export async function rolleAnlegen(pool: pg.Pool, name: 'cockpit' | 'tickets_agent'): Promise<void> {
  await pool.query(`DO $$
    BEGIN
      CREATE ROLE ${name} NOLOGIN;
    EXCEPTION WHEN duplicate_object OR unique_violation THEN
      NULL;
    END;
  $$`);
}

/** Entfernt Views und Schema `tickets` (nur in der Testdatenbank), spielt die Fachmigrationen und die Views neu ein. */
export async function ticketsNeuEinspielen(pool: pg.Pool): Promise<void> {
  await pool.query('DROP VIEW IF EXISTS cockpit.v_modul_tickets_ticket, cockpit.v_modul_tickets_widget_meine, cockpit.v_modul_tickets_widget_status');
  await pool.query('DROP SCHEMA IF EXISTS tickets CASCADE');
  await fachMigrationenEinspielen(pool, FACH_ORDNER, 'test');
  for (const datei of VIEW_DATEIEN) {
    await pool.query(readFileSync(datei, 'utf8'));
  }
}

export interface TicketWunsch {
  readonly titel?: string;
  readonly projekt?: string;
  readonly status?: string;
  readonly kategorie?: 'offen' | 'in_arbeit' | 'erledigt';
  readonly name?: string | null;
  readonly email?: string | null;
  /** Fälligkeit in Tagen ab heute (Europe/Berlin); ohne Angabe keine. */
  readonly faellig?: number;
  /** Vor wie langer Zeit zuletzt geändert, als Postgres-Intervall. */
  readonly vor?: string;
  readonly geloescht?: boolean;
}

/** Die `id` zu einem Schlüssel, wie sie der Agent bildet. */
export const ticketId = (schluessel: string): string => `jira-${schluessel.toLowerCase()}`;

/** Schreibt ein Ticket, wie es der Agent täte. */
export async function ticket(pool: pg.Pool, schluessel: string, wunsch: TicketWunsch = {}): Promise<void> {
  await pool.query(
    `INSERT INTO tickets.ticket (id, quelle, schluessel, titel, projekt, typ, status, status_kategorie, prioritaet,
                                 zustaendig_name, zustaendig_email, faellig_am, url, aktualisiert_am, geloescht_am, geloescht_von)
     VALUES ($1, 'jira', $2, $3, $4, 'Aufgabe', $5, $6, 'Mittel', $7, $8, tickets.heute() + $9::int,
             'https://beispiel.invalid.atlassian.net/browse/' || $2, now() - $10::interval,
             CASE WHEN $11 THEN now() END, CASE WHEN $11 THEN 'tickets-sync' END)`,
    [
      ticketId(schluessel),
      schluessel,
      wunsch.titel ?? `Ticket ${schluessel}`,
      wunsch.projekt ?? 'Demo',
      wunsch.status ?? 'Zu erledigen',
      wunsch.kategorie ?? 'offen',
      wunsch.name === undefined ? 'Erika Beispiel' : wunsch.name,
      wunsch.email === undefined ? 'erika.beispiel@demo.invalid' : wunsch.email,
      wunsch.faellig ?? null,
      wunsch.vor ?? '1 minute',
      wunsch.geloescht === true,
    ],
  );
}

/**
 * Installation und Umstieg gegen eine echte PostgreSQL 16, mit dem echten Installer des Kerns: das Paket aus dem
 * Arbeitsbaum, neu in eine leere Datenbank und über den von Hand eingerichteten Stand 0.1.0 (`fixtures/0.1.0/`, Commit
 * 31e48f1).
 *
 * Läuft nur mit `TEST_DATABASE_URL` (Name endet auf `_test`).
 */
import { readdirSync, readFileSync } from 'node:fs';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Zugang } from '@stefan39/cockpit/auth/berechtigung';
import type { SitzungLesen } from '@stefan39/cockpit/auth/zwei-faktor-tor';
import { einstellungenSpeichern, einstellungenStand } from '@stefan39/cockpit/module/einstellungen-speicher';
import { aktiveModule } from '@stefan39/cockpit/module/modul-speicher';
import { buildApp } from '@stefan39/cockpit/server/app';
import { fachMigrationenEinspielen } from '@stefan39/cockpit/testen/fach-migrationen';
import { testDatenbankUrl } from '@stefan39/cockpit/testen/testdatenbank';
import { ticket } from './hilfen.js';
import { adresseAls, instanzAnlegen, KENNUNG, psqlEinsetzen, type Instanz } from './instanz.js';
import { COMMIT, paketLesen } from './paket.js';

const ALT = 'test/fixtures/0.1.0';
const VORHER = 'test/fixtures/0.2.0';
const VIEWS = ['v_modul_tickets_ticket', 'v_modul_tickets_widget_meine', 'v_modul_tickets_widget_status'];
const LAUF = 'lauf-1';

const base64 = (wert: unknown): string => Buffer.from(JSON.stringify(wert)).toString('base64');
const UPSERT = {
  id: 'jira-n-1',
  quelle: 'jira',
  schluessel: 'N-1',
  titel: 'Vom Agenten',
  status: 'To Do',
  status_kategorie: 'offen',
  zustaendig_email: 'erika.beispiel@demo.invalid',
};

/** Jede Anweisung der n8n-Vorlage mit passenden Parametern, in der Reihenfolge eines Laufs. */
const VORLAGEN_SQL: readonly (readonly [string, readonly string[]])[] = [
  ['sperre-nehmen', [LAUF]],
  ['tickets-schreiben', [base64({ upserts: [UPSERT], erledigt: [] }), LAUF]],
  ['bestand-lesen', []],
  ['reihenfolge-lesen', []],
  ['merker-schreiben', [base64({ auftrag_id: '7', schritt: 'anlegen', schluessel: null }), LAUF]],
  ['merker-lesen', ['7']],
  ['schluessel-merken', ['7', 'N-2']],
  ['ticket-eintragen', [base64({ titel: 'Angelegt', typ: 'Task', jiraSeite: 'https://beispiel.invalid.atlassian.net' }), 'N-2']],
  ['ablehnung-pruefen', ['7']],
  ['ablehnung-vermerken', ['7']],
  ['stoerung-pruefen', ['tickets-sync', '-']],
  ['stoerung-vermerken', ['tickets-sync']],
  ['sperre-freigeben', [LAUF]],
];

async function vorlagenAusfuehren(agent: pg.Pool | pg.Client): Promise<void> {
  for (const [name, werte] of VORLAGEN_SQL) {
    const ergebnis = await agent.query(readFileSync(`vorlagen/sql/${name}.sql`, 'utf8'), [...werte]);
    expect([name, ergebnis.rowCount !== 0]).toEqual([name, true]);
  }
}

describe.skipIf(!testDatenbankUrl)('Installation (echte Datenbank, Installer des Kerns)', () => {
  let instanz: Instanz;
  let pool: pg.Pool;

  beforeAll(async () => {
    instanz = await instanzAnlegen(testDatenbankUrl ?? '');
    pool = instanz.pool;
    await pool.query(
      `INSERT INTO cockpit."user" (id, name, email, "emailVerified", rolle) VALUES ('konto-installation', 'Erika Beispiel', 'erika.beispiel@demo.invalid', true, 'betriebs_admin')
       ON CONFLICT DO NOTHING`,
    );
  });

  beforeEach(async () => {
    await instanz.zuruecksetzen();
  });

  afterAll(async () => {
    await instanz.abbauen();
  });

  async function installieren(): Promise<void> {
    expect(await instanz.installieren(paketLesen())).toEqual({ ok: true });
  }

  async function seite(url: string): Promise<{ status: number; html: string }> {
    const zugang: Zugang = { angemeldet: true, rolle: 'betriebs_admin', zweiterFaktorAktiv: true, benutzerId: 'konto-installation' };
    const sitzungLesen: SitzungLesen = () => Promise.resolve({ sitzungVorhanden: true, zweiterFaktorAktiv: true });
    const app = buildApp({ nodeEnv: 'test' }, { pool, leser: instanz.leser, jetzt: () => new Date(), sitzungLesen, zugangLesen: () => Promise.resolve(zugang) });
    try {
      await app.ready();
      const antwort = await app.inject({ method: 'GET', url, headers: { host: 'cockpit.example.org' } });
      return { status: antwort.statusCode, html: antwort.body };
    } finally {
      await app.close();
    }
  }

  /** Liste und Widgets, wie sie in diesem Schema stehen. */
  async function inhalte(db: pg.Pool | pg.PoolClient, schema: 'cockpit' | 'tickets'): Promise<unknown[][]> {
    const gelesen: unknown[][] = [];
    for (const view of VIEWS) {
      const ordnung = view === 'v_modul_tickets_ticket' ? ' ORDER BY id' : '';
      gelesen.push((await db.query<Record<string, unknown>>(`SELECT * FROM ${schema}.${view}${ordnung}`)).rows);
    }
    return gelesen;
  }

  const modulZeile = async (): Promise<unknown[]> =>
    (await pool.query('SELECT version::int, aktiv, paket_version, view_schema, herkunft FROM cockpit.modul WHERE kennung = $1 ORDER BY version', [KENNUNG])).rows;

  const passwortPruefwert = async (): Promise<unknown> =>
    (await pool.query<{ rolpassword: string | null; rolcanlogin: boolean }>("SELECT rolpassword, rolcanlogin FROM pg_authid WHERE rolname = 'tickets_agent'")).rows[0];

  /** Alles, was eine Installation ändern könnte. */
  async function stand(): Promise<unknown[]> {
    const abfragen = [
      `SELECT c.relname, c.relkind, pg_get_userbyid(c.relowner) AS eigner, c.relacl::text AS rechte, CASE WHEN c.relkind = 'v' THEN pg_get_viewdef(c.oid) END AS view
         FROM pg_class c WHERE c.relnamespace = 'tickets'::regnamespace ORDER BY 1`,
      `SELECT pg_get_userbyid(nspowner) AS eigner, nspacl::text AS rechte FROM pg_namespace WHERE nspname = 'tickets'`,
      `SELECT proname, proacl::text AS rechte FROM pg_proc WHERE pronamespace = 'tickets'::regnamespace ORDER BY 1`,
      'SELECT * FROM tickets._migration ORDER BY version',
      'SELECT * FROM tickets.ticket ORDER BY id',
      'SELECT kennung, version, aktiv, pruefsumme, herkunft, paket_version, inhalt_summe FROM cockpit.modul ORDER BY version',
    ];
    const gelesen: unknown[] = [await passwortPruefwert()];
    for (const abfrage of abfragen) {
      gelesen.push((await pool.query<Record<string, unknown>>(abfrage)).rows);
    }
    return gelesen;
  }

  describe('in eine leere Datenbank', () => {
    it('installiert Schema, Migrationen, Views und Registry; die Seiten des Kerns zeigen das Modul', async () => {
      await installieren();
      await ticket(pool, 'A-1', { titel: 'Erstes Ticket' });
      expect(await modulZeile()).toEqual([
        { version: 1, aktiv: true, paket_version: '0.3.0', view_schema: 'tickets', herkunft: `github.com/Stefan39/cockpit-modul-tickets@${COMMIT}` },
      ]);
      const gebucht = await pool.query('SELECT version, herkunft, angewendet_von FROM tickets._migration ORDER BY version');
      expect(gebucht.rows).toEqual([1, 2].map((version) => ({ version, herkunft: `github.com/Stefan39/cockpit-modul-tickets@${COMMIT}`, angewendet_von: 'tickets_modul' })));
      for (const datei of ['0001_ticket', '0002_abgleich']) {
        const client = await pool.connect();
        try {
          await expect(client.query(readFileSync(`sql/tickets/${datei}.sql`, 'utf8'))).rejects.toThrow(/schon eingespielt/);
        } finally {
          await client.query('ROLLBACK');
          client.release();
        }
      }
      for (const url of ['/module/tickets', '/module/tickets/jira-a-1', '/widget/tickets.meine']) {
        const { status, html } = await seite(url);
        expect([url, status, html.includes('Erstes Ticket')]).toEqual([url, 200, true]);
      }
      expect((await seite('/widget/tickets.status')).html).toContain('Zu erledigen');
    });

    it('die Leserolle liest genau die drei Views, sie gehören tickets_modul', async () => {
      await installieren();
      await ticket(pool, 'A-1');
      expect((await inhalte(instanz.leser as pg.Pool, 'tickets')).map((zeilen) => zeilen.length)).toEqual([1, 1, 1]);
      for (const tabelle of ['ticket', 'sperre', 'auftrag', '_migration']) {
        await expect(instanz.leser.query(`SELECT * FROM tickets.${tabelle}`)).rejects.toThrow(/permission denied/);
      }
      await expect(instanz.leser.query("UPDATE tickets.ticket SET titel = 'x'")).rejects.toThrow(/permission denied/);
      const eigner = await pool.query<{ viewname: string; viewowner: string }>("SELECT viewname, viewowner FROM pg_views WHERE viewname LIKE 'v_modul_tickets_%' ORDER BY 1");
      expect(eigner.rows).toEqual(VIEWS.map((viewname) => ({ viewname, viewowner: 'tickets_modul' })));
      const schema = await pool.query<{ anlegen: boolean }>("SELECT has_schema_privilege('tickets_agent', 'cockpit', 'USAGE, CREATE') AS anlegen");
      expect(schema.rows).toEqual([{ anlegen: false }]);
    });

    it('die Agentenrolle führt jede Anweisung der n8n-Vorlage aus und hat kein Recht darüber hinaus', async () => {
      await installieren();
      expect(await passwortPruefwert()).toEqual({ rolpassword: null, rolcanlogin: false });
      expect(VORLAGEN_SQL.map(([name]) => `${name}.sql`).sort()).toEqual(readdirSync('vorlagen/sql').sort());
      const agent = await instanz.agentZugang();
      await vorlagenAusfuehren(agent);
      // Die Zeilen nur für Meldungen: die Agentenrolle legt sie mit ihren Rechten an, und keine ist eine gehaltene Sperre.
      for (const zeile of ['tickets-sync-token', 'tickets-sync-einstellungen', 'tickets-sync-cockpit']) {
        expect((await agent.query(readFileSync('vorlagen/sql/stoerung-pruefen.sql', 'utf8'), [zeile, '-'])).rows).toEqual([{ neu: true }]);
        expect((await agent.query(readFileSync('vorlagen/sql/stoerung-vermerken.sql', 'utf8'), [zeile])).rowCount).toBe(1);
        expect((await agent.query(readFileSync('vorlagen/sql/stoerung-pruefen.sql', 'utf8'), [zeile, '-'])).rows).toEqual([{ neu: false }]);
      }
      expect((await pool.query("SELECT 1 FROM tickets.sperre WHERE name <> 'tickets-sync' AND (bis > now() OR inhaber <> '')")).rowCount).toBe(0);

      const tabellen = await pool.query<{ objekt: string; rechte: string }>(
        `SELECT n.nspname || '.' || c.relname AS objekt, string_agg(p.recht, ',' ORDER BY p.stelle) AS rechte
           FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) WITH ORDINALITY AS p(recht, stelle)
          WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f') AND n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
            AND has_schema_privilege('tickets_agent', n.oid, 'USAGE')
            AND CASE WHEN p.recht IN ('SELECT', 'INSERT', 'UPDATE', 'REFERENCES') THEN has_any_column_privilege('tickets_agent', c.oid, p.recht)
                     ELSE has_table_privilege('tickets_agent', c.oid, p.recht) END
          GROUP BY 1 ORDER BY 1`,
      );
      expect(tabellen.rows).toEqual([
        { objekt: 'tickets._migration', rechte: 'SELECT' },
        { objekt: 'tickets.auftrag', rechte: 'SELECT,INSERT,UPDATE' },
        { objekt: 'tickets.sperre', rechte: 'SELECT,INSERT,UPDATE' },
        { objekt: 'tickets.ticket', rechte: 'SELECT,INSERT,UPDATE' },
      ]);
      const rolle = await pool.query(
        `SELECT rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls AS maechtig,
                (SELECT count(*)::int FROM pg_auth_members WHERE member = r.oid) AS mitglied,
                has_database_privilege(r.oid, current_database(), 'CREATE') AS datenbank,
                (SELECT string_agg(nspname, ',' ORDER BY nspname) FROM pg_namespace WHERE nspname !~ '^pg_' AND nspname <> 'information_schema' AND has_schema_privilege(r.oid, oid, 'CREATE')) AS anlegen
           FROM pg_roles r WHERE rolname = 'tickets_agent'`,
      );
      expect(rolle.rows).toEqual([{ maechtig: false, mitglied: 0, datenbank: false, anlegen: null }]);
      for (const sql of ['DELETE FROM tickets.ticket', 'SELECT id FROM cockpit."user"', 'UPDATE cockpit.auftrag SET angenommen_am = now()', 'CREATE TABLE cockpit.fremd (x int)', 'CREATE TABLE tickets.fremd (x int)', 'SELECT * FROM tickets.v_modul_tickets_ticket']) {
        await expect(agent.query(sql)).rejects.toThrow(/permission denied/);
      }
    });

    it('dieselbe Version noch einmal ändert nichts, auch nicht das Passwort des Agenten', async () => {
      await installieren();
      await instanz.agentZugang();
      await ticket(pool, 'A-1');
      const vorher = await stand();
      await installieren();
      expect(await stand()).toEqual(vorher);
    });
  });

  async function einrichten(werte: Readonly<Record<string, string | null>>): Promise<void> {
    const aenderungen = Object.entries(werte).map(([einstellung, wert]) => ({ einstellung, wert }));
    const stand = await einstellungenStand(pool, KENNUNG);
    expect(await einstellungenSpeichern(pool, { modul: KENNUNG, konto: 'konto-installation', stand, aenderungen })).toBe(true);
  }

  describe('Update von 0.2.0 mit Daten', () => {
    const zeilen = async (): Promise<unknown[]> => [
      (await pool.query('SELECT * FROM tickets.ticket ORDER BY id')).rows,
      (await pool.query('SELECT * FROM tickets.sperre ORDER BY name')).rows,
      (await pool.query('SELECT * FROM tickets.auftrag ORDER BY auftrag_id')).rows,
      (await pool.query('SELECT * FROM tickets._migration ORDER BY version')).rows,
    ];
    const rechte = async (): Promise<unknown[]> =>
      (
        await pool.query(
          `SELECT c.relname, pg_get_userbyid(c.relowner) AS eigner, c.relacl::text AS rechte FROM pg_class c
            WHERE c.relnamespace = 'tickets'::regnamespace AND c.relkind IN ('r', 'v') ORDER BY 1`,
        )
      ).rows;

    it('alle Zeilen bleiben gleich, die Leserolle liest die Views weiter, Agent und Passwort bleiben', async () => {
      expect(await instanz.installieren(paketLesen(VORHER))).toEqual({ ok: true });
      const agent = await instanz.agentZugang();
      for (const [name, werte] of VORLAGEN_SQL) {
        await agent.query(readFileSync(`${VORHER}/sql-der-vorlage/${name}.sql`, 'utf8'), name.startsWith('stoerung') ? [] : [...werte]);
      }
      await ticket(pool, 'A-1', { titel: 'Von vorher', faellig: -2 });
      const vorher = await zeilen();
      expect(vorher.map((tabelle) => (tabelle as unknown[]).length)).toEqual([3, 1, 1, 2]);
      const sichten = await inhalte(instanz.leser as pg.Pool, 'tickets');
      const [rechteVorher, pruefwert] = [await rechte(), await passwortPruefwert()];

      await installieren();

      expect(await zeilen()).toEqual(vorher);
      expect(await inhalte(instanz.leser as pg.Pool, 'tickets')).toEqual(sichten);
      expect(await rechte()).toEqual(rechteVorher);
      expect(await passwortPruefwert()).toEqual(pruefwert);
      expect(await modulZeile()).toEqual([
        expect.objectContaining({ version: 1, aktiv: false, paket_version: '0.2.0' }),
        expect.objectContaining({ version: 2, aktiv: true, paket_version: '0.3.0' }),
      ]);
      await vorlagenAusfuehren(agent);
      expect((await seite('/module/tickets')).html).toContain('Von vorher');
    });
  });

  describe('Einstellung „ticketsystem“', () => {
    const ATLASSIAN = 'https://beispiel.invalid.atlassian.net/browse/A-1';
    const EIGENES = 'https://jira.beispiel.example/browse/B-1';
    const verlinkt = async (id: string, url: string): Promise<boolean> => (await seite(`/module/tickets/${id}`)).html.includes(`href="${url}"`);

    it('bestimmt, welche Links klickbar sind: ab Werk atlassian.net, sonst die eingetragene Domain', async () => {
      await installieren();
      await ticket(pool, 'A-1');
      await ticket(pool, 'B-1');
      await pool.query("UPDATE tickets.ticket SET url = $1 WHERE id = 'jira-b-1'", [EIGENES]);
      const domains = async (): Promise<unknown> => (await aktiveModule(pool)).find((modul) => modul.kennung === KENNUNG)?.manifest?.ansicht?.spalten.find((spalte) => spalte.name === 'link');
      expect(await domains()).toMatchObject({ domains_aus: 'ticketsystem' });
      expect([await verlinkt('jira-a-1', ATLASSIAN), await verlinkt('jira-b-1', EIGENES)]).toEqual([true, false]);

      await einrichten({ ticketsystem: 'beispiel.example' });
      expect([await verlinkt('jira-a-1', ATLASSIAN), await verlinkt('jira-b-1', EIGENES)]).toEqual([false, true]);
      expect((await seite('/module/tickets/jira-a-1')).html).toContain(ATLASSIAN);
    });
  });

  describe('Umstieg von 0.1.0 (von Hand eingerichtet)', () => {
    /** Die alten Views, gelesen mit der Rolle, der sie gehören. */
    async function alteInhalte(): Promise<unknown[][]> {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('SET LOCAL ROLE cockpit');
        return await inhalte(client, 'cockpit');
      } finally {
        await client.query('ROLLBACK');
        client.release();
      }
    }

    const PASSWORT = 'altes-passwort-des-agenten';
    let alterAgent: pg.Client;

    async function vonHandEinrichten(): Promise<void> {
      await pool.query(`DO $$ BEGIN CREATE ROLE cockpit NOLOGIN; EXCEPTION WHEN duplicate_object OR unique_violation THEN NULL; END; $$`);
      await pool.query('GRANT USAGE ON SCHEMA cockpit TO cockpit');
      await fachMigrationenEinspielen(pool, `${ALT}/sql/tickets`, 'hand');
      for (const view of VIEWS) {
        await pool.query(readFileSync(`${ALT}/sql/cockpit/${view}.sql`, 'utf8'));
      }
      await pool.query(psqlEinsetzen(readFileSync(`${ALT}/rolle.sql`, 'utf8'), { agent_passwort: PASSWORT }));
      const eingespielt = await instanz.befehl(['modul-einspielen', '--herkunft', 'hand@31e48f1:cockpit-modul.yaml'], readFileSync(`${ALT}/cockpit-modul.yaml`, 'utf8'));
      expect([eingespielt.code, eingespielt.fehler]).toEqual([0, '']);
    }

    async function alsAltemAgenten<T>(arbeit: (agent: pg.Client) => Promise<T>): Promise<T> {
      alterAgent = new pg.Client({ connectionString: adresseAls(testDatenbankUrl ?? '', 'tickets_agent', PASSWORT) });
      await alterAgent.connect();
      try {
        return await arbeit(alterAgent);
      } finally {
        await alterAgent.end();
      }
    }

    async function datenAnlegen(): Promise<void> {
      await alsAltemAgenten(vorlagenAusfuehren);
      await ticket(pool, 'A-1', { titel: 'Überfällig', faellig: -2 });
      await ticket(pool, 'A-2', { titel: 'In Arbeit', kategorie: 'in_arbeit', status: 'Im Review', faellig: 4 });
      await ticket(pool, 'A-3', { kategorie: 'erledigt', status: 'Fertig' });
    }

    it('ohne installer-sql --schema tickets lehnt der Installer ab und ändert nichts', async () => {
      await vonHandEinrichten();
      const ergebnis = await instanz.installieren(paketLesen());
      expect(ergebnis).toEqual({ ok: false, grund: expect.stringContaining('installer-sql --schema tickets') as string });
      expect(await modulZeile()).toEqual([expect.objectContaining({ aktiv: true, view_schema: null })]);
    });

    it('nach installer-sql und vor der Installation: das alte Modul bleibt lesbar, der Agent schreibt', async () => {
      await vonHandEinrichten();
      await datenAnlegen();
      const vorher = await alteInhalte();

      await instanz.einrichten(['tickets']);

      expect(await alteInhalte()).toEqual(vorher);
      expect((await seite('/module/tickets')).html).toContain('Vom Agenten');
      await alsAltemAgenten(async (agent) => {
        await agent.query("UPDATE tickets.ticket SET titel = 'Nach der Übergabe' WHERE id = 'jira-n-1'");
      });
      expect((await seite('/module/tickets')).html).toContain('Nach der Übergabe');
    });

    it('nach installer-sql: dieselben Zeilen, der Agent schreibt mit seinem Passwort weiter, die alten Views stören nicht', async () => {
      await vonHandEinrichten();
      await datenAnlegen();
      const vorher = await inhalte(pool, 'cockpit');
      expect(vorher.map((zeilen) => zeilen.length)).toEqual([4, 4, 4]);
      const pruefwert = await passwortPruefwert();

      await instanz.einrichten(['tickets']);
      await installieren();

      expect(await inhalte(instanz.leser as pg.Pool, 'tickets')).toEqual(vorher);
      expect(await modulZeile()).toEqual([
        expect.objectContaining({ version: 1, aktiv: false, view_schema: null }),
        expect.objectContaining({ version: 2, aktiv: true, paket_version: '0.3.0', view_schema: 'tickets' }),
      ]);
      expect((await pool.query('SELECT version, herkunft FROM tickets._migration ORDER BY version')).rows).toEqual([
        { version: 1, herkunft: 'hand:tickets/0001_ticket.sql' },
        { version: 2, herkunft: 'hand:tickets/0002_abgleich.sql' },
      ]);
      expect(await passwortPruefwert()).toEqual(pruefwert);
      const zurueck = await instanz.befehl(['modul-einspielen'], readFileSync(`${ALT}/cockpit-modul.yaml`, 'utf8'));
      expect(zurueck.code).not.toBe(0);
      await pool.query("UPDATE tickets.sperre SET gemeldet_am = NULL");
      await pool.query("UPDATE tickets.auftrag SET gemeldet_am = NULL");
      await alsAltemAgenten(vorlagenAusfuehren);

      expect(await alteInhalte()).toEqual(await inhalte(instanz.leser as pg.Pool, 'tickets'));
      await installieren();
      expect((await seite('/module/tickets')).html).toContain('Vom Agenten');
    });

    it('ein Fork ersetzt das Modul erst, wenn das eingespielte Manifest seine quelle nennt', async () => {
      await vonHandEinrichten();
      await instanz.einrichten(['tickets']);
      const imFork = (text: string): string => text.replace('github.com/Stefan39/cockpit-modul-tickets.git', 'github.com/beispiel/cockpit-modul-tickets.git');
      const paket = paketLesen();
      const fork = {
        ...paket,
        quelle: { besitzer: 'beispiel', repo: 'cockpit-modul-tickets', fremd: true },
        dateien: new Map([...paket.dateien, ['cockpit-modul.yaml', imFork(paket.dateien.get('cockpit-modul.yaml') ?? '')]]),
        roh: new Map([...paket.roh, ['cockpit-modul.yaml', Buffer.from(imFork(paket.dateien.get('cockpit-modul.yaml') ?? ''))]]),
      };
      expect(await instanz.installieren(fork)).toEqual({ ok: false, grund: expect.stringContaining('aus einer anderen Quelle') as string });

      const eingespielt = await instanz.befehl(['modul-einspielen'], imFork(readFileSync(`${ALT}/cockpit-modul.yaml`, 'utf8')));
      expect([eingespielt.code, eingespielt.fehler]).toEqual([0, '']);
      expect(await instanz.installieren(fork)).toEqual({ ok: true });
    });

    it('alte Views und Rechte der Rolle cockpit entfernen die Anweisungen aus dem Handbuch; Modul und Agent laufen weiter', async () => {
      await vonHandEinrichten();
      await datenAnlegen();
      await instanz.einrichten(['tickets']);
      await installieren();
      const handbuch = readFileSync('docs/handbuch/betreuer/tickets.md', 'utf8');
      const anweisungen = [/DROP VIEW cockpit\.[^;]+;/, /REVOKE ALL[^']+(?=\n\s*SQL)/].map((muster) => muster.exec(handbuch)?.[0] ?? '');

      for (const anweisung of anweisungen) {
        await pool.query(anweisung);
      }

      const alt = await pool.query("SELECT viewname FROM pg_views WHERE schemaname = 'cockpit' AND viewname LIKE 'v_modul_tickets_%'");
      expect(alt.rows).toEqual([]);
      const rest = await pool.query(
        `SELECT has_schema_privilege('cockpit', 'tickets', 'USAGE') AS schema,
                (SELECT count(*)::int FROM pg_class c, aclexplode(c.relacl) a WHERE c.relnamespace = 'tickets'::regnamespace AND a.grantee = 'cockpit'::regrole) AS tabellen,
                (SELECT count(*)::int FROM pg_proc p, aclexplode(p.proacl) a WHERE p.pronamespace = 'tickets'::regnamespace AND a.grantee = 'cockpit'::regrole) AS funktionen`,
      );
      expect(rest.rows).toEqual([{ schema: false, tabellen: 0, funktionen: 0 }]);
      await alsAltemAgenten(async (agent) => {
        await agent.query("UPDATE tickets.sperre SET gemeldet_am = NULL; UPDATE tickets.auftrag SET gemeldet_am = NULL");
        await vorlagenAusfuehren(agent);
      });
      await installieren();
      expect((await seite('/module/tickets')).html).toContain('Vom Agenten');
      expect((await seite('/widget/tickets.status')).html).toContain('Im Review');
    });
  });
});

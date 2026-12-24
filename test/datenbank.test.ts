/**
 * Das Modul gegen eine echte PostgreSQL mit den Kern-Migrationen: Fachmigration, Views, Einspielen über das
 * Server-Kommando `modul-einspielen` des Kerns, Liste, Widgets und die Rechte der Rollen.
 *
 * Läuft nur mit `TEST_DATABASE_URL` (Name endet auf `_test`); ohne die Variable übersprungen, und das zählt nicht als grün.
 */
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Zugang } from '@stefan39/cockpit/auth/berechtigung';
import type { SitzungLesen } from '@stefan39/cockpit/auth/zwei-faktor-tor';
import { cliAusfuehren } from '@stefan39/cockpit/cli/befehle';
import { buildApp } from '@stefan39/cockpit/server/app';
import { testDatenbankUrl } from '@stefan39/cockpit/testen/testdatenbank';
import { DEMO_DATEI, KERN_VORLAEUFIG, MANIFEST_DATEI, rolleAnlegen, ticket, ticketId, ticketsNeuEinspielen } from './hilfen.js';

const MIT_FAKTOR: SitzungLesen = () => Promise.resolve({ sitzungVorhanden: true, zweiterFaktorAktiv: true });
const KONTO = 'konto-tickets-test';
const KONTO_MAIL = 'Erika.Beispiel@demo.invalid';

interface Zeile {
  readonly id: string;
  readonly status: string;
}

interface WidgetZeile {
  readonly titel: string;
  readonly wert: number | string;
  readonly einheit: string | null;
  readonly hinweis: string | null;
  readonly stand: string | null;
}

describe.skipIf(!testDatenbankUrl)('Modul „Tickets“ (echte Datenbank)', () => {
  let pool: pg.Pool;
  let lauf = 0;

  /** Wie auf dem Server; je Aufruf eine neue Herkunft, sonst wäre ein zweiter Aufruf mit gleichem Text „unverändert“. */
  async function einspielen(): Promise<{ code: number; fehler: string }> {
    const fehler: string[] = [];
    lauf += 1;
    const code = await cliAusfuehren(['modul-einspielen', '--herkunft', `cockpit-modul-tickets@test${String(lauf)}:cockpit-modul.yaml`], {
      pool,
      basisUrl: 'https://cockpit.example.org',
      ausgabe: () => undefined,
      fehlerausgabe: (text) => fehler.push(text),
      eingabeLesen: () => Promise.resolve(readFileSync(MANIFEST_DATEI, 'utf8')),
    });
    return { code, fehler: fehler.join('\n') };
  }

  async function zeilen(db: pg.Pool | pg.PoolClient = pool): Promise<Zeile[]> {
    return (await db.query<Zeile>('SELECT id, status FROM cockpit.v_modul_tickets_ticket ORDER BY id')).rows;
  }

  async function meine(db: pg.Pool | pg.PoolClient = pool): Promise<(WidgetZeile & { ticket_id: string; konto_email: string | null })[]> {
    return (await db.query<WidgetZeile & { ticket_id: string; konto_email: string | null }>('SELECT * FROM cockpit.v_modul_tickets_widget_meine')).rows;
  }

  async function jeStatus(): Promise<[string, number][]> {
    const gelesen = await pool.query<{ titel: string; wert: number }>('SELECT titel, wert, einheit, hinweis, stand FROM cockpit.v_modul_tickets_widget_status');
    return gelesen.rows.map((zeile) => [zeile.titel, zeile.wert]);
  }

  async function seite(url: string): Promise<{ status: number; html: string }> {
    const zugang: Zugang = { angemeldet: true, rolle: 'betriebs_admin', zweiterFaktorAktiv: true, benutzerId: KONTO };
    const app = buildApp({ nodeEnv: 'test' }, { pool, jetzt: () => new Date(), sitzungLesen: MIT_FAKTOR, zugangLesen: () => Promise.resolve(zugang) });
    try {
      await app.ready();
      const antwort = await app.inject({ method: 'GET', url, headers: { host: 'cockpit.example.org' } });
      return { status: antwort.statusCode, html: antwort.body };
    } finally {
      await app.close();
    }
  }

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: testDatenbankUrl });
    await rolleAnlegen(pool, 'cockpit');
    await pool.query('GRANT USAGE ON SCHEMA cockpit TO cockpit');
    await pool.query(
      `INSERT INTO cockpit."user" (id, name, email, "emailVerified", rolle) VALUES ($1, 'Erika Beispiel', $2, true, 'betriebs_admin')
       ON CONFLICT (id) DO NOTHING`,
      [KONTO, KONTO_MAIL],
    );
  });

  beforeEach(async () => {
    await ticketsNeuEinspielen(pool);
    if (KERN_VORLAEUFIG) {
      vi.stubEnv('COCKPIT_VERSION', '2.6.0');
    }
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  afterAll(async () => {
    await pool.end();
  });

  describe('Einspielen', () => {
    it('modul-einspielen nimmt das Manifest an: Schema, Fachmigration und View-Vertrag', async () => {
      expect(await einspielen()).toEqual({ code: 0, fehler: '' });
      const modul = await pool.query<{ manifest_version: string }>("SELECT manifest ->> 'version' AS manifest_version FROM cockpit.modul WHERE kennung = 'tickets' AND aktiv");
      expect(modul.rows[0]?.manifest_version).toBe('0.1.0');
    });

    it('lehnt einen Kern vor 2.6 ab', async () => {
      vi.stubEnv('COCKPIT_VERSION', '2.5.0');
      const ergebnis = await einspielen();
      expect(ergebnis.code).toBe(1);
      expect(ergebnis.fehler).toContain('braucht Cockpit >=2.6.0, installiert ist 2.5.0');
    });

    it('lehnt ab, solange die Fachmigration fehlt', async () => {
      await pool.query('DROP SCHEMA tickets CASCADE');
      const ergebnis = await einspielen();
      expect(ergebnis.code).toBe(1);
      expect(ergebnis.fehler).toContain('tickets._migration fehlt');
    });

    it('bucht die Fachmigrationen 0001 und 0002 und lässt sie nicht doppelt laufen', async () => {
      const gebucht = await pool.query<{ version: number; herkunft: string }>('SELECT version, herkunft FROM tickets._migration');
      expect(gebucht.rows).toEqual([
        { version: 1, herkunft: 'test:tickets/0001_ticket.sql' },
        { version: 2, herkunft: 'test:tickets/0002_abgleich.sql' },
      ]);
      for (const datei of ['0001_ticket', '0002_abgleich']) {
        const client = await pool.connect();
        try {
          await expect(client.query(readFileSync(`sql/tickets/${datei}.sql`, 'utf8'))).rejects.toThrow(/schon eingespielt/);
        } finally {
          await client.query('ROLLBACK');
          client.release();
        }
      }
    });
  });

  describe('Liste', () => {
    it('überfällig ist rot (auch in Arbeit), in Arbeit gelb, sonst grün; heute fällig ist nicht überfällig', async () => {
      await ticket(pool, 'A-1', { faellig: -1 });
      await ticket(pool, 'A-2', { faellig: -30, kategorie: 'in_arbeit' });
      await ticket(pool, 'A-3', { faellig: 0, kategorie: 'in_arbeit' });
      await ticket(pool, 'A-4', { faellig: 0 });
      await ticket(pool, 'A-5');
      expect(await zeilen()).toEqual([
        { id: 'jira-a-1', status: 'rot' },
        { id: 'jira-a-2', status: 'rot' },
        { id: 'jira-a-3', status: 'gelb' },
        { id: 'jira-a-4', status: 'gruen' },
        { id: 'jira-a-5', status: 'gruen' },
      ]);
    });

    it('zeigt die Felder des Tickets, Fälligkeit deutsch, nie die E-Mail', async () => {
      await ticket(pool, 'A-1', { titel: 'Startseite überarbeiten', projekt: 'Demo-Webshop', status: 'Im Review', kategorie: 'in_arbeit' });
      await pool.query("UPDATE tickets.ticket SET faellig_am = date '2099-03-05'");
      const gelesen = await pool.query<Record<string, unknown>>('SELECT * FROM cockpit.v_modul_tickets_ticket');
      const { aktualisiert_am: aktualisiert, ...zeile } = gelesen.rows[0] ?? {};
      expect(aktualisiert).toBeInstanceOf(Date);
      expect(zeile).toEqual({
        id: 'jira-a-1',
        titel: 'Startseite überarbeiten',
        status: 'gelb',
        marke: 'A-1',
        schluessel: 'A-1',
        projekt: 'Demo-Webshop',
        ticket_status: 'Im Review',
        zustaendig: 'Erika Beispiel',
        typ: 'Aufgabe',
        prioritaet: 'Mittel',
        faellig: '05.03.2099',
        link: 'https://beispiel.invalid.atlassian.net/browse/A-1',
      });
    });

    it('erledigte und markierte Tickets erscheinen nirgends', async () => {
      await ticket(pool, 'A-1');
      await ticket(pool, 'A-2', { kategorie: 'erledigt', status: 'Fertig', faellig: -3 });
      await ticket(pool, 'A-3', { geloescht: true, status: 'Gelöscht', faellig: -3 });
      expect((await zeilen()).map((zeile) => zeile.id)).toEqual(['jira-a-1']);
      expect((await meine()).map((zeile) => zeile.ticket_id)).toEqual(['jira-a-1']);
      expect(await jeStatus()).toEqual([['Zu erledigen', 1]]);
    });
  });

  describe('Heute in Europe/Berlin', () => {
    it.each([
      ['2026-12-31T22:59:00Z', '2026-12-31'],
      ['2026-12-31T23:00:00Z', '2027-01-01'],
      ['2027-07-01T21:59:00Z', '2027-07-01'],
      ['2027-07-01T22:00:00Z', '2027-07-02'],
    ])('%s ist der %s', async (jetzt, tag) => {
      const gelesen = await pool.query<{ tag: string }>('SELECT tickets.heute($1::timestamptz)::text AS tag', [jetzt]);
      expect(gelesen.rows[0]?.tag).toBe(tag);
    });

    // Zwischen UTC+14 und UTC-12 liegen 26 Stunden: mindestens eine der beiden Zonen hat immer ein anderes Datum als Berlin.
    it.each(['Pacific/Kiritimati', 'Etc/GMT+12'])('die Zeitzone der Sitzung (%s) ändert nichts', async (zone) => {
      await ticket(pool, 'A-1', { faellig: -1 });
      await ticket(pool, 'A-2', { faellig: 0 });
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(`SET LOCAL TIME ZONE '${zone}'`);
        expect(await zeilen(client)).toEqual([
          { id: 'jira-a-1', status: 'rot' },
          { id: 'jira-a-2', status: 'gruen' },
        ]);
        expect((await meine(client)).map((zeile) => zeile.hinweis?.startsWith('Überfällig'))).toEqual([true, false]);
      } finally {
        await client.query('ROLLBACK');
        client.release();
      }
    });
  });

  describe('Widget „Meine offenen Tickets“', () => {
    it('sortiert nach Fälligkeit, Überfällige zuerst, ohne Fälligkeit zuletzt und darin die jüngste Änderung oben', async () => {
      await ticket(pool, 'A-1', { vor: '2 days' });
      await ticket(pool, 'A-2', { faellig: 5 });
      await ticket(pool, 'A-3', { faellig: -1 });
      await ticket(pool, 'A-4', { faellig: -9 });
      await ticket(pool, 'A-5', { vor: '1 hour' });
      expect((await meine()).map((zeile) => zeile.wert)).toEqual(['A-4', 'A-3', 'A-2', 'A-5', 'A-1']);
    });

    it('liefert Titel, Schlüssel, Stand als Wort mit Datum, Konto und die id der Liste', async () => {
      await ticket(pool, 'A-1', { faellig: -1 });
      await ticket(pool, 'A-2', { faellig: 3, kategorie: 'in_arbeit' });
      await ticket(pool, 'A-3', { kategorie: 'in_arbeit', vor: '1 hour' });
      await ticket(pool, 'A-4', { vor: '2 hours' });
      const gelesen = await meine();
      expect(gelesen[0]).toEqual({
        titel: 'Ticket A-1',
        wert: 'A-1',
        einheit: null,
        hinweis: expect.stringMatching(/^Überfällig seit \d{2}\.\d{2}\.\d{4}$/) as string,
        stand: null,
        konto_email: 'erika.beispiel@demo.invalid',
        ticket_id: ticketId('A-1'),
      });
      expect(gelesen.slice(1).map((zeile) => zeile.hinweis?.replace(/\d{2}\.\d{2}\.\d{4}/, 'D'))).toEqual(['In Arbeit · fällig D', 'In Arbeit', 'Offen']);
      expect(gelesen.map((zeile) => zeile.ticket_id)).toEqual((await zeilen()).map((zeile) => zeile.id));
    });

    it('zeigt im Cockpit nur die eigenen Tickets, verlinkt auf die Detailseite, ohne E-Mail', async () => {
      expect((await einspielen()).code).toBe(0);
      for (const n of [1, 2, 3, 4, 5, 6]) {
        await ticket(pool, `F-${String(n)}`, { titel: `Fremd ${String(n)}`, email: 'max.muster@demo.invalid', faellig: -10 });
      }
      await ticket(pool, 'N-1', { titel: 'Niemand', email: null, faellig: -10 });
      await ticket(pool, 'M-1', { titel: 'Meins' });
      const { status, html } = await seite('/widget/tickets.meine');
      expect(status).toBe(200);
      expect(html).toContain('Meins');
      expect(html).toContain('href="/module/tickets/jira-m-1"');
      expect(html).not.toContain('Fremd');
      expect(html).not.toContain('Niemand');
      expect(html.toLowerCase()).not.toContain('@demo.invalid');
    });
  });

  describe('Widget „Tickets nach Status“', () => {
    async function je(status: string, anzahl: number): Promise<void> {
      for (let n = 1; n <= anzahl; n += 1) {
        await ticket(pool, `${status.replace(/\W/g, '')}-${String(n)}`, { status });
      }
    }

    it('fasst ab dem sechsten Status als „Weitere“ zusammen; die Summe ist die Zahl aller offenen Tickets', async () => {
      for (const [status, anzahl] of [['Alpha', 1], ['Bravo', 7], ['Charlie', 3], ['Delta', 3], ['Echo', 2], ['Foxtrot', 4], ['Golf', 1], ['Hotel', 1]] as const) {
        await je(status, anzahl);
      }
      const gelesen = await jeStatus();
      expect(gelesen).toEqual([['Bravo', 7], ['Foxtrot', 4], ['Charlie', 3], ['Delta', 3], ['Echo', 2], ['Weitere', 3]]);
      expect(gelesen.reduce((summe, [, wert]) => summe + wert, 0)).toBe((await zeilen()).length);
    });

    it('nennt bei fünf Status kein „Weitere“, bei Gleichstand in fester Reihenfolge', async () => {
      for (const status of ['Echo', 'Charlie', 'Alpha', 'Delta', 'Bravo']) {
        await je(status, 1);
      }
      expect(await jeStatus()).toEqual([['Alpha', 1], ['Bravo', 1], ['Charlie', 1], ['Delta', 1], ['Echo', 1]]);
    });

    it('sagt „Ticket“ bei genau einem und zeigt ohne offene Tickets nichts', async () => {
      expect(await jeStatus()).toEqual([]);
      await je('Alpha', 1);
      const gelesen = await pool.query<WidgetZeile>('SELECT * FROM cockpit.v_modul_tickets_widget_status');
      expect(gelesen.rows).toEqual([{ titel: 'Alpha', wert: 1, einheit: 'Ticket', hinweis: null, stand: null }]);
    });
  });

  describe('Seiten des Kerns', () => {
    beforeEach(async () => {
      expect((await einspielen()).code).toBe(0);
      await ticket(pool, 'A-1', { titel: 'Suche <b>besser</b> machen', projekt: 'Demo-Webshop', faellig: -1 });
      await ticket(pool, 'B-1', { titel: 'Anderes Projekt', projekt: 'Demo-Intern' });
    });

    it('die Liste filtert nach Projekt und maskiert den Titel', async () => {
      const { status, html } = await seite('/module/tickets?f_projekt=Demo-Webshop');
      expect(status).toBe(200);
      expect(html).toContain('Suche &lt;b&gt;besser&lt;/b&gt; machen');
      expect(html).not.toContain('Anderes Projekt');
    });

    it('die Detailseite zeigt „Überfällig“ und den Link nach Jira', async () => {
      const { status, html } = await seite('/module/tickets/jira-a-1');
      expect(status).toBe(200);
      expect(html).toContain('Überfällig');
      expect(html).toContain('href="https://beispiel.invalid.atlassian.net/browse/A-1"');
    });
  });

  describe('Seiten des Kerns: Widget und Filter', () => {
    beforeEach(async () => {
      expect((await einspielen()).code).toBe(0);
    });

    it('„Meine offenen Tickets“ steht im Widget nach Fälligkeit', async () => {
      await ticket(pool, 'A-1', { titel: 'Ohne Fälligkeit' });
      await ticket(pool, 'A-2', { titel: 'Später fällig', faellig: 9 });
      await ticket(pool, 'A-3', { titel: 'Längst überfällig', faellig: -9 });
      await ticket(pool, 'A-4', { titel: 'Bald fällig', faellig: 1 });
      const { html } = await seite('/widget/tickets.meine');
      expect([...html.matchAll(/href="\/module\/tickets\/(jira-a-\d)"/g)].map((treffer) => treffer[1])).toEqual(['jira-a-3', 'jira-a-4', 'jira-a-2', 'jira-a-1']);
    });

    it('filtert nach Jira-Status und nach „ohne Wert“ bei Zuständig', async () => {
      await ticket(pool, 'A-1', { titel: 'Im Review bei Erika', status: 'Im Review' });
      await ticket(pool, 'A-2', { titel: 'Offen ohne jemanden', name: null, email: null });
      const nachStatus = await seite('/module/tickets?f_ticket_status=Im%20Review');
      expect(nachStatus.html).toContain('Im Review bei Erika');
      expect(nachStatus.html).not.toContain('Offen ohne jemanden');
      const niemand = await seite('/module/tickets?f_zustaendig=-');
      expect(niemand.html).toContain('Offen ohne jemanden');
      expect(niemand.html).not.toContain('Im Review bei Erika');
    });
  });

  describe('Rechte und Löschsperre', () => {
    async function alsRolle(rolle: string, pruefen: (client: pg.PoolClient) => Promise<void>): Promise<void> {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(`SET LOCAL ROLE ${rolle}`);
        await pruefen(client);
      } finally {
        await client.query('ROLLBACK');
        client.release();
      }
    }

    it('die Rolle cockpit liest Views und Buchführung, schreibt aber nichts in tickets', async () => {
      await ticket(pool, 'A-1');
      await alsRolle('cockpit', async (client) => {
        expect(await zeilen(client)).toHaveLength(1);
        expect(await meine(client)).toHaveLength(1);
        expect((await client.query('SELECT wert FROM cockpit.v_modul_tickets_widget_status')).rowCount).toBe(1);
        expect((await client.query('SELECT version FROM tickets._migration')).rowCount).toBe(2);
        await expect(client.query("UPDATE tickets.ticket SET titel = 'x'")).rejects.toThrow(/permission denied/);
      });
    });

    it('die Views gehören der Rolle cockpit', async () => {
      const eigner = await pool.query<{ viewowner: string }>("SELECT viewowner FROM pg_views WHERE schemaname = 'cockpit' AND viewname LIKE 'v_modul_tickets_%'");
      expect(eigner.rows.map((zeile) => zeile.viewowner)).toEqual(['cockpit', 'cockpit', 'cockpit']);
    });

    it('die Agentenrolle aus dem Handbuch schreibt nur tickets und löscht nicht', async () => {
      const handbuch = readFileSync('docs/handbuch/betreuer/tickets.md', 'utf8');
      const grants = handbuch.split('\n').filter((zeile) => zeile.startsWith('GRANT ') && zeile.includes('tickets_agent'));
      expect(grants).toEqual([
        'GRANT USAGE ON SCHEMA tickets TO tickets_agent;',
        'GRANT SELECT, INSERT, UPDATE ON tickets.ticket, tickets.sperre, tickets.auftrag TO tickets_agent;',
        'GRANT SELECT ON tickets._migration TO tickets_agent;',
      ]);
      await rolleAnlegen(pool, 'tickets_agent');
      for (const grant of grants) {
        await pool.query(grant);
      }
      await ticket(pool, 'A-1');
      await alsRolle('tickets_agent', async (client) => {
        await client.query("UPDATE tickets.ticket SET titel = 'neu' WHERE id = 'jira-a-1'");
        await client.query("INSERT INTO tickets.ticket (id, quelle, schluessel, titel, status) VALUES ('jira-a-2', 'jira', 'A-2', 'x', 'Zu erledigen')");
        await expect(client.query('DELETE FROM tickets.ticket')).rejects.toThrow(/permission denied/);
      });
      for (const sql of ['SELECT id FROM cockpit."user"', 'UPDATE cockpit.auftrag SET angenommen_am = now()', 'CREATE TABLE cockpit.fremd (x int)', 'CREATE TABLE tickets.fremd (x int)']) {
        await alsRolle('tickets_agent', async (client) => {
          await expect(client.query(sql)).rejects.toThrow(/permission denied/);
        });
      }
    });

    it('Tickets und Buchführung werden nie gelöscht, nur markiert', async () => {
      await ticket(pool, 'A-1');
      await expect(pool.query('DELETE FROM tickets.ticket')).rejects.toThrow(/nie_loeschen/);
      await expect(pool.query('DELETE FROM tickets._migration')).rejects.toThrow(/nie_loeschen/);
      await expect(pool.query('UPDATE tickets.ticket SET geloescht_am = now()')).rejects.toThrow(/ticket_loeschmarke_vollstaendig/);
    });

    it('verlangt die id aus Quelle und Schlüssel und eine bekannte Statuskategorie', async () => {
      const einfuegen = (id: string, kategorie: string): Promise<unknown> =>
        pool.query("INSERT INTO tickets.ticket (id, quelle, schluessel, titel, status, status_kategorie) VALUES ($1, 'jira', 'A-1', 'x', 'y', $2)", [id, kategorie]);
      await expect(einfuegen('jira-A-1', 'offen')).rejects.toThrow(/ticket_id_form/);
      await expect(einfuegen('jira-a-2', 'offen')).rejects.toThrow(/ticket_id_form/);
      await expect(einfuegen('jira-a-1', 'done')).rejects.toThrow(/ticket_kategorie_bekannt/);
    });
  });

  describe('Demo-Daten', () => {
    it('lassen sich einspielen und zeigen alle drei Stände und „Weitere“', async () => {
      await pool.query(readFileSync(DEMO_DATEI, 'utf8'));
      expect(new Set((await zeilen()).map((zeile) => zeile.status))).toEqual(new Set(['rot', 'gelb', 'gruen']));
      expect((await jeStatus()).map(([titel]) => titel)).toContain('Weitere');
    });
  });
});

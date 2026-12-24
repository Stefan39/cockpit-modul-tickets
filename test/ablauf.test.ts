/**
 * Die ganze Vorlage gegen eine echte PostgreSQL (mit den Rechten der Agentenrolle aus dem Handbuch), die Agenten-API des
 * Kerns und ein nachgestelltes Jira: Abgleich, Störungen, Aufträge und jede Stelle, an der ein Lauf abbrechen kann.
 *
 * Läuft nur mit `TEST_DATABASE_URL` (Name endet auf `_test`).
 */
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { cliAusfuehren } from '@stefan39/cockpit/cli/befehle';
import { apiTokenAnlegen } from '@stefan39/cockpit/intern/token-speicher';
import { buildApp } from '@stefan39/cockpit/server/app';
import { testDatenbankUrl } from '@stefan39/cockpit/testen/testdatenbank';
import { MANIFEST_DATEI, rolleAnlegen, ticket, ticketsNeuEinspielen } from './hilfen.js';
import { Absturz, ausfuehren, type Anfrage, type Antwort, type Workflow } from './n8n.js';
import { VORLAGE_DATEI } from '../scripts/vorlage-bauen.mjs';

const ROLLE = 'tickets_agent';
const SEITE = 'https://beispiel.invalid.atlassian.net';

interface JiraTicket {
  readonly key: string;
  readonly labels: string[];
  readonly summary: string;
}

/** Jira, soweit der Workflow es nutzt: `GET /search/jql` in Seiten und `POST /issue`. */
class Jira {
  tickets: JiraTicket[] = [];
  /** Angelegte Tickets, die der Suchindex noch nicht liefert. */
  unsichtbar = new Set<string>();
  seitenGroesse = 2;
  angelegt: Record<string, unknown>[] = [];
  anfragen: string[] = [];
  /** Antwortet statt Jira; `undefined`: normal weiter. */
  stoerung: (anfrage: Anfrage, anzahl: number) => Antwort | 'netz' | 'antwort-verloren' | undefined = () => undefined;
  private nummer = 0;

  offen(...schluessel: string[]): void {
    this.tickets.push(...schluessel.map((key) => ({ key, labels: [], summary: `Titel ${key}` })));
  }

  antworten(anfrage: Anfrage): Antwort {
    const pfad = anfrage.url.pathname.replace('/ex/jira/cloud-test/rest/api/3', '');
    this.anfragen.push(`${anfrage.methode} ${pfad}`);
    const gestoert = this.stoerung(anfrage, this.anfragen.length);
    if (gestoert === 'netz') throw new Error('ECONNRESET');
    if (gestoert !== undefined && gestoert !== 'antwort-verloren') return gestoert;
    if (anfrage.methode === 'POST') {
      const rumpf = JSON.parse(anfrage.rumpf ?? '') as { fields: { labels: string[]; summary: string } };
      this.angelegt.push(rumpf);
      this.nummer += 1;
      const key = `DEMO-${String(100 + this.nummer)}`;
      this.tickets.push({ key, labels: rumpf.fields.labels, summary: rumpf.fields.summary });
      if (gestoert === 'antwort-verloren') throw new Error('Zeitüberschreitung');
      return { statusCode: 201, headers: {}, body: { id: String(this.nummer), key } };
    }
    const jql = anfrage.url.searchParams.get('jql') ?? '';
    const label = /^labels = "([^"]+)"/.exec(jql)?.[1];
    const treffer = this.tickets.filter((t) => !this.unsichtbar.has(t.key) && (label === undefined || t.labels.includes(label)));
    const ab = Number(anfrage.url.searchParams.get('nextPageToken') ?? '0');
    const bis = ab + this.seitenGroesse;
    const issues = treffer.slice(ab, bis).map((t) => ({
      id: '1',
      key: t.key,
      fields: { summary: t.summary, project: { name: 'Demo' }, issuetype: { name: 'Task' }, status: { name: 'To Do', statusCategory: { key: 'new' } }, created: '2026-12-01T10:00:00.000+0100' },
    }));
    return { statusCode: 200, headers: {}, body: { issues, ...(bis < treffer.length ? { nextPageToken: String(bis) } : {}) } };
  }
}

describe.skipIf(!testDatenbankUrl)('Ablauf der Vorlage (echte Datenbank, Agenten-API des Kerns)', () => {
  let pool: pg.Pool;
  let agent: pg.Pool;
  let app: ReturnType<typeof buildApp>;
  let token: string;
  let jira: Jira;
  let lauf = 0;
  let cockpit: (anfrage: Anfrage) => Antwort | 'netz' | undefined;
  /** Lässt eine Anweisung an die Datenbank scheitern. */
  let sqlStoerung: (query: string, parameter: string[]) => boolean;
  let einstellungen: Record<string, string>;
  let wirftGanz: string | undefined;
  /** Anlege-Aufrufe, vor denen kein frischer Merker in der Datenbank stand. */
  let ohneMerker: number;
  const workflow = JSON.parse(readFileSync(VORLAGE_DATEI, 'utf8')) as Workflow;

  async function http(anfrage: Anfrage): Promise<Antwort> {
    if (anfrage.url.host === 'api.atlassian.com') {
      if (anfrage.methode === 'POST') {
        const nummer = /-auftrag-(\d+)/.exec(anfrage.rumpf ?? '')?.[1];
        const merker = await pool.query("SELECT 1 FROM tickets.auftrag WHERE auftrag_id = $1 AND wartet_seit > now() - interval '1 minute'", [nummer]);
        if (merker.rowCount !== 1) ohneMerker += 1;
      }
      const antwort = jira.antworten(anfrage);
      await verzoegern();
      return antwort;
    }
    const gestoert = cockpit(anfrage);
    if (gestoert === 'netz') throw new Error('ECONNRESET');
    if (gestoert !== undefined) return gestoert;
    const antwort = await app.inject({
      method: anfrage.methode as 'GET' | 'POST',
      url: `${anfrage.url.pathname}${anfrage.url.search}`,
      headers: { authorization: `Bearer ${token}`, ...(anfrage.rumpf === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(anfrage.rumpf === undefined ? {} : { payload: anfrage.rumpf }),
    });
    return { statusCode: antwort.statusCode, headers: {}, body: antwort.json<unknown>() };
  }

  /** Die Vorlage mit ausgefüllten Einstellungen. */
  function ausgefuellt(): Workflow {
    const kopie = structuredClone(workflow);
    const felder = kopie.nodes.find((k) => k.name === 'Einstellungen')?.parameters.assignments as { assignments: { name: string; value: string }[] };
    for (const feld of felder.assignments) feld.value = einstellungen[feld.name] ?? feld.value;
    return kopie;
  }

  /** Lässt eine Antwort erst zu, wenn diese Arbeit fertig ist. */
  let verzoegern: () => Promise<unknown> | undefined;

  async function laufen(absturzNach?: string): Promise<Set<string>> {
    lauf += 1;
    return ausfuehren(ausgefuellt(), {
      http,
      sql: async (query, parameter) => {
        if (sqlStoerung(query, parameter)) throw new Error('Datenbank');
        return (await agent.query<Record<string, unknown>>(query, parameter)).rows;
      },
      lauf: String(lauf),
      wirftGanz,
      ...(absturzNach === undefined ? {} : { absturzNach }),
    });
  }

  /** Lauf, der an dieser Stelle abstürzt; die Sperre läuft danach ab. */
  async function abbrechen(nach: string): Promise<void> {
    await expect(laufen(nach)).rejects.toBeInstanceOf(Absturz);
    await pool.query('UPDATE tickets.sperre SET bis = now()');
  }

  /** Die Wartezeit nach dem letzten Versuch ist um. */
  const warten = (): Promise<unknown> => pool.query("UPDATE tickets.auftrag SET wartet_seit = now() - interval '11 minutes'");

  async function auftrag(vorgang = 'idee-42', titel = 'Suche verbessern'): Promise<string> {
    const ergebnis = await pool.query<{ id: string }>(
      `INSERT INTO cockpit.auftrag (von_modul, vorgang_id, kennung, an_modul, faehigkeit, inhalt, domains, beauftragt_von)
       VALUES ('wissen', $1, 'ticket', 'tickets', 'ticket', $2::jsonb, '{atlassian.net}', 'konto-ablauf') RETURNING id::text AS id`,
      [vorgang, JSON.stringify({ titel, beschreibung: null })],
    );
    return ergebnis.rows[0]?.id ?? '';
  }

  async function stand(id: string): Promise<{ angenommen: boolean; schluessel: string | null; url: string | null }> {
    const ergebnis = await pool.query<{ angenommen: boolean; schluessel: string | null; url: string | null }>(
      'SELECT angenommen_am IS NOT NULL AS angenommen, ergebnis_schluessel AS schluessel, ergebnis_url AS url FROM cockpit.auftrag WHERE id = $1',
      [id],
    );
    return ergebnis.rows[0] ?? { angenommen: false, schluessel: null, url: null };
  }

  async function bestand(): Promise<[string, string][]> {
    const ergebnis = await pool.query<{ schluessel: string; status_kategorie: string }>('SELECT schluessel, status_kategorie FROM tickets.ticket ORDER BY schluessel');
    return ergebnis.rows.map((z) => [z.schluessel, z.status_kategorie]);
  }

  async function ereignisse(): Promise<{ schluessel: string; daten: Record<string, unknown> }[]> {
    return (await pool.query<{ schluessel: string; daten: Record<string, unknown> }>("SELECT schluessel, daten FROM cockpit.ereignis WHERE schluessel LIKE 'tickets.%' AND id > $1 ORDER BY id", [marke])).rows;
  }
  let marke = '0';

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: testDatenbankUrl });
    await rolleAnlegen(pool, 'cockpit');
    await rolleAnlegen(pool, ROLLE);
    await pool.query('GRANT USAGE ON SCHEMA cockpit TO cockpit');
    agent = new pg.Pool({ connectionString: testDatenbankUrl, options: `-c role=${ROLLE}` });
    await pool.query(`INSERT INTO cockpit."user" (id, name, email, "emailVerified", rolle) VALUES ('konto-ablauf', 'Erika Beispiel', 'ablauf@demo.invalid', true, 'betriebs_admin') ON CONFLICT (id) DO NOTHING`);
    app = buildApp({ nodeEnv: 'test' }, { pool });
    await app.ready();
    token = (await apiTokenAnlegen(pool, { name: `tickets-sync-${String(process.pid)}`, scopes: ['vorgang_lesen', 'modul_schreiben'] })).token;
  });

  beforeEach(async () => {
    await ticketsNeuEinspielen(pool);
    const handbuch = readFileSync('docs/handbuch/betreuer/tickets.md', 'utf8');
    for (const grant of handbuch.split('\n').filter((z) => z.startsWith('GRANT ') && z.includes(`TO ${ROLLE};`))) {
      await pool.query(grant);
    }
    // Aufträge früherer Tests: nur in der Testdatenbank und nur so zu entfernen (die Tabelle lehnt Löschen ab).
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL session_replication_role = replica');
      await client.query('DELETE FROM cockpit.auftrag');
      await client.query('COMMIT');
    } finally {
      client.release();
    }
    lauf += 1;
    const code = await cliAusfuehren(['modul-einspielen', '--herkunft', `ablauf@${String(process.pid)}-${String(lauf)}:cockpit-modul.yaml`], {
      pool,
      basisUrl: 'https://cockpit.example',
      ausgabe: () => undefined,
      fehlerausgabe: () => undefined,
      eingabeLesen: () => Promise.resolve(readFileSync(MANIFEST_DATEI, 'utf8')),
    });
    expect(code).toBe(0);
    marke = (await pool.query<{ id: string }>('SELECT coalesce(max(id), 0)::text AS id FROM cockpit.ereignis')).rows[0]?.id ?? '0';
    jira = new Jira();
    cockpit = () => undefined;
    sqlStoerung = () => false;
    einstellungen = {
      cloudId: 'cloud-test',
      jiraSeite: SEITE,
      leseProjekte: 'DEMO',
      zielProjekt: 'DEMO',
      vorgangstyp: 'Task',
      cockpitUrl: 'https://cockpit.example',
      instanz: 'beispiel',
    };
    wirftGanz = undefined;
    verzoegern = () => undefined;
    ohneMerker = 0;
  });

  afterAll(async () => {
    await app.close();
    await agent.end();
    await pool.end();
  });

  describe('Abgleich', () => {
    it('liest alle Seiten, schreibt Tickets, markiert Verschwundenes erledigt und holt Wiedergekehrtes zurück', async () => {
      jira.offen('A-1', 'A-2', 'A-3', 'A-4', 'A-5');
      await laufen();
      expect(await bestand()).toEqual(['A-1', 'A-2', 'A-3', 'A-4', 'A-5'].map((s) => [s, 'offen']));
      expect(jira.anfragen).toEqual(['GET /search/jql', 'GET /search/jql', 'GET /search/jql']);
      const [a1] = jira.tickets.splice(0, 1);
      await laufen();
      expect((await bestand())[0]).toEqual(['A-1', 'erledigt']);
      jira.tickets.push(a1 as JiraTicket);
      await laufen();
      expect((await bestand())[0]).toEqual(['A-1', 'offen']);
      expect(await ereignisse()).toEqual([]);
    });

    it.each<[string, Jira['stoerung'], string]>([
      ['429 auf der zweiten Seite', (_, n) => (n === 2 ? { statusCode: 429, headers: {}, body: { geheim: 'roh' } } : undefined), 'HTTP 429'],
      ['401', () => ({ statusCode: 401, headers: {}, body: {} }), 'HTTP 401'],
      ['Netzfehler', () => 'netz', 'keine Antwort'],
    ])('Review Focus 3: %s → nichts erledigt, eine Störung je Tag, Lauf gescheitert', async (_, stoerung, grund) => {
      for (const s of ['A-1', 'A-2', 'A-9']) await ticket(pool, s);
      await pool.query("UPDATE tickets.ticket SET erstellt_am = now() - interval '1 day'");
      jira.offen('A-1', 'A-2', 'A-3');
      jira.stoerung = stoerung;
      await expect(laufen()).rejects.toThrow(grund);
      expect((await bestand()).filter(([, k]) => k === 'erledigt')).toEqual([]);
      jira.anfragen = [];
      await expect(laufen()).rejects.toThrow(grund);
      expect(await ereignisse()).toEqual([{ schluessel: 'tickets.abgleich-gestoert', daten: { titel: `Störung: Lesen aus Jira (${grund})` } }]);
    });

    it('keine Treffer bei offenem Bestand: Störung statt alles erledigt', async () => {
      await ticket(pool, 'A-1');
      await pool.query("UPDATE tickets.ticket SET erstellt_am = now() - interval '1 day'");
      await expect(laufen()).rejects.toThrow('keine Treffer bei offenem Bestand');
      expect(await bestand()).toEqual([['A-1', 'offen']]);
    });

    it.each<[string, Record<string, unknown>]>([
      ['isLast false ohne nextPageToken', { isLast: false }],
      ['Warnungen', { warnings: ['Projekt unbekannt'] }],
    ])('gekürzte Antwort (%s): nichts erledigt; die Label-Suche legt dann nie an', async (_, zusatz) => {
      await ticket(pool, 'A-1');
      await pool.query("UPDATE tickets.ticket SET erstellt_am = now() - interval '1 day'");
      await auftrag();
      jira.stoerung = (a) => (a.methode === 'GET' ? { statusCode: 200, headers: {}, body: { issues: [], ...zusatz } } : undefined);
      await expect(laufen()).rejects.toThrow('tickets-sync gestört');
      await warten();
      await expect(laufen()).rejects.toThrow('tickets-sync gestört');
      expect(await bestand()).toEqual([['A-1', 'offen']]);
      expect(jira.angelegt).toHaveLength(0);
    });

    it.each<[string, Antwort, string]>([
      ['Label-Suche 200 ohne issues', { statusCode: 200, headers: {}, body: {} }, 'Suche nach dem Ticket eines Auftrags (HTTP 200)'],
      ['Anlegen 201 ohne Schlüssel', { statusCode: 201, headers: {}, body: {} }, 'Anlegen in Jira (HTTP 201)'],
    ])('%s ist eine Störung', async (name, antwort, grund) => {
      await auftrag();
      const trifft = (a: Anfrage): boolean => (name.startsWith('Label') ? a.knoten === 'Label suchen' : a.methode === 'POST');
      jira.stoerung = (a) => (trifft(a) ? antwort : undefined);
      await expect(laufen()).rejects.toThrow(grund);
    });

    it('scheitert die Meldung der Störung, holt der nächste Lauf sie nach', async () => {
      jira.stoerung = () => ({ statusCode: 401, headers: {}, body: {} });
      cockpit = (a) => (a.knoten === 'Störung melden' ? 'netz' : undefined);
      await expect(laufen()).rejects.toThrow('HTTP 401');
      cockpit = () => undefined;
      await expect(laufen()).rejects.toThrow('HTTP 401');
      expect(await ereignisse()).toHaveLength(1);
    });
  });

  describe('Einstellungen', () => {
    it.each(['cloudId', 'jiraSeite', 'leseProjekte', 'zielProjekt', 'vorgangstyp', 'cockpitUrl', 'instanz'])('Platzhalter in %s: der Lauf bricht vor jeder Sperre und Anfrage ab', async (feld) => {
      einstellungen[feld] = `<${feld}>`;
      await expect(laufen()).rejects.toThrow('Einstellungen ausfüllen');
      expect(jira.anfragen).toEqual([]);
      expect((await pool.query('SELECT 1 FROM tickets.sperre')).rowCount).toBe(0);
    });
  });

  describe('Sperre', () => {
    it('während ein Lauf läuft, tut ein zweiter nichts; nach einem Absturz gibt die Frist sie frei', async () => {
      jira.offen('A-1');
      await expect(laufen('Jira lesen')).rejects.toBeInstanceOf(Absturz);
      jira.anfragen = [];
      expect(await laufen()).not.toContain('Jira lesen');
      expect(jira.anfragen).toEqual([]);
      await pool.query("UPDATE tickets.sperre SET bis = now() - interval '1 second'");
      expect(await laufen()).toContain('Tickets schreiben');
      expect(await laufen()).toContain('Tickets schreiben');
    });
  });

  describe('Postgres-Knoten scheitert als Ganzes', () => {
    /** Diese laufen weiter (n8n reicht die Eingabe durch): die Störung muss im Cockpit ankommen. */
    const WEITER = ['Merker lesen', 'Merker schreiben', 'Schlüssel merken', 'Ticket eintragen', 'Ablehnung prüfen', 'Ablehnung vermerken'];
    /** Diese beenden den Lauf: er steht in n8n als gescheitert. */
    const ENDE = ['Sperre nehmen', 'Bestand lesen', 'Tickets schreiben', 'Reihenfolge lesen', 'Sperre freigeben', 'Störung prüfen', 'Störung vermerken'];

    it('die Liste nennt alle Postgres-Knoten', () => {
      expect(workflow.nodes.filter((k) => k.type.endsWith('postgres')).map((k) => k.name).sort()).toEqual([...WEITER, ...ENDE].sort());
    });

    it.each([...WEITER, ...ENDE])('„%s“: nie ein Anlegen ohne Merker, nie falsches erledigt, der Lauf ist gestört', async (name) => {
      await ticket(pool, 'A-1');
      await pool.query("UPDATE tickets.ticket SET erstellt_am = now() - interval '1 day'");
      jira.offen('A-1');
      await auftrag('idee-1', 'Gut');
      await auftrag('idee-2', 'Abgelehnt');
      // Störung prüfen und vermerken laufen nur bei einer Störung.
      const lesenGestoert = name.startsWith('Störung');
      jira.stoerung = (a) => {
        if (a.methode === 'POST' && a.rumpf?.includes('Abgelehnt') === true) return { statusCode: 400, headers: {}, body: {} };
        return lesenGestoert && a.knoten === 'Jira lesen' ? { statusCode: 429, headers: {}, body: {} } : undefined;
      };
      wirftGanz = name;
      await expect(laufen()).rejects.toThrow(WEITER.includes(name) ? 'Datenbank bei einem Auftrag' : /Datenbank: /);
      expect(ohneMerker).toBe(0);
      expect((await bestand()).filter(([, k]) => k === 'erledigt')).toEqual([]);
      if (WEITER.includes(name)) expect((await ereignisse()).map((e) => e.schluessel)).toContain('tickets.abgleich-gestoert');
      if (name === 'Merker lesen' || name === 'Merker schreiben') expect(jira.angelegt).toHaveLength(0);
    });

    it('„Schlüssel merken“: die Rückmeldung nimmt den Schlüssel von Jira', async () => {
      const id = await auftrag();
      wirftGanz = 'Schlüssel merken';
      await expect(laufen()).rejects.toThrow('Datenbank bei einem Auftrag');
      expect((await stand(id)).schluessel).toBe('DEMO-101');
    });
  });

  describe('Sperre verloren', () => {
    /** Ein anderer Lauf übernimmt die Sperre, während dieser noch läuft. */
    const uebernehmen = (): Promise<unknown> => pool.query("UPDATE tickets.sperre SET inhaber = 'anderer', bis = now() + interval '15 minutes'");

    it('dann wird nichts erledigt und nichts angelegt', async () => {
      await ticket(pool, 'A-1');
      await ticket(pool, 'A-2');
      await pool.query("UPDATE tickets.ticket SET erstellt_am = now() - interval '1 day'");
      jira.offen('A-1');
      await auftrag();
      let uebernommen: Promise<unknown> | undefined;
      jira.stoerung = () => {
        uebernommen ??= uebernehmen();
        return undefined;
      };
      verzoegern = () => uebernommen;
      await expect(laufen()).rejects.toThrow('Datenbank bei einem Auftrag');
      expect((await bestand()).filter(([, k]) => k === 'erledigt')).toEqual([]);
      expect(jira.angelegt).toHaveLength(0);
    });
  });

  describe('Obergrenze je Lauf', () => {
    it('höchstens 20 Aufträge; neue kommen vor alten abgelehnten dran, keiner bleibt liegen', async () => {
      for (let n = 1; n <= 25; n += 1) await auftrag(`alt-${String(n)}`, 'Abgelehnt');
      jira.stoerung = (a) => (a.methode === 'POST' && a.rumpf?.includes('Abgelehnt') === true ? { statusCode: 400, headers: {}, body: {} } : undefined);
      const versuche = (): number => jira.anfragen.filter((a) => a === 'POST /issue').length;
      await laufen();
      expect(versuche()).toBe(20);
      await laufen();
      expect(versuche()).toBe(25);
      const neu = await auftrag('neu', 'Gut');
      await warten();
      await laufen();
      expect(versuche()).toBe(45);
      expect((await stand(neu)).schluessel).toBe('DEMO-101');
    });
  });

  describe('Aufträge', () => {
    it('legt genau ein Ticket an, meldet Schlüssel und Link und trägt es sofort ein; Schonfrist gegen den Suchindex', async () => {
      const id = await auftrag();
      await laufen();
      expect(jira.angelegt).toHaveLength(1);
      expect(await stand(id)).toEqual({ angenommen: true, schluessel: 'DEMO-101', url: `${SEITE}/browse/DEMO-101` });
      expect(await bestand()).toEqual([['DEMO-101', 'offen']]);
      jira.unsichtbar.add('DEMO-101');
      await laufen();
      expect(await bestand()).toEqual([['DEMO-101', 'offen']]);
      expect(jira.angelegt).toHaveLength(1);
      expect(await ereignisse()).toEqual([]);
    });

    it.each(['Annehmen', 'Label suchen', 'Merker schreiben'])('Abbruch nach „%s“ (noch nichts angelegt): wartet, legt dann genau einmal an', async (nach) => {
      const id = await auftrag();
      await abbrechen(nach);
      expect(jira.angelegt).toHaveLength(0);
      await laufen();
      expect(jira.angelegt).toHaveLength(0);
      await warten();
      await laufen();
      expect(jira.angelegt).toHaveLength(1);
      expect((await stand(id)).schluessel).toBe('DEMO-101');
    });

    it.each(['Jira anlegen', 'Schlüssel merken'])('Review Focus 1: Abbruch nach „%s“ → kein zweites Ticket, Nachmeldung', async (nach) => {
      const id = await auftrag();
      await abbrechen(nach);
      expect((await stand(id)).schluessel).toBeNull();
      await laufen();
      expect(jira.angelegt).toHaveLength(1);
      expect((await stand(id)).schluessel).toBe('DEMO-101');
      expect(await bestand()).toEqual([['DEMO-101', 'offen']]);
    });

    it('Review Focus 1 mit nachlaufendem Suchindex: erst warten, dann am Label finden', async () => {
      const id = await auftrag();
      await abbrechen('Jira anlegen');
      jira.unsichtbar.add('DEMO-101');
      await laufen();
      await laufen();
      expect(jira.angelegt).toHaveLength(1);
      expect((await stand(id)).schluessel).toBeNull();
      jira.unsichtbar.clear();
      await warten();
      await laufen();
      expect(jira.angelegt).toHaveLength(1);
      expect((await stand(id)).schluessel).toBe('DEMO-101');
    });

    it('geht die Antwort auf das Anlegen verloren, entsteht auch nach alter Wartezeit nicht sofort ein zweites', async () => {
      const id = await auftrag();
      await abbrechen('Annehmen');
      await laufen();
      await warten();
      jira.stoerung = (a) => (a.methode === 'POST' ? 'antwort-verloren' : undefined);
      await expect(laufen()).rejects.toThrow('Anlegen in Jira (keine Antwort)');
      jira.stoerung = () => undefined;
      jira.unsichtbar.add('DEMO-101');
      await laufen();
      expect(jira.angelegt).toHaveLength(1);
      jira.unsichtbar.clear();
      await laufen();
      expect((await stand(id)).schluessel).toBe('DEMO-101');
      expect(jira.angelegt).toHaveLength(1);
    });

    it('Abbruch nach der Rückmeldung: der Abgleich bringt das Ticket, es entsteht kein zweites', async () => {
      await auftrag();
      await abbrechen('Angelegtes melden');
      await laufen();
      expect(jira.angelegt).toHaveLength(1);
      expect(await bestand()).toEqual([['DEMO-101', 'offen']]);
    });

    it('scheitert die Rückmeldung, wird ohne Suchindex nachgemeldet, auch bei Störung im Leseteil', async () => {
      const id = await auftrag();
      cockpit = (a) => (a.knoten === 'Angelegtes melden' ? 'netz' : undefined);
      await expect(laufen()).rejects.toThrow('Rückmeldung an das Cockpit');
      cockpit = () => undefined;
      jira.unsichtbar.add('DEMO-101');
      jira.stoerung = () => ({ statusCode: 429, headers: {}, body: {} });
      await expect(laufen()).rejects.toThrow('HTTP 429');
      expect((await stand(id)).schluessel).toBe('DEMO-101');
      expect(jira.angelegt).toHaveLength(1);
    });

    it('scheitert die Suche nach dem Label, wird nie angelegt', async () => {
      await auftrag();
      jira.stoerung = (a) => (a.url.searchParams.get('jql')?.startsWith('labels') === true ? { statusCode: 503, headers: {}, body: {} } : undefined);
      await expect(laufen()).rejects.toThrow('HTTP 503');
      await warten();
      await expect(laufen()).rejects.toThrow('HTTP 503');
      expect(jira.angelegt).toHaveLength(0);
    });

    it('lehnt Jira ab, bleibt der Auftrag angenommen, die Meldung kommt je Auftrag einmal am Tag, andere laufen weiter', async () => {
      const abgelehnt = await auftrag('idee-1', 'Abgelehnt');
      const gut = await auftrag('idee-2', 'Gut');
      jira.stoerung = (a) => (a.methode === 'POST' && a.rumpf?.includes('Abgelehnt') === true ? { statusCode: 400, headers: {}, body: { errorMessages: ['rohe Antwort'] } } : undefined);
      await laufen();
      expect(await stand(abgelehnt)).toMatchObject({ angenommen: true, schluessel: null });
      expect((await stand(gut)).schluessel).toBe('DEMO-101');
      await warten();
      await laufen();
      expect(await ereignisse()).toEqual([
        { schluessel: 'tickets.auftrag-gescheitert', daten: { titel: `Jira hat das Ticket zu Auftrag ${abgelehnt} abgelehnt (HTTP 400)`, auftrag: abgelehnt } },
      ]);
      await pool.query('UPDATE tickets.auftrag SET gemeldet_am = gemeldet_am - 1');
      await warten();
      await laufen();
      expect(await ereignisse()).toHaveLength(2);
      jira.stoerung = () => undefined;
      await warten();
      await laufen();
      expect((await stand(abgelehnt)).schluessel).toBe('DEMO-102');
    });

    it('ein Datenbankfehler bei einem Auftrag hält die anderen nicht auf und ist eine Störung', async () => {
      const kaputt = await auftrag('idee-1', 'Erster');
      const gut = await auftrag('idee-2', 'Zweiter');
      sqlStoerung = (query, parameter) => query.includes('LEFT JOIN tickets.auftrag') && parameter[0] === kaputt;
      await expect(laufen()).rejects.toThrow('Datenbank bei einem Auftrag');
      expect((await stand(gut)).schluessel).toBe('DEMO-101');
      expect((await stand(kaputt)).schluessel).toBeNull();
      expect(jira.angelegt).toHaveLength(1);
    });

    it('zurückgezogen zwischen Abholen und Annehmen (409): nichts anlegen', async () => {
      const id = await auftrag();
      cockpit = (a) => (a.knoten === 'Annehmen' ? { statusCode: 409, headers: {}, body: { fehler: 'zurueckgezogen' } } : undefined);
      await laufen();
      expect(jira.anfragen.filter((a) => a.startsWith('POST'))).toEqual([]);
      expect((await stand(id)).angenommen).toBe(false);
    });
  });
});

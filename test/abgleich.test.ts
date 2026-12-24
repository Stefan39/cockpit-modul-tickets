/** Die Logik der n8n-Vorlage (`vorlagen/tickets.js`), ohne Datenbank und ohne Netz. */
import { describe, expect, it } from 'vitest';
import {
  abgleichPlanen,
  auftraegeAuswaehlen,
  ausJira,
  auftragLabel,
  auftragNachJira,
  auftragSchritt,
  einstellungenAusCockpit,
  istAblehnung,
  jqlBauen,
  labelJql,
  projekteAus,
  seitenLesen,
} from '../vorlagen/tickets.js';
import type { BestandZeile, Einstellungen, Ticket } from '../vorlagen/tickets.js';

const E: Einstellungen = {
  cloudId: 'cloud-test',
  jiraSeite: 'https://beispiel.invalid.atlassian.net',
  leseProjekte: 'DEMO',
  zielProjekt: 'DEMO',
  vorgangstyp: 'Task',
  cockpitUrl: 'https://cockpit.example',
  instanz: 'beispiel',
};
const JETZT = '2026-12-24T12:00:00.000Z';

function issue(schluessel: string, felder: Record<string, unknown> = {}): unknown {
  return {
    id: '10001',
    key: schluessel,
    fields: {
      summary: `Titel ${schluessel}`,
      project: { key: 'DEMO', name: 'Demo' },
      issuetype: { name: 'Aufgabe' },
      status: { name: 'Zu erledigen', statusCategory: { key: 'new' } },
      priority: { name: 'Mittel' },
      assignee: { displayName: 'Erika Beispiel', emailAddress: 'erika.beispiel@demo.invalid' },
      duedate: '2027-01-05',
      created: '2026-12-01T10:00:00.000+0100',
      updated: '2026-12-02T10:00:00.000+0100',
      ...felder,
    },
  };
}

const zeile = (schluessel: string, mehr: Partial<BestandZeile> = {}): BestandZeile => ({
  id: `jira-${schluessel.toLowerCase()}`,
  quelle: 'jira',
  status_kategorie: 'offen',
  geloescht_am: null,
  erstellt_am: '2026-12-01T00:00:00.000Z',
  ...mehr,
});

const gelesen = (...schluessel: string[]): Ticket[] => schluessel.map((s) => ausJira(issue(s), E)).filter((t) => t !== null);

describe('jqlBauen', () => {
  it('liest offene Tickets der Projekte, mit maskierten Namen', () => {
    expect(jqlBauen({ projekte: ['DEMO', 'Team "Blau" \\ 2'] })).toBe('project in ("DEMO", "Team \\"Blau\\" \\\\ 2") AND statusCategory != Done ORDER BY created ASC');
  });

  it('nimmt seit als Untergrenze der Änderung (in UTC)', () => {
    expect(jqlBauen({ projekte: ['DEMO'], seit: '2026-12-24T12:34:56.000Z' })).toContain('AND updated >= "2026-12-24 12:34" ORDER BY');
  });

  it('ohne Projekt keine Suche (sie wäre unbegrenzt)', () => {
    expect(() => jqlBauen({ projekte: [] })).toThrow(/Projekt/);
  });

  it('projekteAus: getrennt durch Komma, das Zielprojekt immer dabei', () => {
    expect(projekteAus(' SHOP , INT,, ', 'DEMO')).toEqual(['SHOP', 'INT', 'DEMO']);
    expect(projekteAus('DEMO', 'DEMO')).toEqual(['DEMO']);
  });

  it('projekteAus: Kleinschreibung und Doppelte werden ein Schlüssel, leere Einträge fallen weg', () => {
    expect(projekteAus('shop , Shop,SHOP,, ,int', ' demo ')).toEqual(['SHOP', 'INT', 'DEMO']);
    expect(projekteAus(' , ,', 'demo')).toEqual(['DEMO']);
  });

  it('Anführungszeichen in den Werten bleiben Teil des Projektnamens', () => {
    expect(jqlBauen({ projekte: projekteAus('a") OR project = "x,b\\', 'demo') })).toBe(
      'project in ("A\\") OR PROJECT = \\"X", "B\\\\", "DEMO") AND statusCategory != Done ORDER BY created ASC',
    );
  });

  it('labelJql sucht genau das Label', () => {
    expect(labelJql('cockpit-beispiel-auftrag-7')).toBe('labels = "cockpit-beispiel-auftrag-7" ORDER BY created ASC');
  });
});

describe('ausJira', () => {
  it('übernimmt alle Felder', () => {
    expect(ausJira(issue('DEMO-1', { status: { name: 'Im Review', statusCategory: { key: 'indeterminate' } } }), E)).toEqual({
      id: 'jira-demo-1',
      quelle: 'jira',
      schluessel: 'DEMO-1',
      titel: 'Titel DEMO-1',
      projekt: 'Demo',
      typ: 'Aufgabe',
      status: 'Im Review',
      status_kategorie: 'in_arbeit',
      prioritaet: 'Mittel',
      zustaendig_name: 'Erika Beispiel',
      zustaendig_email: 'erika.beispiel@demo.invalid',
      faellig_am: '2027-01-05',
      url: 'https://beispiel.invalid.atlassian.net/browse/DEMO-1',
      erstellt_am: '2026-12-01T09:00:00.000Z',
      aktualisiert_am: '2026-12-02T09:00:00.000Z',
    });
  });

  it('Jira-Konto ohne E-Mail: Name ja, Adresse NULL', () => {
    expect(ausJira(issue('DEMO-1', { assignee: { displayName: 'Unbekannt' } }), E)).toMatchObject({ zustaendig_name: 'Unbekannt', zustaendig_email: null });
  });

  it('fehlende Werte sind NULL, nie leerer Text', () => {
    const t = ausJira(issue('DEMO-1', { assignee: null, priority: null, duedate: '', issuetype: { name: '' }, project: {} }), E);
    expect([t?.zustaendig_name, t?.zustaendig_email, t?.prioritaet, t?.faellig_am, t?.typ, t?.projekt]).toEqual([null, null, null, null, null, null]);
  });

  it('Steuerzeichen raus, Titel höchstens 500 Zeichen, ohne Titel ein Platzhalter', () => {
    expect(ausJira(issue('DEMO-1', { summary: 'a\u0000b\nc' }), E)?.titel).toBe('a b c');
    expect([...(ausJira(issue('DEMO-1', { summary: '😀'.repeat(600) }), E)?.titel ?? '')]).toHaveLength(500);
    expect(ausJira(issue('DEMO-1', { summary: '' }), E)?.titel).toBe('(ohne Titel)');
  });

  it('ohne brauchbaren Schlüssel oder Status kein Ticket', () => {
    expect(ausJira({ id: '1', fields: {} }, E)).toBeNull();
    expect(ausJira(issue('DEMO 1'), E)).toBeNull();
    expect(ausJira(issue('DEMO-1', { status: null }), E)).toBeNull();
  });
});

describe('seitenLesen (Review Focus 3)', () => {
  const seite = (schluessel: string[], weiter?: string): unknown => ({
    statusCode: 200,
    headers: {},
    body: { issues: schluessel.map((s) => issue(s)), ...(weiter === undefined ? {} : { nextPageToken: weiter }) },
  });

  it('isLast false mit nextPageToken und leere warnings sind in Ordnung', () => {
    const erste = { statusCode: 200, headers: {}, body: { issues: [], isLast: false, nextPageToken: 't', warnings: [] } };
    expect(seitenLesen([erste, seite([])]).vollstaendig).toBe(true);
  });

  it('alle Seiten bis ohne nextPageToken: vollständig', () => {
    const ergebnis = seitenLesen([seite(['A-1'], 't1'), seite(['A-2'])]);
    expect(ergebnis.vollstaendig).toBe(true);
    expect(ergebnis.issues).toHaveLength(2);
    expect(ergebnis.fehler).toBeNull();
  });

  it.each([
    ['429 auf der zweiten Seite', [seite(['A-1'], 't1'), { statusCode: 429, headers: {}, body: {} }], 'HTTP 429'],
    ['401', [{ statusCode: 401, headers: {}, body: { errorMessages: ['nein'] } }], 'HTTP 401'],
    ['Netzfehler', [{ error: { message: 'ECONNRESET' } }], 'keine Antwort'],
    ['Seiten abgebrochen', [seite(['A-1'], 't1')], 'nicht alle Seiten'],
    ['keine Antwort', [], 'keine Antwort'],
    ['isLast false ohne nextPageToken', [{ statusCode: 200, headers: {}, body: { issues: [], isLast: false } }], 'gekürzt'],
    ['Warnungen auf einer früheren Seite', [{ statusCode: 200, headers: {}, body: { issues: [], nextPageToken: 't', warnings: ['x'] } }, seite(['A-2'])], 'Warnung'],
    ['200 ohne issues', [{ statusCode: 200, headers: {}, body: {} }], 'HTTP 200'],
    ['200 als nicht angemeldet', [{ statusCode: 200, headers: { 'x-seraph-loginreason': 'AUTHENTICATED_FAILED' }, body: { issues: [] } }], 'nicht angemeldet'],
  ])('%s: unvollständig mit Grund', (_, seiten, grund) => {
    const ergebnis = seitenLesen(seiten);
    expect(ergebnis.vollstaendig).toBe(false);
    expect(ergebnis.fehler).toContain(grund);
  });
});

describe('abgleichPlanen', () => {
  const bestand = [zeile('A-1'), zeile('A-2'), zeile('A-3', { status_kategorie: 'erledigt' }), zeile('X-9', { quelle: 'demo', id: 'demo-x-9' })];

  it('ein nicht mehr geliefertes Ticket wird bei vollständigem Lauf erledigt, nur das der eigenen Quelle', () => {
    const plan = abgleichPlanen({ gelesen: gelesen('A-1'), vollstaendig: true, bestand, jetzt: JETZT });
    expect(plan.erledigt).toEqual(['jira-a-2']);
    expect(plan.upserts.map((t) => t.id)).toEqual(['jira-a-1']);
  });

  it('Review Focus 3: vollstaendig false → erledigt leer, Gelesenes wird trotzdem geschrieben', () => {
    const plan = abgleichPlanen({ gelesen: gelesen('A-1'), vollstaendig: false, bestand, jetzt: JETZT });
    expect(plan.erledigt).toEqual([]);
    expect(plan.upserts).toHaveLength(1);
  });

  it('markierte Zeilen bleiben unberührt; ein wieder gelieferter Schlüssel ist wieder offen', () => {
    expect(abgleichPlanen({ gelesen: [], vollstaendig: true, bestand: [zeile('A-1', { geloescht_am: JETZT })], jetzt: JETZT }).erledigt).toEqual([]);
    const plan = abgleichPlanen({ gelesen: gelesen('A-3'), vollstaendig: true, bestand: [zeile('A-3', { status_kategorie: 'erledigt' })], jetzt: JETZT });
    expect(plan.upserts[0]?.status_kategorie).toBe('offen');
  });

  it('Schonfrist: ein frisch angelegtes Ticket wird nicht erledigt, solange der Suchindex es nicht liefert', () => {
    const frisch = zeile('A-5', { erstellt_am: '2026-12-24T11:45:00.000Z' });
    const alt = zeile('A-6', { erstellt_am: '2026-12-24T11:00:00.000Z' });
    expect(abgleichPlanen({ gelesen: gelesen('A-1'), vollstaendig: true, bestand: [frisch, alt], jetzt: JETZT }).erledigt).toEqual(['jira-a-6']);
  });

  it('keine Treffer bei offenem Bestand: nichts erledigt, als leer gemeldet', () => {
    expect(abgleichPlanen({ gelesen: [], vollstaendig: true, bestand: [zeile('A-1')], jetzt: JETZT })).toEqual({ upserts: [], erledigt: [], leer: true });
    const frisch = zeile('A-5', { erstellt_am: '2026-12-24T11:45:00.000Z' });
    expect(abgleichPlanen({ gelesen: [], vollstaendig: true, bestand: [frisch], jetzt: JETZT }).leer).toBe(false);
  });

  it('dasselbe Ticket auf zwei Seiten wird einmal geschrieben', () => {
    expect(abgleichPlanen({ gelesen: gelesen('A-1', 'A-1'), vollstaendig: true, bestand: [], jetzt: JETZT }).upserts).toHaveLength(1);
  });
});

describe('Aufträge', () => {
  const auftrag = (mehr: Record<string, unknown> = {}) => ({
    id: '7',
    von_modul: 'wissen',
    vorgang_id: 'idee-42',
    faehigkeit: 'ticket',
    inhalt: { titel: 'Suche verbessern', beschreibung: '# Überschrift\n<script>x</script>\n\n**fett** {{ $json }}' },
    angenommen: false,
    ...mehr,
  });

  it('auftragLabel: je Instanz und Auftrag, ohne Leerzeichen', () => {
    expect(auftragLabel('beispiel', '7')).toBe('cockpit-beispiel-auftrag-7');
    expect(auftragLabel(' Mein Betrieb "1" ', '7')).toBe('cockpit-mein-betrieb-1-auftrag-7');
    expect(() => auftragLabel('  ', '7')).toThrow(/instanz/);
  });

  it('auftragNachJira: ADF mit reinem Text, niemand zugewiesen, ein Label', () => {
    expect(auftragNachJira(auftrag(), E)).toEqual({
      fields: {
        project: { key: 'DEMO' },
        issuetype: { name: 'Task' },
        summary: 'Suche verbessern',
        labels: ['cockpit-beispiel-auftrag-7'],
        description: {
          type: 'doc',
          version: 1,
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: '# Überschrift' }, { type: 'hardBreak' }, { type: 'text', text: '<script>x</script>' }],
            },
            { type: 'paragraph', content: [{ type: 'text', text: '**fett** {{ $json }}' }] },
            { type: 'paragraph', content: [{ type: 'text', text: 'Aus dem Cockpit, Idee idee-42' }] },
          ],
        },
      },
    });
  });

  it('auftragNachJira: ohne Beschreibung nur die Herkunft; andere Module nennen sich', () => {
    const rumpf = auftragNachJira(auftrag({ von_modul: 'post', inhalt: { titel: 'a\nb'.repeat(200), beschreibung: null } }), E);
    expect(rumpf.fields.description.content).toEqual([{ type: 'paragraph', content: [{ type: 'text', text: 'Aus dem Cockpit, post idee-42' }] }]);
    expect(rumpf.fields.summary).toHaveLength(255);
    expect(rumpf.fields.summary).not.toContain('\n');
  });

  const jetzt = JETZT;
  const vor = (minuten: number): string => new Date(Date.parse(JETZT) - minuten * 60_000).toISOString();

  it.each([
    ['gefunden: melden', { angenommen: false, gefunden: 'DEMO-1', wartetSeit: null }, 'melden'],
    ['gefunden, schon angenommen: melden', { angenommen: true, gefunden: 'DEMO-1', wartetSeit: vor(0) }, 'melden'],
    ['neu und nicht gefunden: anlegen', { angenommen: false, gefunden: null, wartetSeit: null }, 'anlegen'],
    ['schon angenommen, erstmals nicht gefunden: warten', { angenommen: true, gefunden: null, wartetSeit: null }, 'warten'],
    ['Wartezeit läuft: warten', { angenommen: true, gefunden: null, wartetSeit: vor(9) }, 'warten'],
    ['Wartezeit um: anlegen', { angenommen: true, gefunden: null, wartetSeit: vor(10) }, 'anlegen'],
    ['Suche gescheitert: nie anlegen', { angenommen: false, gefunden: undefined, wartetSeit: null }, 'warten'],
    ['Suche gescheitert nach langer Wartezeit: nie anlegen', { angenommen: true, gefunden: undefined, wartetSeit: vor(600) }, 'warten'],
  ])('auftragSchritt – %s', (_, fall, schritt) => {
    expect(auftragSchritt({ auftrag: auftrag({ angenommen: fall.angenommen }), gefunden: fall.gefunden, wartetSeit: fall.wartetSeit, jetzt })).toBe(schritt);
  });

  it('auftraegeAuswaehlen: höchstens 20, nie bearbeitete zuerst, dann die am längsten liegenden', () => {
    const alle = Array.from({ length: 30 }, (_, n) => ({ id: String(n + 1) }));
    const bearbeitet = Object.fromEntries(alle.slice(0, 25).map((a) => [a.id, vor(100 - Number(a.id))]));
    expect(auftraegeAuswaehlen(alle, bearbeitet).map((a) => a.id)).toEqual(['26', '27', '28', '29', '30', ...alle.slice(0, 15).map((a) => a.id)]);
  });

  it('istAblehnung: nur endgültige Antworten von Jira', () => {
    expect([400, 403, 404, 422].every(istAblehnung)).toBe(true);
    expect([201, 401, 429, 500, undefined].some(istAblehnung)).toBe(false);
  });
});

describe('einstellungenAusCockpit', () => {
  const LOKAL = { cloudId: E.cloudId, jiraSeite: E.jiraSeite, cockpitUrl: E.cockpitUrl, instanz: E.instanz };
  const WERTE = { ticketsystem: 'atlassian.net', 'lese-projekte': ' shop , int ', 'ziel-projekt': ' demo ', vorgangstyp: ' Task ' };
  const antwort = (statusCode: number, body: unknown) => einstellungenAusCockpit({ statusCode, body }, LOKAL);

  it('vereint die Einstellungen der Vorlage mit denen aus dem Cockpit', () => {
    expect(antwort(200, { werte: WERTE, fehlend: [] })).toEqual({
      einstellungen: { ...LOKAL, leseProjekte: ' shop , int ', zielProjekt: 'DEMO', vorgangstyp: 'Task' },
    });
  });

  it('fehlende Pflichtfelder: mit ihren Namen aus dem Cockpit, im Titel höchstens 120 Zeichen', () => {
    const ergebnis = antwort(200, { werte: {}, fehlend: ['ticketsystem', 'lese-projekte', 'ziel-projekt', 'vorgangstyp'] });
    const namen = 'Domain des Ticketsystems, Projekte zum Anzeigen, Projekt für neue Tickets, Art neuer Tickets';
    expect(ergebnis).toEqual({
      grund: 'Einstellungen fehlen: „Domain des Ticketsystems“, „Projekte zum Anzeigen“, „Projekt für neue Tickets“, „Art neuer Tickets“. Bitte im Cockpit unter Verwaltung → Module → Tickets → „Einrichten“ eintragen.',
      titel: `Unter „Einrichten“ fehlt: ${namen}`,
      zeile: 'tickets-sync-einstellungen',
      // Die Antwort war lesbar, das Token also in Ordnung.
      behoben: 'tickets-sync-token',
    });
    expect([...`Unter „Einrichten“ fehlt: ${namen}`].length).toBeLessThanOrEqual(120);
  });

  it('leere oder nicht gelieferte Werte gelten als fehlend (Vorlage neuer als das Modul)', () => {
    expect(antwort(200, { werte: {}, fehlend: [] })).toMatchObject({ titel: 'Unter „Einrichten“ fehlt: Projekte zum Anzeigen, Projekt für neue Tickets, Art neuer Tickets' });
    expect(antwort(200, { werte: { ...WERTE, vorgangstyp: '  ' }, fehlend: [] })).toMatchObject({ titel: 'Unter „Einrichten“ fehlt: Art neuer Tickets' });
  });

  it.each<[number | undefined, unknown, string, string]>([
    [undefined, undefined, 'nicht abrufbar (keine Antwort)', 'tickets-sync-cockpit'],
    [500, 'geheim', 'nicht abrufbar (HTTP 500)', 'tickets-sync-cockpit'],
    [429, { fehler: 'zu_viele_anfragen' }, 'nicht abrufbar (HTTP 429)', 'tickets-sync-cockpit'],
    [200, '<html>geheim</html>', 'nicht abrufbar (unbrauchbare Antwort)', 'tickets-sync-cockpit'],
    [401, { fehler: 'nicht_angemeldet' }, '(HTTP 401)', 'tickets-sync-token'],
    [403, { fehler: 'nur_gebunden' }, 'nicht an das Modul gebunden', 'tickets-sync-token'],
    [403, { fehler: 'falsches_modul' }, 'anderen Modul', 'tickets-sync-token'],
    [403, { fehler: 'geheim' }, 'Recht', 'tickets-sync-token'],
    [404, { fehler: 'nicht_gefunden' }, 'älter als 2.10', 'tickets-sync-einstellungen'],
  ])('HTTP %s %j: %s', (statusCode, body, text, zeile) => {
    const ergebnis = einstellungenAusCockpit({ statusCode, body }, LOKAL) as { grund: string; titel: string; zeile: string };
    expect(ergebnis.grund).toContain(text);
    expect(ergebnis.zeile).toBe(zeile);
    expect(ergebnis).not.toHaveProperty('behoben');
    expect(ergebnis.titel.startsWith('Störung: ')).toBe(true);
    expect([...ergebnis.titel].length).toBeLessThanOrEqual(120);
    expect(JSON.stringify(ergebnis)).not.toContain('geheim');
  });
});

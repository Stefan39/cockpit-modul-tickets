/**
 * Die n8n-Vorlage `vorlagen/tickets-sync.n8n.json`: aktuell zu ihren Quellen, inaktiv, Zugänge nur als Namen, keine echten
 * Adressen, genau zwei Jira-Aufrufe.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { codeEinbetten, EINSTELLUNGEN, VORLAGE_DATEI, vorlageBauen } from '../scripts/vorlage-bauen.mjs';
import type { Workflow } from './n8n.js';

const text = readFileSync(VORLAGE_DATEI, 'utf8');
const workflow = JSON.parse(text) as Workflow;
const http = workflow.nodes.filter((k) => k.type === 'n8n-nodes-base.httpRequest');
const zugang = (name: string): unknown => workflow.nodes.find((k) => k.name === name)?.credentials;

describe('Vorlage tickets-sync', () => {
  it('ist aktuell: npm run vorlage erzeugt genau die eingecheckte Datei', () => {
    expect(text).toBe(vorlageBauen());
  });

  it('die Code-Knoten tragen tickets.js unverändert (nur ohne export)', () => {
    const quelle = codeEinbetten(readFileSync('vorlagen/tickets.js', 'utf8'));
    expect(quelle).not.toMatch(/^export /m);
    const code = workflow.nodes.filter((k) => k.type === 'n8n-nodes-base.code');
    expect(code.map((k) => k.name)).toEqual(['Suche vorbereiten', 'Abgleich', 'Aufträge', 'Schritt', 'Störung']);
    for (const k of code) expect(k.parameters.jsCode).toContain(quelle);
  });

  it('wird inaktiv ausgeliefert, mit Zeitgrenze kürzer als die Sperre', () => {
    expect(workflow.active).toBe(false);
    expect(workflow.settings).toEqual({ executionOrder: 'v1', executionTimeout: 600 });
    expect(readFileSync('vorlagen/sql/sperre-nehmen.sql', 'utf8')).toContain("interval '15 minutes'");
  });

  it('genau zwei Jira-Aufrufe: GET /search/jql und POST /issue, nur über api.atlassian.com (G3)', () => {
    const jira = http.filter((k) => String(k.parameters.url).includes('atlassian'));
    const aufrufe = jira.map((k) => `${String(k.parameters.method ?? 'GET')} ${String(/rest\/api\/3([^']*)'/.exec(String(k.parameters.url))?.[1])}`);
    expect([...new Set(aufrufe)].sort()).toEqual(['GET /search/jql', 'POST /issue']);
    for (const k of jira) {
      expect(k.parameters.url).toContain('https://api.atlassian.com/ex/jira/');
      expect(k.credentials).toEqual({ httpBasicAuth: { name: 'Jira (tickets-sync)' } });
    }
    expect(text).not.toContain('n8n-nodes-base.jira');
    for (const k of http.filter((n) => !jira.includes(n))) {
      expect(k.parameters.url).toMatch(/^=\{\{ \$\('Einstellungen'\)\.first\(\)\.json\.cockpitUrl \+ '\/intern\//);
      expect(k.credentials).toEqual({ httpHeaderAuth: { name: 'Cockpit tickets-sync' } });
    }
  });

  it('Zugänge nur als Namen, ohne Credential-IDs', () => {
    const namen = new Set(workflow.nodes.flatMap((k) => Object.entries(k.credentials ?? {}).map(([art, c]) => `${art}:${c.name}:${Object.keys(c).join()}`)));
    expect([...namen].sort()).toEqual([
      'httpBasicAuth:Jira (tickets-sync):name',
      'httpHeaderAuth:Cockpit tickets-sync:name',
      'postgres:Cockpit DB tickets-sync:name',
    ]);
    expect(zugang('Tickets schreiben')).toEqual({ postgres: { name: 'Cockpit DB tickets-sync' } });
  });

  it('keine Geheimnisse und keine echten Adressen; Einstellungen sind Platzhalter', () => {
    expect(text).not.toMatch(/cpk_|jacomeit|Bearer |Basic [A-Za-z0-9]|ATATT/);
    for (const adresse of text.match(/https?:\/\/[^\s"'`)\\]+/g) ?? []) {
      expect(adresse).toMatch(/^https:\/\/api\.atlassian\.com\/ex\/jira\//);
    }
    expect(Object.keys(EINSTELLUNGEN)).toEqual(['cloudId', 'jiraSeite', 'cockpitUrl', 'instanz']);
    for (const wert of Object.values(EINSTELLUNGEN)) expect(wert).toMatch(/^<[^<>]+>$/);
  });

  it('kein HTTP-Knoten wiederholt von selbst (Anlegen wäre sonst doppelt)', () => {
    expect(http.filter((k) => 'retryOnFail' in k)).toEqual([]);
  });

  it('HTTP-Anfragen je Item starten nacheinander, nicht alle zugleich', () => {
    const gebuendelt = http.map((k) => (k.parameters.options as { batching?: { batch: unknown } }).batching?.batch).filter(Boolean);
    expect(gebuendelt.length).toBeGreaterThanOrEqual(6);
    for (const batch of gebuendelt) expect(batch).toEqual({ batchSize: 1, batchInterval: 250 });
  });

  it('Annehmen geht ohne Rumpf und ohne Content-Type', () => {
    const annehmen = workflow.nodes.find((k) => k.name === 'Annehmen')?.parameters ?? {};
    expect(annehmen.method).toBe('POST');
    expect(Object.keys(annehmen).filter((k) => /body|header|contentType/i.test(k))).toEqual([]);
  });

  it('holt gleich nach „Einstellungen“ die Einstellungen des Moduls; die Sperre kommt erst danach', () => {
    const nach = (name: string): string[][] => (workflow.connections[name]?.main ?? []).map((ziele) => ziele.map((ziel) => ziel.node));
    expect(nach('Einstellungen')).toEqual([['Modul-Einstellungen']]);
    expect(workflow.nodes.find((k) => k.name === 'Modul-Einstellungen')?.parameters.url).toContain("'/intern/modul/einstellungen?modul=tickets'");
    expect(zugang('Modul-Einstellungen')).toEqual({ httpHeaderAuth: { name: 'Cockpit tickets-sync' } });
    expect(nach('Modul-Einstellungen')).toEqual([['Suche vorbereiten']]);
    expect(nach('Suche vorbereiten')).toEqual([['Einstellungen da?']]);
    expect(nach('Einstellungen da?')).toEqual([['Sperre nehmen'], ['Störung']]);
  });

  it('nur „Suche vorbereiten“ liest die Antwort des Cockpits; kein Knoten liest die Projekte aus „Einstellungen“', () => {
    const code = workflow.nodes.filter((k) => k.type === 'n8n-nodes-base.code');
    const eigen = (jsCode: unknown): string => String(jsCode).replace(codeEinbetten(readFileSync('vorlagen/tickets.js', 'utf8')), '');
    expect(code.filter((k) => eigen(k.parameters.jsCode).includes("$('Modul-Einstellungen')")).map((k) => k.name)).toEqual(['Suche vorbereiten']);
    for (const k of code.filter((knoten) => knoten.name !== 'Suche vorbereiten')) expect(eigen(k.parameters.jsCode)).not.toContain("$('Einstellungen')");
    expect(text).not.toMatch(/\$\('Einstellungen'\)\.first\(\)\.json\.(leseProjekte|zielProjekt|vorgangstyp)/);
  });

  it('jede Verbindung zeigt auf einen vorhandenen Knoten, jeder außer dem Auslöser hat einen Vorgänger', () => {
    const namen = new Set(workflow.nodes.map((n) => n.name));
    const ziele = new Set(Object.values(workflow.connections).flatMap((a) => a.main.flat().map((z) => z.node)));
    for (const name of [...Object.keys(workflow.connections), ...ziele]) expect(namen).toContain(name);
    expect(workflow.nodes.filter((n) => !ziele.has(n.name) && !n.type.endsWith('stickyNote')).map((n) => n.name)).toEqual(['Alle 5 Minuten']);
  });
});

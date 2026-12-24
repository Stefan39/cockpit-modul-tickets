/**
 * Das Manifest gegen den Validator des Kerns (ohne Datenbank): Schema, Kernversion und die Namen, die Views, Agent und
 * andere Module gemeinsam kennen müssen.
 */
import { existsSync, readFileSync } from 'node:fs';
import { satisfies } from 'semver';
import { describe, expect, it } from 'vitest';
import { paketPruefen } from '@stefan39/cockpit/installer/paket';
import { manifestAusText, type ModulManifest } from '@stefan39/cockpit/module/manifest/schema';
import { FELD_NAMEN } from '../vorlagen/tickets.js';
import { KERN_VERSION, MANIFEST_DATEI } from './hilfen.js';
import { paketLesen } from './paket.js';

const TEXT = readFileSync(MANIFEST_DATEI, 'utf8');
const PAKET = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string; license: string };

function geprueft(): ModulManifest {
  const ergebnis = manifestAusText(TEXT);
  if (!ergebnis.ok) {
    throw new Error(ergebnis.grund);
  }
  return ergebnis.manifest;
}

describe('Manifest cockpit-modul.yaml', () => {
  it('ist für den Validator des Kerns gültig', () => {
    const ergebnis = manifestAusText(TEXT);
    expect(ergebnis.ok ? 'gültig' : ergebnis.grund).toBe('gültig');
  });

  it('verlangt Kern 2.10 und passt zum Paket', () => {
    const manifest = geprueft();
    expect(manifest.kern).toBe('>=2.10.0');
    expect(manifest.version).toBe('0.3.0');
    expect(manifest.version).toBe(PAKET.version);
    expect(manifest.lizenz).toBe(PAKET.license);
  });

  it('passt zur installierten Kernversion', () => {
    expect(satisfies(KERN_VERSION, geprueft().kern)).toBe(true);
  });

  it('ist das Fachmodul „tickets“ und bietet „Ticket erzeugen“ an', () => {
    const manifest = geprueft();
    expect([manifest.kennung, manifest.name, manifest.art]).toEqual(['tickets', 'Tickets', 'fach']);
    expect(manifest.gruppe).toEqual({ kennung: 'tickets', name: 'Tickets' });
    expect(manifest.menue).toEqual([{ kennung: 'tickets', text: 'Tickets', pfad: '/module/tickets' }]);
    expect(manifest.bietet).toEqual([{ kennung: 'ticket', name: 'Ticket erzeugen' }]);
    expect(manifest.agenten.map((agent) => [agent.kennung, agent.datenbank])).toEqual([['tickets-sync', true]]);
    expect(manifest.ereignisse.map((ereignis) => [ereignis.kennung, ereignis.schwere])).toEqual([
      ['auftrag-gescheitert', 'stoerung'],
      ['abgleich-gestoert', 'stoerung'],
    ]);
  });

  it('zeigt eine Liste mit Detailseite, Filtern und ohne Eingriffe', () => {
    const ansicht = geprueft().ansicht;
    expect(ansicht?.ansicht).toBe('liste-detail');
    expect(ansicht?.view).toBe('v_modul_tickets_ticket');
    expect(ansicht?.eingriffe).toEqual([]);
    expect(ansicht?.filter).toEqual(['projekt', 'ticket_status', 'zustaendig']);
    expect(ansicht?.fach).toEqual({ schema: 'tickets', mindestens: 2 });
    expect(ansicht?.rollen).toEqual(['betriebs_admin', 'betrieb_mitarbeiter']);
    expect(ansicht?.agent).toBe('tickets-sync');
    expect(ansicht?.statuswoerter).toEqual({ rot: 'Überfällig', gelb: 'In Arbeit', gruen: 'Offen' });
    expect(ansicht?.spalten.find((spalte) => spalte.name === 'link')).toMatchObject({ format: 'link', domains_aus: 'ticketsystem' });
    expect(ansicht?.spalten.find((spalte) => spalte.name === 'link')).not.toHaveProperty('domains');
    expect(ansicht?.spalten.map((spalte) => spalte.name).filter((name) => name.includes('email'))).toEqual([]);
  });

  it('hat „Meine offenen Tickets“ je Konto und „Tickets nach Status“', () => {
    expect(geprueft().widgets.map((widget) => [widget.kennung, widget.titel, widget.groessen.standard, widget.quelle])).toEqual([
      ['meine', 'Meine offenen Tickets', '2x1', { view: 'v_modul_tickets_widget_meine', konto: 'konto_email', verweis: 'ticket_id' }],
      ['status', 'Tickets nach Status', '1x1', { view: 'v_modul_tickets_widget_status' }],
    ]);
  });

  it('hat vier Pflichteinstellungen, nur das Ticketsystem mit Standard; die Vorlage nennt sie wie das Cockpit', () => {
    const felder = geprueft().einstellungen;
    expect(felder.map((feld) => [feld.kennung, feld.typ, feld.pflicht, feld.standard])).toEqual([
      ['ticketsystem', 'text', true, 'atlassian.net'],
      ['lese-projekte', 'text', true, undefined],
      ['ziel-projekt', 'text', true, undefined],
      ['vorgangstyp', 'text', true, undefined],
    ]);
    expect(Object.fromEntries(felder.map((feld) => [feld.kennung, feld.label]))).toEqual(FELD_NAMEN);
  });

  it('liefert die n8n-Vorlage beim Agenten mit', () => {
    expect(geprueft().agenten[0]?.vorlagen).toEqual(['vorlagen/tickets-sync.n8n.json']);
    expect(existsSync('vorlagen/tickets-sync.n8n.json')).toBe(true);
  });

  it('die Views zu Ansicht und Widgets liegen im Paket', () => {
    const manifest = geprueft();
    for (const view of [manifest.ansicht?.view, ...manifest.widgets.map((widget) => widget.quelle.view)]) {
      expect(existsSync(`sql/views/${String(view)}.sql`)).toBe(true);
    }
  });

  const pruefen = (kernVersion: string): ReturnType<typeof paketPruefen> =>
    paketPruefen(paketLesen(), { kernVersion, belegteSchemata: new Map(), rollen: new Set() });

  it('der Arbeitsbaum ist ein Paket, das der Installer annimmt', () => {
    const ergebnis = pruefen(KERN_VERSION);
    expect(ergebnis.ok ? 'gültig' : ergebnis.grund).toBe('gültig');
    if (!ergebnis.ok) return;
    expect(ergebnis.migrationen.map((migration) => migration.datei)).toEqual(['sql/tickets/0001_ticket.sql', 'sql/tickets/0002_abgleich.sql']);
    expect(ergebnis.views.map((view) => view.name)).toEqual(['v_modul_tickets_ticket', 'v_modul_tickets_widget_meine', 'v_modul_tickets_widget_status']);
    expect(ergebnis.rechte).toContain('TO tickets_agent;');
  });

  it('einen Kern vor 2.10 lehnt der Installer ab', () => {
    expect(pruefen('2.9.0')).toEqual({ ok: false, grund: expect.stringContaining('braucht Cockpit >=2.10.0, installiert ist 2.9.0') as string });
  });
});

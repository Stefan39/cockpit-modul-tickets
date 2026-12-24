/**
 * Das Manifest gegen den Validator des Kerns (ohne Datenbank): Schema, Kernversion und die Namen, die Views, Agent und
 * andere Module gemeinsam kennen müssen.
 */
import { existsSync, readFileSync } from 'node:fs';
import { satisfies } from 'semver';
import { describe, expect, it } from 'vitest';
import { manifestAusText, type ModulManifest } from '@stefan39/cockpit/module/manifest/schema';
import { KERN_VERSION, KERN_VORLAEUFIG, MANIFEST_DATEI } from './hilfen.js';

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

  it('verlangt Kern 2.6 und passt zum Paket', () => {
    const manifest = geprueft();
    expect(manifest.kern).toBe('>=2.6.0');
    expect(manifest.version).toBe(PAKET.version);
    expect(manifest.lizenz).toBe(PAKET.license);
  });

  // Übersprungen, solange der Kern auf einen Commit festgelegt ist (er nennt sich dort noch 2.5.0); siehe `hilfen.ts`.
  it.skipIf(KERN_VORLAEUFIG)('passt zur installierten Kernversion', () => {
    expect(satisfies(KERN_VERSION, geprueft().kern)).toBe(true);
  });

  it('ist das Fachmodul „tickets“ und bietet „Ticket erzeugen“ an', () => {
    const manifest = geprueft();
    expect([manifest.kennung, manifest.name, manifest.art]).toEqual(['tickets', 'Tickets', 'fach']);
    expect(manifest.gruppe).toEqual({ kennung: 'tickets', name: 'Tickets' });
    expect(manifest.menue).toEqual([{ kennung: 'tickets', text: 'Tickets', pfad: '/module/tickets' }]);
    expect(manifest.bietet).toEqual([{ kennung: 'ticket', name: 'Ticket erzeugen' }]);
    expect(manifest.agenten.map((agent) => agent.kennung)).toEqual(['tickets-sync']);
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
    expect(ansicht?.spalten.find((spalte) => spalte.name === 'link')).toMatchObject({ format: 'link', domains: ['atlassian.net'] });
    expect(ansicht?.spalten.map((spalte) => spalte.name).filter((name) => name.includes('email'))).toEqual([]);
  });

  it('hat „Meine offenen Tickets“ je Konto und „Tickets nach Status“', () => {
    expect(geprueft().widgets.map((widget) => [widget.kennung, widget.titel, widget.groessen.standard, widget.quelle])).toEqual([
      ['meine', 'Meine offenen Tickets', '2x1', { view: 'v_modul_tickets_widget_meine', konto: 'konto_email', verweis: 'ticket_id' }],
      ['status', 'Tickets nach Status', '1x1', { view: 'v_modul_tickets_widget_status' }],
    ]);
  });

  it('liefert die n8n-Vorlage beim Agenten mit', () => {
    expect(geprueft().agenten[0]?.vorlagen).toEqual(['vorlagen/tickets-sync.n8n.json']);
    expect(existsSync('vorlagen/tickets-sync.n8n.json')).toBe(true);
  });

  it('die Views zu Ansicht und Widgets liegen im Paket', () => {
    const manifest = geprueft();
    for (const view of [manifest.ansicht?.view, ...manifest.widgets.map((widget) => widget.quelle.view)]) {
      expect(existsSync(`sql/cockpit/${String(view)}.sql`)).toBe(true);
    }
  });
});

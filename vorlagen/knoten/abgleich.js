// @ts-check
/**
 * n8n-Code-Knoten „Abgleich“: aus den Seiten der Suche und dem Bestand wird, was zu schreiben ist. Fehlt eine Seite oder ist
 * ein Ticket unlesbar, wird nichts `erledigt`.
 */
import { abgleichPlanen, ausJira, seitenLesen } from '../tickets.js';

/** @typedef {import('../tickets.js').BestandZeile} BestandZeile */
/** @typedef {import('../tickets.js').Einstellungen} Einstellungen */

export function knoten() {
  const einstellungen = /** @type {Einstellungen} */ (/** @type {unknown} */ ($('Einstellungen').first().json));
  const gelesen = seitenLesen($('Jira lesen').all().map((i) => i.json));
  const tickets = gelesen.issues.map((issue) => ausJira(issue, einstellungen));
  const lesbar = tickets.filter((t) => t !== null);
  const lesefehler = gelesen.fehler ?? (lesbar.length < tickets.length ? 'unlesbares Ticket' : null);
  const bestand = /** @type {BestandZeile[]} */ (/** @type {unknown} */ ($('Bestand lesen').all().map((i) => i.json).filter((z) => typeof z.id === 'string')));
  const plan = abgleichPlanen({ gelesen: lesbar, vollstaendig: lesefehler === null, bestand, jetzt: new Date().toISOString() });
  const fehler = lesefehler ?? (plan.leer ? 'keine Treffer bei offenem Bestand' : null);
  return [{ json: { fehler, schreiben_base64: Buffer.from(JSON.stringify(plan), 'utf8').toString('base64') } }];
}

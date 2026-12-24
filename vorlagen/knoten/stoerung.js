// @ts-check
/**
 * n8n-Code-Knoten „Störung“: nach allen Aufträgen; ein Item, wenn der Lauf gestört war, sonst keines. Der Text nennt nur Stelle
 * und Statuscode, nie eine Antwort oder Zugangsdaten.
 */
import { istAblehnung } from '../tickets.js';

/** @param {string} name */
function antworten(name) {
  return $(name).isExecuted ? $(name).all().map((i) => i.json) : [];
}

/** @param {string} stelle @param {string} knotenName @param {(status: unknown) => boolean} inOrdnung */
function fehlerIn(stelle, knotenName, inOrdnung) {
  const falsch = antworten(knotenName).find((a) => !inOrdnung(a.statusCode));
  if (falsch === undefined) return null;
  return `${stelle} (${typeof falsch.statusCode === 'number' ? `HTTP ${falsch.statusCode}` : 'keine Antwort'})`;
}

export function knoten() {
  const lesen = $('Abgleich').first().json.fehler;
  const fehler =
    (typeof lesen === 'string' ? `Lesen aus Jira (${lesen})` : null) ??
    ($('Datenbankfehler').isExecuted ? 'Datenbank bei einem Auftrag' : null) ??
    fehlerIn('Aufträge holen', 'Aufträge holen', (s) => s === 200) ??
    fehlerIn('Auftrag annehmen', 'Annehmen', (s) => s === 200 || s === 409 || s === 404) ??
    fehlerIn('Suche nach dem Ticket eines Auftrags', 'Label suchen', (s) => s === 200) ??
    fehlerIn('Anlegen in Jira', 'Jira anlegen', (s) => s === 201 || istAblehnung(s)) ??
    fehlerIn('Rückmeldung an das Cockpit', 'Gefundenes melden', (s) => s === 200 || s === 409) ??
    fehlerIn('Rückmeldung an das Cockpit', 'Angelegtes melden', (s) => s === 200 || s === 409);
  return fehler === null ? [] : [{ json: { rumpf: { schluessel: 'tickets.abgleich-gestoert', daten: { titel: `Störung: ${fehler}`.slice(0, 120) } }, grund: fehler } }];
}

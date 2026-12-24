// @ts-check
/**
 * n8n-Code-Knoten „Störung“: nach allen Aufträgen; ein Item, wenn der Lauf gestört war, sonst keines. Der Text nennt nur Stelle
 * und Statuscode, nie eine Antwort oder Zugangsdaten.
 */
import { istAblehnung, seitenLesen } from '../tickets.js';

/** @param {string} name */
function antworten(name) {
  return $(name).isExecuted ? $(name).all().map((i) => i.json) : [];
}

/** @param {string} stelle @param {string} knotenName @param {(antwort: Record<string, unknown>) => boolean} inOrdnung */
function fehlerIn(stelle, knotenName, inOrdnung) {
  const falsch = antworten(knotenName).find((a) => !inOrdnung(a));
  if (falsch === undefined) return null;
  return `${stelle} (${typeof falsch.statusCode === 'number' ? `HTTP ${falsch.statusCode}` : 'keine Antwort'})`;
}

/**
 * Ob ein Postgres-Knoten im Zweig der Aufträge gescheitert ist. Scheitert er als Ganzes, reicht n8n die Eingabe durch: dann
 * fehlt die Spalte, die seine Anweisung immer liefert.
 */
function datenbankFehler() {
  const spalten = [
    ['Merker lesen', 'gelesen'],
    ['Merker schreiben', 'auftrag_id'],
    ['Schlüssel merken', 'schluessel'],
    ['Ablehnung prüfen', 'neu'],
    ['Ablehnung vermerken', 'auftrag_id'],
  ];
  const fehlt = spalten.some(([name = '', spalte = '']) => antworten(name).some((a) => a[spalte] === undefined));
  return fehlt || $('Datenbankfehler').isExecuted ? 'Datenbank bei einem Auftrag' : null;
}

export function knoten() {
  const lesen = $('Abgleich').first().json.fehler;
  const fehler =
    (typeof lesen === 'string' ? `Lesen aus Jira (${lesen})` : null) ??
    datenbankFehler() ??
    fehlerIn('Aufträge holen', 'Aufträge holen', (a) => a.statusCode === 200) ??
    fehlerIn('Auftrag annehmen', 'Annehmen', (a) => a.statusCode === 200 || a.statusCode === 409 || a.statusCode === 404) ??
    fehlerIn('Suche nach dem Ticket eines Auftrags', 'Label suchen', (a) => seitenLesen([a]).vollstaendig) ??
    fehlerIn('Anlegen in Jira', 'Jira anlegen', (a) => istAblehnung(a.statusCode) || (a.statusCode === 201 && Boolean(/** @type {{ key?: string }} */ (a.body ?? {}).key))) ??
    fehlerIn('Rückmeldung an das Cockpit', 'Gefundenes melden', (a) => a.statusCode === 200 || a.statusCode === 409) ??
    fehlerIn('Rückmeldung an das Cockpit', 'Angelegtes melden', (a) => a.statusCode === 200 || a.statusCode === 409);
  return fehler === null ? [] : [{ json: { rumpf: { schluessel: 'tickets.abgleich-gestoert', daten: { titel: `Störung: ${fehler}`.slice(0, 120) } }, grund: fehler } }];
}

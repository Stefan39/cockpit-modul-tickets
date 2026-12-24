// @ts-check
/**
 * n8n-Code-Knoten „Störung“: nach allen Aufträgen, oder sofort, wenn die Einstellungen nicht da sind; ein Item, wenn der
 * Lauf gestört war, sonst keines. Der Text nennt nur Stelle, Statuscode und Feldnamen, nie eine Antwort oder Zugangsdaten.
 */
import { istAblehnung, seitenLesen, ZEILE_ABGLEICH } from '../tickets.js';

/** @typedef {import('../tickets.js').Abbruch} Abbruch */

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

/**
 * `behoben` ist `-`, wenn sich keine Meldung erledigt hat: n8n lässt leere Parameter weg.
 * @param {string} titel @param {string} grund @param {string} zeile Zeile in `tickets.sperre` @param {string} [behoben]
 */
function meldung(titel, grund, zeile, behoben = '-') {
  return [{ json: { rumpf: { schluessel: 'tickets.abgleich-gestoert', daten: { titel } }, grund, zeile, behoben } }];
}

export function knoten() {
  const vorbereitet = $('Suche vorbereiten').first().json;
  if (typeof vorbereitet.grund === 'string') {
    const { titel, grund, zeile, behoben } = /** @type {Abbruch} */ (/** @type {unknown} */ (vorbereitet));
    return meldung(titel, grund, zeile, behoben);
  }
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
  return fehler === null ? [] : meldung(`Störung: ${fehler}`.slice(0, 120), fehler, ZEILE_ABGLEICH);
}

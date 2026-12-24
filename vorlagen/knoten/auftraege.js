// @ts-check
/** n8n-Code-Knoten „Aufträge“: ein Item je Auftrag „Ticket erzeugen“, mit Label und Suche. Ohne Aufträge endet der Zweig. */
import { auftragLabel, labelJql } from '../tickets.js';

/** @typedef {import('../tickets.js').Auftrag} Auftrag */

export function knoten() {
  const instanz = String($('Einstellungen').first().json.instanz);
  const antwort = $('Aufträge holen').first().json;
  const body = /** @type {{ auftraege?: Auftrag[] }} */ (antwort.body ?? {});
  const auftraege = antwort.statusCode === 200 ? (body.auftraege ?? []) : [];
  return auftraege
    .filter((a) => a.faehigkeit === 'ticket')
    .map((a) => ({ json: { ...a, jql: labelJql(auftragLabel(instanz, a.id)) } }));
}

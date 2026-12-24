// @ts-check
/**
 * n8n-Code-Knoten „Suche vorbereiten“: die JQL der offenen Tickets aus den Einstellungen. Läuft vor der Sperre und bricht ab,
 * solange noch ein Platzhalter `<…>` in den Einstellungen steht.
 */
import { jqlBauen, projekteAus } from '../tickets.js';

export function knoten() {
  const e = $('Einstellungen').first().json;
  const offen = Object.keys(e).filter((name) => /[<>]|^\s*$/.test(String(e[name])));
  if (offen.length > 0) throw new Error(`Einstellungen ausfüllen: ${offen.join(', ')}`);
  return [{ json: { jql: jqlBauen({ projekte: projekteAus(String(e.leseProjekte), String(e.zielProjekt)) }) } }];
}

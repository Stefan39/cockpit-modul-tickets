// @ts-check
/**
 * n8n-Code-Knoten „Suche vorbereiten“: die einzige Stelle, an der die Einstellungen entstehen (Vorlage plus Cockpit), und die
 * JQL der offenen Tickets daraus. Läuft vor der Sperre. Solange ein Platzhalter `<…>` in der Vorlage steht, bricht er ab;
 * fehlt etwas im Cockpit, geht er mit `grund` in den Zweig „Störung“, ohne Sperre und ohne Anfrage an Jira.
 */
import { einstellungenAusCockpit, jqlBauen, projekteAus } from '../tickets.js';

/** @typedef {import('../tickets.js').VorlagenEinstellungen} VorlagenEinstellungen */

export function knoten() {
  const e = $('Einstellungen').first().json;
  const offen = Object.keys(e).filter((name) => /[<>]|^\s*$/.test(String(e[name])));
  if (offen.length > 0) throw new Error(`Einstellungen ausfüllen: ${offen.join(', ')}`);
  const ergebnis = einstellungenAusCockpit($('Modul-Einstellungen').first().json, /** @type {VorlagenEinstellungen} */ (/** @type {unknown} */ (e)));
  if (!('einstellungen' in ergebnis)) return [{ json: { ...ergebnis } }];
  const { einstellungen } = ergebnis;
  return [{ json: { einstellungen, jql: jqlBauen({ projekte: projekteAus(einstellungen.leseProjekte, einstellungen.zielProjekt) }) } }];
}

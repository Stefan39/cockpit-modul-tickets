// @ts-check
/**
 * n8n-Code-Knoten „Schritt“: je angenommenem Auftrag anlegen, melden oder warten, aus Label-Suche und Merker. Ein gemerkter
 * Schlüssel gilt vor der Suche. Ohne gelesenen Merker (`gelesen`, sonst hat n8n nur die Eingabe durchgereicht): warten.
 */
import { auftragNachJira, auftragSchritt, seitenLesen } from '../tickets.js';

/** @typedef {import('../tickets.js').Auftrag} Auftrag */
/** @typedef {import('../tickets.js').Einstellungen} Einstellungen */

/** @param {unknown} wert */
const base64 = (wert) => Buffer.from(JSON.stringify(wert), 'utf8').toString('base64');

/** @param {Record<string, unknown>} antwort @returns {string | null | undefined} */
function ausSuche(antwort) {
  const gelesen = seitenLesen([antwort]);
  const [erstes] = /** @type {{ key?: string }[]} */ (gelesen.issues);
  if (typeof erstes?.key === 'string') return erstes.key;
  return gelesen.vollstaendig ? null : undefined;
}

export function knoten() {
  const einstellungen = /** @type {Einstellungen} */ (/** @type {unknown} */ ($('Einstellungen').first().json));
  return $input.all().map((merker, i) => {
    const auftrag = /** @type {Auftrag} */ (/** @type {unknown} */ ($('Aufträge').itemMatching(i).json));
    const gemerkt = typeof merker.json.schluessel === 'string' ? merker.json.schluessel : undefined;
    const gefunden = gemerkt ?? ausSuche($('Label suchen').itemMatching(i).json);
    const wartetSeit = typeof merker.json.wartet_seit === 'string' ? merker.json.wartet_seit : null;
    const schritt = merker.json.gelesen === true ? auftragSchritt({ auftrag, gefunden, wartetSeit, jetzt: new Date().toISOString() }) : 'warten';
    const rumpf = auftragNachJira(auftrag, einstellungen);
    return {
      json: {
        schritt,
        rumpf,
        merker_base64: base64({ auftrag_id: auftrag.id, schritt, schluessel: gefunden ?? null }),
        neu_base64: base64({ titel: rumpf.fields.summary, typ: einstellungen.vorgangstyp, jiraSeite: einstellungen.jiraSeite.replace(/\/+$/, '') }),
      },
      pairedItem: { item: i },
    };
  });
}

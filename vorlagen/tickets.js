// @ts-check
/**
 * Die Logik der n8n-Vorlage `tickets-sync` (COPI-260): reine Funktionen ohne Netz, Datenbank und Uhr. Sie werden von
 * `npm run vorlage` in die Code-Knoten eingebettet; Texte aus Jira und dem Cockpit sind Daten und bleiben Text.
 */

/** Was im Knoten „Einstellungen“ der Vorlage steht. @typedef {{ cloudId: string, jiraSeite: string, cockpitUrl: string, instanz: string }} VorlagenEinstellungen */
/** Dazu die Einstellungen des Moduls aus dem Cockpit. @typedef {VorlagenEinstellungen & { leseProjekte: string, zielProjekt: string, vorgangstyp: string }} Einstellungen */
/** Warum ein Lauf vor der ersten Anfrage an Jira endet; `zeile` ist die Zeile in `tickets.sperre`, die „heute gemeldet“ festhält, `behoben` eine, deren Meldung sich damit erledigt hat. @typedef {{ grund: string, titel: string, zeile: string, behoben?: string }} Abbruch */
/** @typedef {{ id: string, quelle: 'jira', schluessel: string, titel: string, projekt: string | null, typ: string | null, status: string, status_kategorie: 'offen' | 'in_arbeit' | 'erledigt', prioritaet: string | null, zustaendig_name: string | null, zustaendig_email: string | null, faellig_am: string | null, url: string, erstellt_am: string | null, aktualisiert_am: string | null }} Ticket */
/** @typedef {{ id: string, quelle: string, status_kategorie: string, geloescht_am: string | null, erstellt_am: string }} BestandZeile */
/** @typedef {{ id: string, von_modul: string, vorgang_id: string, faehigkeit: string, inhalt: { titel: string, beschreibung: string | null }, angenommen: boolean }} Auftrag */

/** Ein so junges Ticket wird nicht `erledigt`, auch wenn die Suche es (noch) nicht liefert. */
export const SCHONFRIST_MINUTEN = 30;
/** So lange wird nach einem Versuch gewartet, bis angenommene Aufträge ohne Fund (erneut) angelegt werden. */
export const WARTEZEIT_MINUTEN = 10;
/** So viele Aufträge je Lauf, damit er sicher in die Zeitgrenze des Workflows passt; der Rest folgt im nächsten. */
export const HOECHSTENS_AUFTRAEGE = 20;

/** Antworten, bei denen Jira sicher nichts angelegt hat und eine Wiederholung allein nicht hilft. */
export const ABLEHNUNGEN = [400, 403, 404, 422];

/** Die Einstellungen des Moduls, wie sie im Manifest und damit unter „Einrichten“ heißen. */
export const FELD_NAMEN = {
  ticketsystem: 'Domain des Ticketsystems',
  'lese-projekte': 'Projekte zum Anzeigen',
  'ziel-projekt': 'Projekt für neue Tickets',
  vorgangstyp: 'Art neuer Tickets',
};
/** Ohne diese kann der Agent nicht arbeiten. */
const GEBRAUCHT = /** @type {const} */ (['lese-projekte', 'ziel-projekt', 'vorgangstyp']);
const EINRICHTEN = 'Verwaltung → Module → Tickets → „Einrichten“';
/**
 * Die Zeilen in `tickets.sperre`, je Art der Störung eine Meldung am Tag. Nur `tickets-sync` ist auch die Sperre. Token und
 * Einstellungen setzt `sperre-nehmen.sql` zurück, sobald ein Lauf bis zur Sperre kommt.
 */
export const ZEILE_ABGLEICH = 'tickets-sync';
export const ZEILE_TOKEN = 'tickets-sync-token';
export const ZEILE_EINSTELLUNGEN = 'tickets-sync-einstellungen';
/** Vorübergehendes beim Cockpit; wird nicht zurückgesetzt, damit ein wackelndes Cockpit nicht ständig meldet. */
export const ZEILE_COCKPIT = 'tickets-sync-cockpit';

/** @param {unknown} wert @returns {Record<string, unknown>} */
function objekt(wert) {
  return typeof wert === 'object' && wert !== null ? /** @type {Record<string, unknown>} */ (wert) : {};
}

/** Ohne Steuerzeichen (Zeilenumbruch und Tabulator werden Leerzeichen). @param {string} text */
function einzeilig(text) {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
}

/** Höchstens `zeichen` Zeichen, ohne ein Zeichen zu zerteilen. @param {string} text @param {number} zeichen */
function kuerzen(text, zeichen) {
  return [...text].slice(0, zeichen).join('');
}

/** Text oder `null`, nie ein leerer Text. @param {unknown} wert */
function wertOderNull(wert) {
  return typeof wert === 'string' ? einzeilig(wert) || null : null;
}

/** @param {unknown} wert */
function zeitpunkt(wert) {
  const zeit = typeof wert === 'string' ? Date.parse(wert) : Number.NaN;
  return Number.isNaN(zeit) ? null : new Date(zeit).toISOString();
}

/** @param {string} text Ein Wert in Anführungszeichen für JQL. */
function jqlText(text) {
  return `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** @param {string} kurz für den Titel der Meldung @param {string} abhilfe @param {string} zeile @returns {Abbruch} */
function abbruch(kurz, abhilfe, zeile) {
  return { grund: `${kurz}. ${abhilfe}`, titel: `Störung: ${kurz}`.slice(0, 120), zeile };
}

/** Warum das Cockpit die Einstellungen nicht geliefert hat. Die Antwort selbst kommt in keinen Text. @param {Record<string, unknown>} antwort @returns {Abbruch} */
function abrufFehler(antwort) {
  const status = typeof antwort.statusCode === 'number' ? antwort.statusCode : undefined;
  const code = objekt(antwort.body).fehler;
  const neuesToken = `Unter ${EINRICHTEN} ein Token erzeugen und in n8n im Zugang „Cockpit tickets-sync“ eintragen.`;
  const amToken = (/** @type {string} */ kurz) => abbruch(kurz, neuesToken, ZEILE_TOKEN);
  if (status === 401) return amToken('Cockpit-Token ungültig oder widerrufen (HTTP 401)');
  if (status === 403 && code === 'nur_gebunden') return amToken('Cockpit-Token nicht an das Modul gebunden (HTTP 403 nur_gebunden)');
  if (status === 403 && code === 'falsches_modul') return amToken('Cockpit-Token gehört zu einem anderen Modul (HTTP 403)');
  if (status === 403) return amToken('Cockpit-Token ohne das nötige Recht (HTTP 403)');
  if (status === 404) return abbruch('Modul „Tickets“ nicht aktiv oder Cockpit älter als 2.10 (HTTP 404)', 'Unter Verwaltung → Module und bei der Betreuung prüfen.', ZEILE_EINSTELLUNGEN);
  const was = status === undefined ? 'keine Antwort' : status === 200 ? 'unbrauchbare Antwort' : `HTTP ${status}`;
  return abbruch(`Einstellungen vom Cockpit nicht abrufbar (${was})`, 'Adresse im Knoten „Einstellungen“ und das Cockpit prüfen.', ZEILE_COCKPIT);
}

/** @param {string[]} kennungen @returns {Abbruch} */
function fehlendeFelder(kennungen) {
  const namen = kennungen.map((k) => /** @type {Record<string, string>} */ (FELD_NAMEN)[k] ?? kuerzen(einzeilig(k), 40));
  return {
    grund: `Einstellungen fehlen: ${namen.map((n) => `„${n}“`).join(', ')}. Bitte im Cockpit unter ${EINRICHTEN} eintragen.`,
    titel: `Unter „Einrichten“ fehlt: ${namen.join(', ')}`.slice(0, 120),
    zeile: ZEILE_EINSTELLUNGEN,
    behoben: ZEILE_TOKEN,
  };
}

/**
 * Die Antwort von `GET /intern/modul/einstellungen` zusammen mit den Einstellungen der Vorlage, oder warum der Lauf enden
 * muss. Fehlt ein gebrauchter Wert, auch ohne dass das Cockpit ihn nennt (Vorlage neuer als das Modul), zählt er als fehlend.
 * @param {Record<string, unknown>} antwort `{ statusCode, body }` @param {VorlagenEinstellungen} vorlage
 * @returns {{ einstellungen: Einstellungen } | Abbruch}
 */
export function einstellungenAusCockpit(antwort, vorlage) {
  const body = objekt(antwort.body);
  if (antwort.statusCode !== 200 || !Array.isArray(body.fehlend)) return abrufFehler(antwort);
  const werte = objekt(body.werte);
  const wert = (/** @type {string} */ kennung) => String(werte[kennung] ?? '').trim();
  const fehlend = [...new Set([...body.fehlend.map(String), ...GEBRAUCHT.filter((kennung) => wert(kennung) === '')])];
  if (fehlend.length > 0) return fehlendeFelder(fehlend);
  return {
    einstellungen: {
      ...vorlage,
      leseProjekte: String(werte['lese-projekte']),
      zielProjekt: wert('ziel-projekt').toUpperCase(),
      vorgangstyp: wert('vorgangstyp'),
    },
  };
}

/**
 * Die Leseprojekte aus den Einstellungen (durch Komma getrennt), das Zielprojekt immer dabei: sonst gälte jedes
 * angelegte Ticket nach der Schonfrist als erledigt. Projektschlüssel sind in Jira groß geschrieben.
 * @param {string} leseProjekte @param {string} zielProjekt
 */
export function projekteAus(leseProjekte, zielProjekt) {
  return [...new Set([...leseProjekte.split(','), zielProjekt].map((p) => p.trim().toUpperCase()).filter(Boolean))];
}

/** @param {{ projekte: string[], seit?: string }} eingabe */
export function jqlBauen({ projekte, seit }) {
  if (projekte.length === 0) throw new Error('Kein Projekt in den Einstellungen');
  const bedingungen = [`project in (${projekte.map(jqlText).join(', ')})`, 'statusCategory != Done'];
  if (seit !== undefined) bedingungen.push(`updated >= "${new Date(seit).toISOString().slice(0, 16).replace('T', ' ')}"`);
  return `${bedingungen.join(' AND ')} ORDER BY created ASC`;
}

/** @param {string} label */
export function labelJql(label) {
  return `labels = ${jqlText(label)} ORDER BY created ASC`;
}

/**
 * Ein Issue der Suche als Zeile von `tickets.ticket`; `null`, wenn Schlüssel oder Status fehlen.
 * @param {unknown} issue @param {Pick<Einstellungen, 'jiraSeite'>} einstellungen
 * @returns {Ticket | null}
 */
export function ausJira(issue, einstellungen) {
  const roh = objekt(issue);
  const felder = objekt(roh.fields);
  const status = objekt(felder.status);
  const statusName = wertOderNull(status.name);
  const schluessel = typeof roh.key === 'string' ? roh.key : '';
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/.test(schluessel) || statusName === null) return null;
  const kategorie = objekt(status.statusCategory).key;
  const zustaendig = objekt(felder.assignee);
  const faellig = typeof felder.duedate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(felder.duedate) ? felder.duedate : null;
  return {
    id: `jira-${schluessel.toLowerCase()}`,
    quelle: 'jira',
    schluessel,
    titel: kuerzen(wertOderNull(felder.summary) ?? '(ohne Titel)', 500),
    projekt: wertOderNull(objekt(felder.project).name),
    typ: wertOderNull(objekt(felder.issuetype).name),
    status: statusName,
    status_kategorie: kategorie === 'done' ? 'erledigt' : kategorie === 'indeterminate' ? 'in_arbeit' : 'offen',
    prioritaet: wertOderNull(objekt(felder.priority).name),
    zustaendig_name: wertOderNull(zustaendig.displayName),
    zustaendig_email: wertOderNull(zustaendig.emailAddress),
    faellig_am: faellig,
    url: ticketUrl(einstellungen.jiraSeite, schluessel),
    erstellt_am: zeitpunkt(felder.created),
    aktualisiert_am: zeitpunkt(felder.updated),
  };
}

/** @param {string} jiraSeite @param {string} schluessel */
export function ticketUrl(jiraSeite, schluessel) {
  return `${jiraSeite.replace(/\/+$/, '')}/browse/${schluessel}`;
}

/** Warum eine Seite der Suche nicht zählt, sonst `null`. @param {Record<string, unknown>} seite */
function seitenFehler(seite) {
  if (typeof seite.statusCode !== 'number') return 'keine Antwort';
  // Jira antwortet bei ungültigem Zugang mitunter als „nicht angemeldet“ mit 200 und leerer Liste.
  const anmeldung = String(objekt(seite.headers)['x-seraph-loginreason'] ?? '');
  if (/FAILED|DENIED/.test(anmeldung)) return 'nicht angemeldet';
  const body = objekt(seite.body);
  if (seite.statusCode !== 200 || !Array.isArray(body.issues)) return `HTTP ${seite.statusCode}`;
  if (Array.isArray(body.warnings) && body.warnings.length > 0) return 'Warnung von Jira';
  return body.isLast === false && !body.nextPageToken ? 'Antwort gekürzt' : null;
}

/**
 * Die Seiten einer Suche (je `{ statusCode, headers, body }`). Vollständig ist sie nur, wenn jede Seite ohne Warnung gelesen
 * wurde, die letzte kein `nextPageToken` mehr nennt und keine sich ohne Token als nicht letzte (`isLast: false`) bezeichnet.
 * @param {unknown[]} seiten
 */
export function seitenLesen(seiten) {
  /** @type {unknown[]} */
  const issues = [];
  /** @type {string | null} */
  let fehler = seiten.length === 0 ? 'keine Antwort' : null;
  for (const roh of seiten) {
    const seite = objekt(roh);
    fehler ??= seitenFehler(seite);
    const gelesen = objekt(seite.body).issues;
    if (seite.statusCode === 200 && Array.isArray(gelesen)) issues.push(...gelesen);
  }
  if (fehler === null && objekt(objekt(seiten.at(-1)).body).nextPageToken) fehler = 'nicht alle Seiten gelesen';
  return { issues, vollstaendig: fehler === null, fehler };
}

/**
 * Was zu schreiben ist. `erledigt` werden nur offene, nicht markierte Zeilen der Quelle `jira`, die ein vollständiger Lauf
 * nicht mehr geliefert hat und die älter als die Schonfrist sind. Liefert die Suche gar nichts, obwohl solche Zeilen da sind,
 * wird keine `erledigt` und `leer` gemeldet: eher ein entzogenes Recht oder ein falsches Projekt als echtes Aufräumen.
 * @param {{ gelesen: Ticket[], vollstaendig: boolean, bestand: BestandZeile[], jetzt: string }} eingabe
 */
export function abgleichPlanen({ gelesen, vollstaendig, bestand, jetzt }) {
  const upserts = [...new Map(gelesen.map((t) => [t.id, t])).values()];
  const geliefert = new Set(upserts.map((t) => t.id));
  const grenze = Date.parse(jetzt) - SCHONFRIST_MINUTEN * 60_000;
  const verschwunden = !vollstaendig
    ? []
    : bestand
        .filter((z) => z.quelle === 'jira' && z.geloescht_am === null && z.status_kategorie !== 'erledigt')
        .filter((z) => !geliefert.has(z.id) && Date.parse(z.erstellt_am) <= grenze)
        .map((z) => z.id);
  const leer = upserts.length === 0 && verschwunden.length > 0;
  return { upserts, erledigt: leer ? [] : verschwunden, leer };
}

/**
 * Die Aufträge dieses Laufs: zuerst die nie bearbeiteten (in der Reihenfolge des Cockpits), dann die am längsten nicht
 * bearbeiteten. So sperren dauerhaft abgelehnte keine neuen aus, und jeder kommt wieder dran.
 * @template {{ id: string }} A
 * @param {A[]} auftraege @param {Record<string, string>} bearbeitet Nummer → Zeitpunkt der letzten Bearbeitung
 * @returns {A[]}
 */
export function auftraegeAuswaehlen(auftraege, bearbeitet) {
  const wann = (/** @type {A} */ a) => bearbeitet[a.id] ?? '';
  return [...auftraege].sort((a, b) => wann(a).localeCompare(wann(b))).slice(0, HOECHSTENS_AUFTRAEGE);
}

/**
 * Das Label, an dem das Ticket eines Auftrags wiedergefunden wird.
 * @param {string} instanz Kurzname der Cockpit-Instanz @param {string} id Nummer des Auftrags
 */
export function auftragLabel(instanz, id) {
  const name = instanz.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 100);
  if (name === '') throw new Error('Einstellung instanz fehlt');
  return `cockpit-${name}-auftrag-${id}`;
}

/** Reiner Text als Atlassian-Dokumentformat: Leerzeilen trennen Absätze. @param {string} text */
function absaetze(text) {
  const sauber = text.replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');
  return sauber
    .split(/\n[ \t]*\n/)
    .map((absatz) => absatz.replace(/^\n+|\s+$/g, ''))
    .filter(Boolean)
    .map((absatz) => ({
      type: 'paragraph',
      content: absatz.split('\n').flatMap((zeile, i) => [
        ...(i === 0 ? [] : [{ type: 'hardBreak' }]),
        ...(zeile === '' ? [] : [{ type: 'text', text: zeile }]),
      ]),
    }));
}

/**
 * Der Rumpf für `POST /issue`: festes Zielprojekt und Typ, niemand zugewiesen (kein `assignee`), ein Label.
 * @param {Auftrag} auftrag @param {Einstellungen} einstellungen
 */
export function auftragNachJira(auftrag, einstellungen) {
  const herkunft = auftrag.von_modul === 'wissen' ? `Idee ${auftrag.vorgang_id}` : `${auftrag.von_modul} ${auftrag.vorgang_id}`;
  return {
    fields: {
      project: { key: einstellungen.zielProjekt },
      issuetype: { name: einstellungen.vorgangstyp },
      summary: kuerzen(einzeilig(auftrag.inhalt.titel) || '(ohne Titel)', 255),
      labels: [auftragLabel(einstellungen.instanz, auftrag.id)],
      description: {
        type: 'doc',
        version: 1,
        content: [...absaetze(auftrag.inhalt.beschreibung ?? ''), ...absaetze(`Aus dem Cockpit, ${herkunft}`)],
      },
    },
  };
}

/**
 * Was mit einem angenommenen Auftrag zu tun ist. `gefunden`: Schlüssel des Tickets, `null` = Jira kennt keines,
 * `undefined` = Suche gescheitert. `auftrag.angenommen` ist der Stand VOR diesem Lauf.
 * @param {{ auftrag: Pick<Auftrag, 'angenommen'>, gefunden: string | null | undefined, wartetSeit: string | null, jetzt: string }} eingabe
 * @returns {'anlegen' | 'melden' | 'warten'}
 */
export function auftragSchritt({ auftrag, gefunden, wartetSeit, jetzt }) {
  if (typeof gefunden === 'string') return 'melden';
  if (gefunden === undefined) return 'warten';
  if (wartetSeit === null) return auftrag.angenommen ? 'warten' : 'anlegen';
  return Date.parse(jetzt) - Date.parse(wartetSeit) >= WARTEZEIT_MINUTEN * 60_000 ? 'anlegen' : 'warten';
}

/** @param {unknown} status */
export function istAblehnung(status) {
  return ABLEHNUNGEN.includes(Number(status));
}

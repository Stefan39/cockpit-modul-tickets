// @ts-check
/**
 * Baut die n8n-Vorlage `vorlagen/tickets-sync.n8n.json` (`npm run vorlage`): Knoten und Verbindungen stehen hier, die Logik
 * kommt aus `vorlagen/tickets.js` und `vorlagen/knoten/*.js` (eingebettet ohne `import`/`export`), die SQL aus
 * `vorlagen/sql/`. Ein Test prüft, dass die eingecheckte Datei genau dem entspricht, was dieses Skript erzeugt.
 *
 * In die Vorlage gehören nur Platzhalter: Adressen im Knoten „Einstellungen“, Zugänge als Credential-Namen. Keine Geheimnisse.
 * Projekte und Vorgangstyp stehen nicht hier, sondern im Cockpit („Einrichten“); der Agent holt sie bei jedem Lauf.
 *
 * **Reihenfolge:** `executionOrder: v1` arbeitet Verzweigungen nacheinander ab, die obere zuerst. Darauf beruhen die
 * Abzweige hinter „Tickets schreiben“ (erst alle Aufträge, dann Sperre freigeben) und hinter „Störung“ (erst melden, dann
 * den Lauf als gescheitert beenden). Deshalb die Knoten nicht beliebig verschieben.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { ABLEHNUNGEN } from '../vorlagen/tickets.js';

const WURZEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const VORLAGE_DATEI = path.join(WURZEL, 'vorlagen', 'tickets-sync.n8n.json');

/** @param {string} datei relativ zur Wurzel */
function lesen(datei) {
  return readFileSync(path.join(WURZEL, datei), 'utf8');
}

/**
 * Macht aus einem ES-Modul Code für einen n8n-Code-Knoten: ohne `// @ts-check`, ohne `import`-Zeilen, ohne `export`.
 * @param {string} quelle
 */
export function codeEinbetten(quelle) {
  return quelle
    .split('\n')
    .filter((zeile) => zeile !== '// @ts-check' && !zeile.startsWith('import '))
    .map((zeile) => zeile.replace(/^export /, ''))
    .join('\n')
    .trim();
}

/** @param {string} datei in `vorlagen/knoten/` */
function codeKnoten(datei) {
  const teile = [
    `// Erzeugt von scripts/vorlage-bauen.mjs (npm run vorlage) aus vorlagen/tickets.js und vorlagen/knoten/${datei}. Nicht hier ändern.`,
    codeEinbetten(lesen('vorlagen/tickets.js')),
    codeEinbetten(lesen(`vorlagen/knoten/${datei}`)),
    'return knoten();',
  ];
  return { type: 'n8n-nodes-base.code', typeVersion: 2, parameters: { jsCode: `${teile.join('\n\n')}\n` } };
}

const E = "$('Einstellungen').first().json";
const AUFTRAG = "$('Aufträge').item.json";
const JIRA = `'https://api.atlassian.com/ex/jira/' + ${E}.cloudId + '/rest/api/3`;
const FELDER = 'summary,project,issuetype,status,priority,assignee,duedate,created,updated';
const ANTWORT = { response: { response: { fullResponse: true, neverError: true } }, timeout: 30_000 };
const EINZELN = { batching: { batch: { batchSize: 1, batchInterval: 250 } } };

/** @param {string} pfad */
const jira = (pfad) => `={{ ${JIRA}${pfad}' }}`;
/** @param {string} pfad Teil hinter der Adresse des Cockpits, als JavaScript-Ausdruck */
const cockpit = (pfad) => `={{ ${E}.cockpitUrl + ${pfad} }}`;

/**
 * @param {'jira' | 'cockpit'} zugang
 * @param {Record<string, unknown>} parameters
 */
function http(zugang, parameters) {
  const [art, name] = zugang === 'jira' ? ['httpBasicAuth', 'Jira (tickets-sync)'] : ['httpHeaderAuth', 'Cockpit tickets-sync'];
  return {
    type: 'n8n-nodes-base.httpRequest',
    typeVersion: 4.2,
    onError: 'continueRegularOutput',
    credentials: { [art]: { name } },
    parameters: { authentication: 'genericCredentialType', genericAuthType: art, ...parameters },
  };
}

/**
 * Die eine Suche beider Stellen: `GET /search/jql`.
 * @param {string} jql Ausdruck @param {string} maxResults @param {string} fields @param {Record<string, unknown>} options
 */
function suche(jql, maxResults, fields, options) {
  return http('jira', {
    url: jira('/search/jql'),
    sendQuery: true,
    queryParameters: { parameters: [{ name: 'jql', value: `={{ ${jql} }}` }, { name: 'maxResults', value: maxResults }, { name: 'fields', value: fields }] },
    options,
  });
}

/** @param {string} rumpf Ausdruck für den JSON-Rumpf */
const json = (rumpf) => ({ method: 'POST', sendBody: true, specifyBody: 'json', jsonBody: `={{ ${rumpf} }}` });

/**
 * @param {string} datei in `vorlagen/sql/`
 * @param {string} [parameter] Ausdrücke, durch Komma getrennt
 * @param {Record<string, unknown>} [weiter]
 */
function postgres(datei, parameter, weiter = {}) {
  return {
    type: 'n8n-nodes-base.postgres',
    typeVersion: 2.6,
    credentials: { postgres: { name: 'Cockpit DB tickets-sync' } },
    parameters: {
      operation: 'executeQuery',
      query: lesen(`vorlagen/sql/${datei}`),
      options: { queryBatching: 'independently', ...(parameter === undefined ? {} : { queryReplacement: parameter }) },
    },
    ...weiter,
  };
}

/** Im Zweig der Aufträge: ein gescheitertes Item geht nur an „Datenbankfehler“, die anderen laufen weiter. */
const JE_AUFTRAG = { onError: 'continueErrorOutput' };

/** @param {string} bedingung */
function wenn(bedingung) {
  return {
    type: 'n8n-nodes-base.if',
    typeVersion: 2.2,
    parameters: {
      conditions: {
        options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
        conditions: [{ id: 'wenn', leftValue: `={{ ${bedingung} }}`, rightValue: '', operator: { type: 'boolean', operation: 'true', singleValue: true } }],
        combinator: 'and',
      },
      options: {},
    },
  };
}

/** Die Platzhalter im Knoten „Einstellungen“. */
export const EINSTELLUNGEN = {
  cloudId: '<cloud-id>',
  jiraSeite: '<jira-seite>',
  cockpitUrl: '<cockpit-adresse>',
  instanz: '<instanz>',
};

const NOTIZ = `## Tickets-Abgleich (tickets-sync)

Liest offene Jira-Tickets in das Cockpit-Modul „Tickets“ und legt für Aufträge aus dem Cockpit je ein Ticket an, alle 5 Minuten.

**Vor dem Aktivieren:**
1. Im Cockpit unter Verwaltung → Module → Tickets → „Einrichten“: Domain des Ticketsystems, Projekte, Zielprojekt und Art neuer Tickets eintragen, dann ein Token erzeugen.
2. Knoten „Einstellungen“ ausfüllen (Cloud-ID, Adresse der Jira-Seite, Cockpit, Instanz).
3. Zugänge anlegen und an JEDEM HTTP- und Postgres-Knoten prüfen: \`Jira (tickets-sync)\`, \`Cockpit tickets-sync\` (das Token aus „Einrichten“), \`Cockpit DB tickets-sync\`.

Einrichten und Störungen: \`docs/handbuch/betreuer/tickets.md\` im Modul-Repo.

Die Logik steht in den Code-Knoten und wird mit \`npm run vorlage\` aus dem Modul-Repo erzeugt — dort ändern, nicht hier.`;

/** Baut die Vorlage als Text (JSON, zwei Leerzeichen Einzug, Zeilenende am Schluss). */
export function vorlageBauen() {
  const gemeldet = wenn('$json.statusCode === 200');
  /** Knoten mit Position [Spalte, Zeile]; Zeile 0 ist oben und läuft bei Verzweigungen zuerst. @type {[string, [number, number], Record<string, unknown>][]} */
  const liste = [
    ['Notiz', [-1, -3], { type: 'n8n-nodes-base.stickyNote', typeVersion: 1, parameters: { content: NOTIZ, width: 620, height: 440 } }],
    ['Alle 5 Minuten', [0, 0], { type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2, parameters: { rule: { interval: [{ field: 'minutes', minutesInterval: 5 }] } } }],
    ['Einstellungen', [1, 0], {
      type: 'n8n-nodes-base.set',
      typeVersion: 3.4,
      parameters: { assignments: { assignments: Object.entries(EINSTELLUNGEN).map(([name, value]) => ({ id: name, name, value, type: 'string' })) }, options: {} },
    }],
    ['Modul-Einstellungen', [2, 0], http('cockpit', { url: cockpit("'/intern/modul/einstellungen?modul=tickets'"), options: ANTWORT })],
    ['Suche vorbereiten', [3, 0], codeKnoten('suche.js')],
    ['Einstellungen da?', [4, 0], wenn('$json.grund === undefined')],
    ['Sperre nehmen', [5, 0], postgres('sperre-nehmen.sql', '={{ $execution.id }}')],
    ['Sperre frei?', [6, 0], wenn('$json.frei === true')],
    ['Jira lesen', [7, 0], suche("$('Suche vorbereiten').first().json.jql", '100', FELDER, {
      ...ANTWORT,
      pagination: {
        pagination: {
          paginationMode: 'updateAParameterInEachRequest',
          parameters: { parameters: [{ type: 'qs', name: 'nextPageToken', value: '={{ $response.body.nextPageToken }}' }] },
          // Muss bei jedem Fehlerstatus wahr sein: sonst bricht n8n trotz `neverError` ab.
          paginationCompleteWhen: 'other',
          completeExpression: '={{ $response.statusCode !== 200 || !$response.body.nextPageToken }}',
          limitPagesFetched: true,
          maxRequests: 50,
        },
      },
    })],
    ['Bestand lesen', [8, 0], postgres('bestand-lesen.sql', undefined, { executeOnce: true, alwaysOutputData: true })],
    ['Abgleich', [9, 0], codeKnoten('abgleich.js')],
    ['Tickets schreiben', [10, 0], postgres('tickets-schreiben.sql', '={{ $json.schreiben_base64 }},{{ $execution.id }}')],

    ['Aufträge holen', [11, 0], { ...http('cockpit', { url: cockpit("'/intern/vorgaenge/auftraege?an=tickets'"), options: ANTWORT }), executeOnce: true }],
    ['Reihenfolge lesen', [12, 0], postgres('reihenfolge-lesen.sql', undefined, { executeOnce: true })],
    ['Aufträge', [12.5, 0], codeKnoten('auftraege.js')],
    ['Annehmen', [13, 0], http('cockpit', {
      method: 'POST',
      // Ohne Rumpf und ohne Content-Type, sonst lehnt das Cockpit ab.
      url: cockpit("'/intern/vorgaenge/auftraege/' + $json.id + '/angenommen?modul=tickets'"),
      options: { ...ANTWORT, ...EINZELN },
    })],
    ['Angenommen?', [14, 0], wenn('$json.statusCode === 200')],
    ['Label suchen', [15, 0], suche(`${AUFTRAG}.jql`, '2', 'summary', { ...ANTWORT, ...EINZELN })],
    ['Merker lesen', [16, 0], postgres('merker-lesen.sql', `={{ ${AUFTRAG}.id }}`, JE_AUFTRAG)],
    ['Schritt', [17, 0], codeKnoten('schritt.js')],
    ['Merker schreiben', [18, 0], postgres('merker-schreiben.sql', '={{ $json.merker_base64 }},{{ $execution.id }}', JE_AUFTRAG)],
    ['Anlegen?', [19, 0], wenn("$json.auftrag_id !== undefined && $json.schritt === 'anlegen'")],
    ['Jira anlegen', [20, -1], http('jira', { url: jira('/issue'), ...json("JSON.stringify($('Schritt').item.json.rumpf)"), options: { ...ANTWORT, ...EINZELN } })],
    ['Angelegt?', [21, -1], wenn('$json.statusCode === 201 && Boolean($json.body && $json.body.key)')],
    ['Schlüssel merken', [22, -2], postgres('schluessel-merken.sql', `={{ ${AUFTRAG}.id }},{{ $json.body.key }}`, JE_AUFTRAG)],
    ['Angelegtes melden', [23, -2], http('cockpit', meldung("$('Jira anlegen').item.json.body.key"))],
    ['Angelegtes gemeldet?', [24, -2], gemeldet],
    ['Abgelehnt?', [22, -1], wenn(`[${ABLEHNUNGEN.join(', ')}].includes($json.statusCode)`)],
    ['Ablehnung prüfen', [23, -1], postgres('ablehnung-pruefen.sql', `={{ ${AUFTRAG}.id }}`, JE_AUFTRAG)],
    ['Noch nicht gemeldet?', [24, -1], wenn('$json.neu === true')],
    ['Ablehnung melden', [25, -1], http('cockpit', {
      url: cockpit("'/intern/ereignis'"),
      ...json(`JSON.stringify({ schluessel: 'tickets.auftrag-gescheitert', daten: { titel: 'Jira hat das Ticket zu Auftrag ' + ${AUFTRAG}.id + ' abgelehnt (HTTP ' + $('Jira anlegen').item.json.statusCode + ')', auftrag: ${AUFTRAG}.id } })`),
      options: { ...ANTWORT, ...EINZELN },
    })],
    ['Ablehnung angenommen?', [26, -1], wenn('$json.statusCode === 201')],
    ['Ablehnung vermerken', [27, -1], postgres('ablehnung-vermerken.sql', `={{ ${AUFTRAG}.id }}`, JE_AUFTRAG)],
    ['Gefunden?', [20, 1], wenn("$json.auftrag_id !== undefined && $json.schritt === 'melden'")],
    ['Gefundenes melden', [23, 1], http('cockpit', meldung('$json.schluessel'))],
    ['Gefundenes gemeldet?', [24, 1], gemeldet],
    ['Ticket eintragen', [25, 0], postgres('ticket-eintragen.sql', `={{ $('Schritt').item.json.neu_base64 }},{{ $json.body.schluessel }}`, JE_AUFTRAG)],

    ['Eingetragen?', [26, 0], wenn('$json.geschrieben !== undefined')],
    ['Datenbankfehler', [21, 2], { type: 'n8n-nodes-base.noOp', typeVersion: 1, parameters: {} }],

    ['Sperre freigeben', [11, 4], postgres('sperre-freigeben.sql', '={{ $execution.id }}', { alwaysOutputData: true })],
    ['Störung', [12, 4], codeKnoten('stoerung.js')],
    ['Störung prüfen', [13, 4], postgres('stoerung-pruefen.sql', "={{ $('Störung').first().json.zeile }},{{ $('Störung').first().json.behoben }}")],
    ['Störung neu?', [14, 4], wenn('$json.neu === true')],
    ['Störung melden', [15, 4], http('cockpit', { url: cockpit("'/intern/ereignis'"), ...json("JSON.stringify($('Störung').first().json.rumpf)"), options: ANTWORT })],
    ['Störung angenommen?', [16, 4], wenn('$json.statusCode === 201')],
    ['Störung vermerken', [17, 4], postgres('stoerung-vermerken.sql', "={{ $('Störung').first().json.zeile }}")],
    ['Lauf gestört', [13, 5], { type: 'n8n-nodes-base.stopAndError', typeVersion: 1, parameters: { errorMessage: "={{ 'tickets-sync gestört: ' + $('Störung').first().json.grund }}" } }],
  ];
  const knoten = liste.map(([name, [spalte, zeile], rest], i) => ({ name, id: `tickets-sync-${String(i + 1).padStart(2, '0')}`, position: [spalte * 220, zeile * 200], ...rest }));

  /** @param {...(string | string[])} ausgaenge je Ausgang ein Ziel oder mehrere */
  const nach = (...ausgaenge) => ({ main: ausgaenge.map((ziele) => [ziele].flat().map((node) => ({ node, type: 'main', index: 0 }))) });
  /** Postgres-Knoten im Zweig der Aufträge: Ausgang 0 wie angegeben, Fehlerausgang an „Datenbankfehler“. @param {string[]} ziele */
  const jeAuftrag = (...ziele) => nach(ziele, 'Datenbankfehler');
  const connections = {
    'Alle 5 Minuten': nach('Einstellungen'),
    Einstellungen: nach('Modul-Einstellungen'),
    'Modul-Einstellungen': nach('Suche vorbereiten'),
    'Suche vorbereiten': nach('Einstellungen da?'),
    'Einstellungen da?': nach('Sperre nehmen', 'Störung'),
    'Sperre nehmen': nach('Sperre frei?'),
    'Sperre frei?': nach('Jira lesen'),
    'Jira lesen': nach('Bestand lesen'),
    'Bestand lesen': nach('Abgleich'),
    Abgleich: nach('Tickets schreiben'),
    'Tickets schreiben': nach(['Aufträge holen', 'Sperre freigeben']),
    'Aufträge holen': nach('Reihenfolge lesen'),
    'Reihenfolge lesen': nach('Aufträge'),
    Aufträge: nach('Annehmen'),
    Annehmen: nach('Angenommen?'),
    'Angenommen?': nach('Label suchen'),
    'Label suchen': nach('Merker lesen'),
    'Merker lesen': jeAuftrag('Schritt'),
    Schritt: nach('Merker schreiben'),
    'Merker schreiben': jeAuftrag('Anlegen?'),
    'Anlegen?': nach('Jira anlegen', 'Gefunden?'),
    'Jira anlegen': nach('Angelegt?'),
    'Angelegt?': nach('Schlüssel merken', 'Abgelehnt?'),
    'Schlüssel merken': jeAuftrag('Angelegtes melden'),
    'Angelegtes melden': nach('Angelegtes gemeldet?'),
    'Angelegtes gemeldet?': nach('Ticket eintragen'),
    'Abgelehnt?': nach('Ablehnung prüfen'),
    'Ablehnung prüfen': jeAuftrag('Noch nicht gemeldet?'),
    'Noch nicht gemeldet?': nach('Ablehnung melden'),
    'Ablehnung melden': nach('Ablehnung angenommen?'),
    'Ablehnung angenommen?': nach('Ablehnung vermerken'),
    'Ablehnung vermerken': jeAuftrag(),
    'Ticket eintragen': jeAuftrag('Eingetragen?'),
    'Eingetragen?': nach([], 'Datenbankfehler'),
    'Gefunden?': nach('Gefundenes melden'),
    'Gefundenes melden': nach('Gefundenes gemeldet?'),
    'Gefundenes gemeldet?': nach('Ticket eintragen'),
    'Sperre freigeben': nach('Störung'),
    Störung: nach(['Störung prüfen', 'Lauf gestört']),
    'Störung prüfen': nach('Störung neu?'),
    'Störung neu?': nach('Störung melden'),
    'Störung melden': nach('Störung angenommen?'),
    'Störung angenommen?': nach('Störung vermerken'),
  };

  const workflow = {
    name: 'Tickets-Abgleich (tickets-sync)',
    nodes: knoten,
    connections,
    // Kürzer als die Sperre (15 Minuten): ein Lauf endet, bevor ein zweiter sie nehmen kann.
    settings: { executionOrder: 'v1', executionTimeout: 600 },
    pinData: {},
    active: false,
  };
  return `${JSON.stringify(workflow, null, 2)}\n`;
}

/** `POST …/erledigt`. @param {string} schluessel Ausdruck: aus „Merker schreiben“ (gefunden) bzw. der Antwort von Jira (angelegt) */
function meldung(schluessel) {
  return {
    url: cockpit(`'/intern/vorgaenge/auftraege/' + ${AUFTRAG}.id + '/erledigt?modul=tickets'`),
    ...json(`JSON.stringify({ schluessel: ${schluessel}, url: ${E}.jiraSeite.replace(/\\/+$/, '') + '/browse/' + ${schluessel} })`),
    options: { ...ANTWORT, ...EINZELN },
  };
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  writeFileSync(VORLAGE_DATEI, vorlageBauen());
  process.stderr.write(`geschrieben: ${path.relative(WURZEL, VORLAGE_DATEI)}\n`);
}

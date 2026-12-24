/**
 * Führt die n8n-Vorlage so weit aus wie n8n selbst, soweit sie es nutzt: `executionOrder: v1` (Verzweigungen nacheinander,
 * die obere zuerst), Items mit Herkunft (`$('Knoten').item`), Code-, IF-, Set-, Postgres- und HTTP-Knoten samt Blättern.
 * Postgres und HTTP stellt der Aufrufer. Kein Testfall.
 */
export interface Antwort {
  readonly statusCode: number;
  readonly headers: Record<string, string>;
  readonly body: unknown;
}

export interface Anfrage {
  readonly knoten: string;
  readonly methode: string;
  readonly url: URL;
  /** Zugang, wie ihn der Knoten nennt. */
  readonly zugang: string;
  readonly rumpf: string | undefined;
}

export interface Umgebung {
  readonly http: (anfrage: Anfrage) => Promise<Antwort>;
  readonly sql: (query: string, parameter: string[]) => Promise<Record<string, unknown>[]>;
  readonly lauf: string;
  /** Nach diesem Knoten bricht der Lauf ab, als stürzte n8n ab (seine Wirkung ist geschehen). */
  readonly absturzNach?: string;
  /**
   * Dieser Knoten scheitert als Ganzes (Verbindung weg, Zugang nicht ladbar). Mit `onError: continue…` reicht n8n dann die
   * Eingabe-Items unverändert an Ausgang 0 weiter, sonst endet der Lauf.
   */
  readonly wirftGanz?: string | undefined;
}

interface Knoten {
  readonly name: string;
  readonly type: string;
  readonly position: [number, number];
  readonly parameters: Record<string, unknown>;
  readonly credentials?: Record<string, { name: string }>;
  readonly executeOnce?: boolean;
  readonly alwaysOutputData?: boolean;
  readonly onError?: string;
}

export interface Workflow {
  readonly name: string;
  readonly active: boolean;
  readonly nodes: Knoten[];
  readonly connections: Record<string, { main: { node: string }[][] }>;
  readonly settings: Record<string, unknown>;
}

type Json = Record<string, unknown>;
interface Item {
  readonly json: Json;
  readonly herkunft: ReadonlyMap<string, Json>;
}

export class Absturz extends Error {}

export async function ausfuehren(workflow: Workflow, umgebung: Umgebung): Promise<Set<string>> {
  const ausgaben = new Map<string, Item[]>();
  const knoten = new Map(workflow.nodes.map((k) => [k.name, k]));

  function dollar(eingabe: Item[], aktuell: Item | undefined): (name: string) => unknown {
    return (name) => {
      const eigene = (): Item[] => {
        const items = ausgaben.get(name);
        if (items === undefined) throw new Error(`Knoten ${name} wurde nicht ausgeführt`);
        return items;
      };
      const herkunft = (item: Item | undefined): { json: Json } => {
        const json = item?.herkunft.get(name);
        if (json === undefined) throw new Error(`Keine Herkunft aus ${name}`);
        return { json };
      };
      return {
        get isExecuted() {
          return ausgaben.has(name);
        },
        first: () => eigene()[0] ?? { json: {} },
        all: () => eigene(),
        get item() {
          return herkunft(aktuell);
        },
        itemMatching: (i: number) => herkunft(eingabe[i]),
      };
    };
  }

  /** `=…{{ Ausdruck }}…`: nur ein Ausdruck liefert seinen Wert, sonst wird Text daraus. */
  function wert(vorlage: unknown, eingabe: Item[], item: Item): unknown {
    if (typeof vorlage !== 'string' || !vorlage.startsWith('=')) return vorlage;
    const rechnen = (ausdruck: string): unknown => {
      const lauf = new Function('$', '$json', '$execution', '$response', `return (${ausdruck});`) as (...a: unknown[]) => unknown;
      return lauf(dollar(eingabe, item), item.json, { id: umgebung.lauf }, undefined);
    };
    const text = vorlage.slice(1);
    const ganz = /^\{\{((?:(?!\{\{)[\s\S])*)\}\}$/.exec(text);
    return ganz?.[1] !== undefined ? rechnen(ganz[1]) : text.replace(/\{\{([\s\S]*?)\}\}/g, (_, a: string) => String(rechnen(a)));
  }

  async function anfrage(k: Knoten, eingabe: Item[], item: Item): Promise<Json[]> {
    const p = k.parameters;
    let url: URL;
    try {
      url = new URL(String(wert(p.url, eingabe, item)));
    } catch (fehler) {
      if (k.onError !== 'continueRegularOutput') throw fehler;
      return [{ error: { message: String(fehler) } }];
    }
    const query = (p.queryParameters as { parameters: { name: string; value: string }[] } | undefined)?.parameters ?? [];
    for (const { name, value } of query) url.searchParams.set(name, String(wert(value, eingabe, item)));
    const options = p.options as {
      response: { response: { fullResponse: boolean; neverError: boolean } };
      pagination?: { pagination: { parameters: { parameters: { name: string; value: string }[] }; completeExpression: string; maxRequests: number } };
    };
    const blaettern = options.pagination?.pagination;
    const rumpf = p.sendBody === true ? String(wert(p.jsonBody, eingabe, item)) : undefined;
    const seiten: Json[] = [];
    let vorige: Antwort | undefined;
    for (;;) {
      for (const { name, value } of blaettern?.parameters.parameters ?? []) {
        // Vor der ersten Anfrage gibt es keine Antwort; n8n lässt den Parameter dann weg.
        const naechster = vorige === undefined ? undefined : (new Function('$response', `return (${value.slice(3, -2)});`) as (r: Antwort) => unknown)(vorige);
        if (typeof naechster === 'string') url.searchParams.set(name, naechster);
      }
      try {
        vorige = await umgebung.http({ knoten: k.name, methode: String(p.method ?? 'GET'), url: new URL(url), zugang: Object.values(k.credentials ?? {})[0]?.name ?? '', rumpf });
      } catch (fehler) {
        if (fehler instanceof Absturz || k.onError !== 'continueRegularOutput') throw fehler;
        return [{ error: { message: String(fehler) } }];
      }
      seiten.push({ statusCode: vorige.statusCode, headers: vorige.headers, body: vorige.body });
      if (blaettern === undefined || seiten.length >= blaettern.maxRequests) return seiten;
      const fertig = (new Function('$response', `return (${blaettern.completeExpression.slice(3, -2)});`) as (r: Antwort) => unknown)(vorige);
      if (fertig === true) return seiten;
      // Wie n8n: bei einem Fehlerstatus weiterblättern bricht trotz `neverError` ab.
      if (vorige.statusCode >= 300) return [{ error: { message: `HTTP ${String(vorige.statusCode)}` } }];
    }
  }

  const kind = (item: Item, name: string, json: Json): Item => ({ json, herkunft: new Map([...item.herkunft, [name, json]]) });

  /** Die Ausgänge eines Knotens. */
  async function knotenLauf(k: Knoten, alle: Item[]): Promise<Item[][]> {
    const eingabe = k.executeOnce === true ? alle.slice(0, 1) : alle;
    const typ = k.type.replace('n8n-nodes-base.', '');
    const erste = eingabe[0];
    if (erste === undefined) return [[]];
    if (typ === 'scheduleTrigger') return [[kind(erste, k.name, {})]];
    if (typ === 'set') {
      const felder = (k.parameters.assignments as { assignments: { name: string; value: string }[] }).assignments;
      return [eingabe.map((item) => kind(item, k.name, Object.fromEntries(felder.map((f) => [f.name, f.value]))))];
    }
    if (typ === 'if') {
      const bedingung = (k.parameters.conditions as { conditions: { leftValue: string }[] }).conditions[0]?.leftValue;
      const ja: Item[] = [];
      const nein: Item[] = [];
      for (const item of eingabe) {
        const ergebnis = wert(bedingung, eingabe, item);
        if (typeof ergebnis !== 'boolean') throw new Error(`${k.name}: Bedingung ist kein Wahrheitswert (${String(ergebnis)})`);
        (ergebnis ? ja : nein).push(kind(item, k.name, item.json));
      }
      return [ja, nein];
    }
    if (typ === 'code') {
      const lauf = new Function('$', '$input', 'Buffer', String(k.parameters.jsCode)) as (...a: unknown[]) => { json: Json; pairedItem?: { item: number } }[];
      const items = lauf(dollar(eingabe, erste), { all: () => eingabe }, Buffer);
      return [items.map((i) => kind(eingabe[i.pairedItem?.item ?? 0] ?? erste, k.name, i.json))];
    }
    if (typ === 'postgres') {
      const options = k.parameters.options as { queryReplacement?: string };
      if (umgebung.wirftGanz === k.name) {
        if (!k.onError?.startsWith('continue')) throw new Error(`Datenbank: ${k.name}`);
        return [eingabe.map((item) => kind(item, k.name, item.json))];
      }
      const ergebnis: Item[] = [];
      const fehler: Item[] = [];
      for (const item of eingabe) {
        const ersetzt = options.queryReplacement === undefined ? undefined : wert(options.queryReplacement, eingabe, item);
        try {
          const zeilen = await umgebung.sql(String(k.parameters.query), ersetzt === undefined ? [] : String(ersetzt).split(','));
          // Wie n8n: eine Anweisung ohne Zeilen liefert `{ success: true }`.
          ergebnis.push(...(zeilen.length === 0 ? [{ success: true }] : zeilen).map((zeile) => kind(item, k.name, zeile)));
        } catch (ursache) {
          if (k.onError !== 'continueErrorOutput') throw ursache;
          fehler.push(kind(item, k.name, { error: String(ursache) }));
        }
      }
      return [ergebnis, fehler];
    }
    if (typ === 'httpRequest') {
      const ergebnis: Item[] = [];
      for (const item of eingabe) {
        ergebnis.push(...(await anfrage(k, eingabe, item)).map((json) => kind(item, k.name, json)));
      }
      return [ergebnis];
    }
    if (typ === 'noOp') return [eingabe.map((item) => kind(item, k.name, item.json))];
    if (typ === 'stopAndError') throw new Error(String(wert(k.parameters.errorMessage, eingabe, erste)));
    throw new Error(`Unbekannter Knotentyp ${typ}`);
  }

  async function weiter(name: string, eingabe: Item[]): Promise<void> {
    const k = knoten.get(name);
    if (k === undefined) throw new Error(`Knoten ${name} fehlt`);
    const ausgang = await knotenLauf(k, eingabe);
    ausgaben.set(name, ausgang.flat());
    if (umgebung.absturzNach === name) throw new Absturz(name);
    const ziele = (workflow.connections[name]?.main ?? []).flatMap((verbindungen, i) => verbindungen.map((v) => ({ name: v.node, items: ausgang[i] ?? [] })));
    ziele.sort((a, b) => (knoten.get(a.name)?.position[1] ?? 0) - (knoten.get(b.name)?.position[1] ?? 0));
    for (const ziel of ziele) {
      if (ziel.items.length > 0) await weiter(ziel.name, ziel.items);
    }
  }

  await weiter('Alle 5 Minuten', [{ json: {}, herkunft: new Map() }]);
  return new Set(ausgaben.keys());
}

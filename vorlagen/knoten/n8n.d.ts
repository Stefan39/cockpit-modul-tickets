/**
 * Was n8n einem Code-Knoten (JavaScript) bereitstellt, soweit die Knoten der Vorlage es nutzen. Nur für die Typprüfung der
 * Dateien in diesem Ordner; im Workflow stellt n8n die Werte selbst.
 */
interface N8nItem {
  json: Record<string, unknown>;
  pairedItem?: { item: number };
}

interface N8nKnotenDaten {
  readonly isExecuted: boolean;
  first(): N8nItem;
  all(): N8nItem[];
  itemMatching(index: number): N8nItem;
}

declare function $(knoten: string): N8nKnotenDaten;
declare const $input: { all(): N8nItem[] };

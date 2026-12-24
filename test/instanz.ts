/**
 * Eine Cockpit-Instanz für die Datenbank-Tests: die Rollen des Installers (angelegt mit `installer-sql`), Installieren über
 * den echten Installer des Kerns und Aufräumen. Kein Testfall.
 *
 * **Rollen gelten für den ganzen Server.** `tickets_modul` und `tickets_agent` heißen fest wie auf einer Instanz: die
 * Testdateien laufen deshalb nacheinander (`vitest.config.ts`), und nur auf einem eigenen PostgreSQL. Gehört eine der beiden
 * Modulrollen noch zu etwas außerhalb der Testdatenbank, bricht das Aufräumen ab, ohne etwas anzufassen.
 */
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { cliAusfuehren } from '@stefan39/cockpit/cli/befehle';
import { modulInstallieren, type InstallationErgebnis } from '@stefan39/cockpit/installer/einspielen';
import type { Paket } from '@stefan39/cockpit/installer/paket';
import { verbindenAlsErstellen } from '@stefan39/cockpit/installer/rollen';

export const KENNUNG = 'tickets';
const MODUL_ROLLEN = ['tickets_modul', 'tickets_agent'];

export interface Lauf {
  readonly code: number;
  readonly ausgabe: string;
  readonly fehler: string;
}

export interface Instanz {
  /** Superuser, zugleich der Pool des Kerns. */
  readonly pool: pg.Pool;
  /** Die Leserolle, mit der das Cockpit die Views installierter Module liest. */
  readonly leser: pg.Pool;
  /** Ein Server-Kommando des Kerns. */
  befehl(argumente: readonly string[], eingabe?: string): Promise<Lauf>;
  /** `installer-sql` ausgeben und als Superuser ausführen. */
  einrichten(schemata?: readonly string[]): Promise<void>;
  /** Bestätigter Antrag und Installer, wie bei „Installation beantragen“. */
  installieren(paket: Paket): Promise<InstallationErgebnis>;
  /** `agent-zugang tickets`: neues Passwort, angemeldeter Pool des Agenten. */
  agentZugang(): Promise<pg.Pool>;
  /** Modul samt Einstellungen und Token, Schema, alte Views und beide Modulrollen weg. */
  zuruecksetzen(): Promise<void>;
  abbauen(): Promise<void>;
}

/** Eine Verbindungsadresse mit anderer Rolle. */
export function adresseAls(url: string, rolle: string, passwort: string): string {
  const adresse = new URL(url);
  adresse.username = rolle;
  adresse.password = passwort;
  return adresse.toString();
}

/** Setzt die psql-Variablen ein: `:'name'` wird zum Literal. */
export function psqlEinsetzen(sql: string, werte: Readonly<Record<string, string>>): string {
  return sql.replace(/:'([a-z_]+)'/g, (_ganz, name: string) => pg.escapeLiteral(werte[name] ?? ''));
}

/** Bricht ab, wenn eine Modulrolle noch Rechte oder Objekte außerhalb der Testdatenbank hat. */
async function fremdeAusschliessen(pool: pg.Pool, rollen: readonly string[]): Promise<void> {
  const fremd = await pool.query<{ rolname: string }>(
    `SELECT DISTINCT r.rolname FROM pg_shdepend d JOIN pg_roles r ON r.oid = d.refobjid AND d.refclassid = 'pg_authid'::regclass
      WHERE r.rolname = ANY($1) AND d.dbid <> (SELECT oid FROM pg_database WHERE datname = current_database())`,
    [rollen],
  );
  if (fremd.rows.length > 0) {
    throw new Error(`Rollen ${fremd.rows.map((zeile) => zeile.rolname).join(', ')} gehören noch zu anderen Datenbanken: ein eigenes PostgreSQL verwenden.`);
  }
}

async function rollenEntfernen(pool: pg.Pool, rollen: readonly string[]): Promise<void> {
  const da = (await pool.query<{ rolname: string }>('SELECT rolname FROM pg_roles WHERE rolname = ANY($1)', [rollen])).rows
    .map((zeile) => pg.escapeIdentifier(zeile.rolname))
    .join(', ');
  if (da !== '') {
    await pool.query(`DROP OWNED BY ${da} CASCADE; DROP ROLE ${da};`);
  }
}

export async function instanzAnlegen(url: string): Promise<Instanz> {
  const lauf = `tk_${randomBytes(5).toString('hex')}`;
  const namen = { installer: `${lauf}_installer`, leser: `${lauf}_leser` };
  const werte = { installer_passwort: randomBytes(12).toString('hex'), leser_passwort: randomBytes(12).toString('hex') };
  const installerUrl = adresseAls(url, namen.installer, werte.installer_passwort);
  const leserUrl = adresseAls(url, namen.leser, werte.leser_passwort);
  const pool = new pg.Pool({ connectionString: url, max: 4 });
  const installer = new pg.Pool({ connectionString: installerUrl, max: 3 });
  const leser = new pg.Pool({ connectionString: leserUrl, max: 2 });
  const agenten: pg.Pool[] = [];
  const zugaenge = { installer, kern: pool, leserRolle: namen.leser, verbindenAls: verbindenAlsErstellen(installerUrl) };

  async function befehl(argumente: readonly string[], eingabe = ''): Promise<Lauf> {
    const ausgabe: string[] = [];
    const fehler: string[] = [];
    const code = await cliAusfuehren([...argumente], {
      pool,
      basisUrl: 'https://cockpit.example.org',
      ausgabe: (text) => ausgabe.push(text),
      fehlerausgabe: (text) => fehler.push(text),
      eingabeLesen: () => Promise.resolve(eingabe),
      installerUrl,
      leserUrl,
    });
    return { code, ausgabe: ausgabe.join('\n'), fehler: fehler.join('\n') };
  }

  async function einrichten(schemata: readonly string[] = []): Promise<void> {
    const sql = await befehl(['installer-sql', ...schemata.flatMap((schema) => ['--schema', schema])]);
    if (sql.code !== 0) {
      throw new Error(sql.fehler);
    }
    const client = await pool.connect();
    try {
      await client.query(psqlEinsetzen(sql.ausgabe, werte));
    } catch (fehler) {
      await client.query('ROLLBACK');
      throw fehler;
    } finally {
      client.release();
    }
  }

  /** Der Antrag zum Paket: geprüft, bestätigt und in Arbeit, wie ihn der Dienst des Installers übergibt. */
  async function antragAnlegen(paket: Paket): Promise<number> {
    await pool.query(`UPDATE cockpit.eingriff SET status = 'fehlgeschlagen' WHERE art = 'modul-installieren' AND status = 'laeuft'`);
    const pruefung = await pool.query<{ id: number }>(
      `INSERT INTO cockpit.modul_pruefung (quelle, version, angefragt_von) VALUES ($1, $2, 'konto-1') RETURNING id::int AS id`,
      [`github.com/${paket.quelle.besitzer}/${paket.quelle.repo}`, paket.version],
    );
    const pruefungId = pruefung.rows[0]?.id;
    await pool.query(
      `UPDATE cockpit.modul_pruefung SET status = 'geprueft', "commit" = $2, inhalt_summe = $3, manifest = $4::jsonb, schritte = '{}', fremd = $5 WHERE id = $1`,
      [pruefungId, paket.commit, paket.inhaltSumme, JSON.stringify({ kennung: KENNUNG }), paket.quelle.fremd],
    );
    const antrag = await pool.query<{ id: number }>(
      `INSERT INTO cockpit.eingriff (art, modul_kennung, pruefung_id, beantragt_von) VALUES ('modul-installieren', $1, $2, 'konto-1') RETURNING id::int AS id`,
      [KENNUNG, pruefungId],
    );
    const id = antrag.rows[0]?.id ?? 0;
    await pool.query(`UPDATE cockpit.eingriff SET status = 'freigegeben' WHERE id = $1`, [id]);
    await pool.query(`UPDATE cockpit.eingriff SET status = 'laeuft' WHERE id = $1`, [id]);
    return id;
  }

  /** Einstellungen und Token lassen sich sonst nicht entfernen; die nächste Testdatei soll sie nicht erben. */
  async function einstellungenUndTokenEntfernen(): Promise<void> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL session_replication_role = replica');
      await client.query('DELETE FROM cockpit.modul_einstellung WHERE modul_kennung = $1', [KENNUNG]);
      await client.query('DELETE FROM cockpit.api_token');
      await client.query('COMMIT');
    } finally {
      client.release();
    }
  }

  async function zuruecksetzen(): Promise<void> {
    await einstellungenUndTokenEntfernen();
    await pool.query('DELETE FROM cockpit.eingriff');
    await pool.query('DELETE FROM cockpit.modul_pruefung');
    await pool.query('DELETE FROM cockpit.modul WHERE kennung = $1', [KENNUNG]);
    await pool.query('DROP SCHEMA IF EXISTS tickets CASCADE');
    await pool.query('DROP VIEW IF EXISTS cockpit.v_modul_tickets_ticket, cockpit.v_modul_tickets_widget_meine, cockpit.v_modul_tickets_widget_status');
    await fremdeAusschliessen(pool, MODUL_ROLLEN);
    await rollenEntfernen(pool, MODUL_ROLLEN);
  }

  await zuruecksetzen();
  await einrichten();

  return {
    pool,
    leser,
    befehl,
    einrichten,
    installieren: async (paket) => modulInstallieren(zugaenge, paket, await antragAnlegen(paket)),
    agentZugang: async () => {
      const zugang = await befehl(['agent-zugang', KENNUNG]);
      const passwort = /nur jetzt sichtbar\):\s+(\S+)/.exec(zugang.ausgabe)?.[1];
      if (zugang.code !== 0 || passwort === undefined) {
        throw new Error(`agent-zugang scheiterte: ${zugang.fehler}`);
      }
      const agent = new pg.Pool({ connectionString: adresseAls(url, 'tickets_agent', passwort), max: 2 });
      agenten.push(agent);
      return agent;
    },
    zuruecksetzen,
    abbauen: async () => {
      await Promise.all([...agenten, installer, leser].map((offen) => offen.end()));
      await zuruecksetzen();
      await rollenEntfernen(pool, [namen.installer, namen.leser]);
      await pool.end();
    },
  };
}

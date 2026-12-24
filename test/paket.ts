/**
 * Das Paket, wie es der Installer des Kerns aus dem Repo holt, aber aus dem Arbeitsbaum gebaut: alle Dateien, die git
 * kennt oder kennen würde. Ohne Netz und ohne Datenbank. Kein Testfall.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';
import type { Paket } from '@stefan39/cockpit/installer/paket';

export const COMMIT = 'a'.repeat(40);

/** `wurzel`: der Arbeitsbaum oder der Ordner eines früheren Stands unter `fixtures/`. */
export function paketLesen(wurzel = '.'): Paket {
  const pfade = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: wurzel, encoding: 'utf8' })
    .split('\0')
    .filter((pfad) => pfad !== '' && existsSync(path.join(wurzel, pfad)))
    .sort();
  const roh = new Map(pfade.map((pfad) => [pfad, readFileSync(path.join(wurzel, pfad))]));
  const dateien = new Map(
    [...roh].filter(([pfad]) => pfad === 'cockpit-modul.yaml' || pfad.endsWith('.sql')).map(([pfad, inhalt]) => [pfad, inhalt.toString('utf8')]),
  );
  const summe = createHash('sha256');
  for (const [pfad, inhalt] of roh) {
    summe.update(`${pfad}\0`).update(inhalt).update('\n');
  }
  const { version } = parse(dateien.get('cockpit-modul.yaml') ?? '') as { version: string };
  return {
    quelle: { besitzer: 'Stefan39', repo: 'cockpit-modul-tickets', fremd: false },
    version,
    commit: COMMIT,
    inhaltSumme: summe.digest('hex'),
    dateien,
    roh,
    pfade,
  };
}

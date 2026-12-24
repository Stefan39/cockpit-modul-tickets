/**
 * Das Paket, wie es der Installer des Kerns aus dem Repo holt, aber aus dem Arbeitsbaum gebaut: alle Dateien, die git
 * kennt oder kennen würde. Ohne Netz und ohne Datenbank. Kein Testfall.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { parse } from 'yaml';
import type { Paket } from '@stefan39/cockpit/installer/paket';

export const COMMIT = 'a'.repeat(40);

export function paketLesen(): Paket {
  const pfade = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' })
    .split('\0')
    .filter((pfad) => pfad !== '' && existsSync(pfad))
    .sort();
  const dateien = new Map(
    pfade.filter((pfad) => pfad === 'cockpit-modul.yaml' || pfad.endsWith('.sql')).map((pfad) => [pfad, readFileSync(pfad, 'utf8')]),
  );
  const summe = createHash('sha256');
  for (const pfad of pfade) {
    summe.update(`${pfad}\0`).update(readFileSync(pfad)).update('\n');
  }
  const { version } = parse(dateien.get('cockpit-modul.yaml') ?? '') as { version: string };
  return {
    quelle: { besitzer: 'Stefan39', repo: 'cockpit-modul-tickets', fremd: false },
    version,
    commit: COMMIT,
    inhaltSumme: summe.digest('hex'),
    dateien,
    pfade,
  };
}

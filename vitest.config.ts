import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    // Die Datenbank-Einrichtung des Kerns: legt `*_test` und je Worker eine Kopie an und migriert sie mit den
    // Kern-Migrationen. Der Kern kommt teils als TypeScript-Quelle (`testen/*`) und muss von Vitest übersetzt werden.
    globalSetup: ['node_modules/@stefan39/cockpit/test/global-setup.ts'],
    server: { deps: { inline: [/@stefan39\/cockpit/] } },
    // Die Datenbank-Tests legen Rollen mit festen Namen an (`tickets_modul`, `tickets_agent`), und Rollen gelten für den
    // ganzen Server: eine Datei nach der anderen.
    fileParallelism: false,
    maxWorkers: 1,
    testTimeout: 15_000,
    hookTimeout: 60_000,
  },
});

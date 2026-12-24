import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    // Die Datenbank-Einrichtung des Kerns: legt `*_test` und je Worker eine Kopie an und migriert sie mit den
    // Kern-Migrationen. Der Kern kommt teils als TypeScript-Quelle (`testen/*`) und muss von Vitest übersetzt werden.
    globalSetup: ['node_modules/@stefan39/cockpit/test/global-setup.ts'],
    server: { deps: { inline: [/@stefan39\/cockpit/] } },
    fileParallelism: true,
    maxWorkers: 2,
    testTimeout: 15_000,
    hookTimeout: 30_000,
  },
});

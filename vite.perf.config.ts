import { defineConfig } from 'vite';

/** Bundles scripts/perf.ts for plain-Node performance measurement. */
export default defineConfig({
  logLevel: 'warn',
  build: {
    ssr: 'scripts/perf.ts',
    outDir: 'dist/perf',
    emptyOutDir: true,
    target: 'node22',
    minify: false,
    rollupOptions: { output: { entryFileNames: 'perf.mjs', format: 'es' } },
  },
});

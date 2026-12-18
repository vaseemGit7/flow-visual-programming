import { defineConfig } from 'vite';

/** Bundles the headless CLI (src/cli/bin.ts) into dist/cli/flow.mjs for Node 22. */
export default defineConfig({
  build: {
    ssr: 'src/cli/bin.ts',
    outDir: 'dist/cli',
    emptyOutDir: true,
    target: 'node22',
    minify: false,
    rollupOptions: { output: { entryFileNames: 'flow.mjs', format: 'es' } },
  },
});

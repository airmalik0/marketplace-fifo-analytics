// Bundles the Node entry point into dist/server.js. SQL files are inlined as text.
import { build } from 'esbuild';

await build({
  entryPoints: ['src/node/server.ts'],
  outfile: 'dist/server.js',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  loader: { '.sql': 'text' },
  jsx: 'automatic',
  jsxImportSource: 'hono/jsx',
  logLevel: 'warning',
});

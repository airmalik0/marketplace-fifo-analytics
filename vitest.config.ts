import { defineConfig } from 'vitest/config';

// .sql files are imported as plain text, the same way esbuild (Node build) and wrangler (Workers) do it.
export default defineConfig({
  plugins: [
    {
      name: 'sql-as-text',
      transform(code, id) {
        if (id.endsWith('.sql')) return { code: `export default ${JSON.stringify(code)};`, map: null };
        return null;
      },
    },
  ],
  oxc: { jsx: { runtime: 'automatic', importSource: 'hono/jsx' } },
  test: { include: ['test/**/*.test.ts', 'test/**/*.test.tsx'] },
});

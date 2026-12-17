import init from '../../migrations/0001_init.sql';
import { splitStatements, stmt, type Db } from './db';

/** Ordered list of migrations. A new module adds a file here; applied ones are never edited. */
export const MIGRATIONS: { version: string; sql: string }[] = [{ version: '0001_init', sql: init }];

/**
 * Applies pending migrations. Each migration and its schema_migrations row go in one batch,
 * so a failed migration leaves the database untouched (same behaviour on node:sqlite and D1).
 */
export async function migrate(db: Db): Promise<string[]> {
  await db.run(
    'CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)',
  );
  const applied = new Set(
    (await db.all<{ version: string }>('SELECT version FROM schema_migrations')).map((r) => r.version),
  );
  const done: string[] = [];
  for (const m of MIGRATIONS) {
    if (applied.has(m.version)) continue;
    try {
      await db.batch([
        ...splitStatements(m.sql).map((s) => stmt(s)),
        stmt('INSERT INTO schema_migrations (version, applied_at) VALUES (:v, :at)', {
          v: m.version,
          at: new Date().toISOString(),
        }),
      ]);
      done.push(m.version);
    } catch (e) {
      // Another instance may have applied it a moment ago (Workers start several isolates).
      const again = await db.first('SELECT 1 AS ok FROM schema_migrations WHERE version = :v', { v: m.version });
      if (!again) throw e;
    }
  }
  return done;
}

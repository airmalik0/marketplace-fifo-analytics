// One storage contract for both runtimes: node:sqlite (local, Docker, tests) and Cloudflare D1 (demo).
// SQL is written with named parameters (:from, :to); D1 only understands positional ones,
// so every query goes through toPositional() before it reaches the driver.

export type SqlValue = string | number | null;
export type Params = Record<string, SqlValue | undefined>;

export interface Stmt {
  sql: string;
  params?: Params;
}

export interface RunResult {
  changes: number;
  lastRowId: number;
}

export interface Db {
  all<T = Record<string, unknown>>(sql: string, params?: Params): Promise<T[]>;
  first<T = Record<string, unknown>>(sql: string, params?: Params): Promise<T | null>;
  run(sql: string, params?: Params): Promise<RunResult>;
  /** Runs all statements in one transaction: either everything is written or nothing. */
  batch(stmts: Stmt[]): Promise<void>;
  /** Runs a script of several statements without parameters. */
  exec(sql: string): Promise<void>;
}

export const stmt = (sql: string, params?: Params): Stmt => ({ sql, params });

/** Rewrites `:name` placeholders to `?1, ?2 ...` and returns the matching argument list. */
export function toPositional(sql: string, params: Params = {}): { sql: string; args: SqlValue[] } {
  const order: string[] = [];
  let out = '';
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i]!;
    if (ch === "'" || ch === '"') {
      const end = sql.indexOf(ch, i + 1);
      const stop = end === -1 ? sql.length : end + 1;
      out += sql.slice(i, stop);
      i = stop;
      continue;
    }
    if (ch === '-' && sql[i + 1] === '-') {
      const end = sql.indexOf('\n', i);
      const stop = end === -1 ? sql.length : end;
      out += sql.slice(i, stop);
      i = stop;
      continue;
    }
    if (ch === ':' && /[A-Za-z_]/.test(sql[i + 1] ?? '')) {
      let j = i + 1;
      while (j < sql.length && /\w/.test(sql[j]!)) j++;
      const name = sql.slice(i + 1, j);
      if (!(name in params)) throw new Error(`SQL parameter :${name} is not provided`);
      let idx = order.indexOf(name);
      if (idx === -1) idx = order.push(name) - 1;
      out += `?${idx + 1}`;
      i = j;
      continue;
    }
    out += ch;
    i++;
  }
  return { sql: out, args: order.map((n) => params[n] ?? null) };
}

/** Splits a migration file into single statements (no triggers or semicolons inside strings in our SQL). */
export function splitStatements(script: string): string[] {
  return script
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n')
    .split(/;\s*(?:\n|$)/)
    .map((s) => s.trim())
    .filter(Boolean);
}

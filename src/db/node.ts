import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { toPositional, type Db, type Params, type RunResult, type Stmt } from './db';

/** node:sqlite adapter. The driver is synchronous; the async interface keeps one contract with D1. */
export class NodeSqliteDb implements Db {
  readonly raw: DatabaseSync;

  constructor(path = ':memory:') {
    this.raw = new DatabaseSync(path);
    this.raw.exec('PRAGMA foreign_keys = ON');
    if (path !== ':memory:') this.raw.exec('PRAGMA journal_mode = WAL');
  }

  private prepare(sql: string, params?: Params) {
    const q = toPositional(sql, params);
    return { st: this.raw.prepare(q.sql), args: q.args as SQLInputValue[] };
  }

  async all<T>(sql: string, params?: Params): Promise<T[]> {
    const { st, args } = this.prepare(sql, params);
    return st.all(...args) as T[];
  }

  async first<T>(sql: string, params?: Params): Promise<T | null> {
    const { st, args } = this.prepare(sql, params);
    return (st.get(...args) as T | undefined) ?? null;
  }

  async run(sql: string, params?: Params): Promise<RunResult> {
    const { st, args } = this.prepare(sql, params);
    const r = st.run(...args);
    return { changes: Number(r.changes), lastRowId: Number(r.lastInsertRowid) };
  }

  async batch(stmts: Stmt[]): Promise<void> {
    this.raw.exec('BEGIN IMMEDIATE');
    try {
      for (const s of stmts) {
        const { st, args } = this.prepare(s.sql, s.params);
        st.run(...args);
      }
      this.raw.exec('COMMIT');
    } catch (e) {
      this.raw.exec('ROLLBACK');
      throw e;
    }
  }

  async exec(sql: string): Promise<void> {
    this.raw.exec(sql);
  }
}

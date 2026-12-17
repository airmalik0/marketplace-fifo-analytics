// Node entry point (local run and Docker): node:sqlite file database + @hono/node-server.
import { serve } from '@hono/node-server';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { NodeSqliteDb } from '../db/node';
import { createApp, prepare } from '../web/app';

const path = process.env.DB_PATH ?? 'data/app.db';
const port = Number(process.env.PORT ?? 8787);

mkdirSync(dirname(path), { recursive: true });
const db = new NodeSqliteDb(path);
await prepare(db);

const app = createApp(() => db);
serve({ fetch: app.fetch, port, hostname: '0.0.0.0' }, (info) => {
  console.log(`Analytics is up: http://localhost:${info.port} (database ${path})`);
});

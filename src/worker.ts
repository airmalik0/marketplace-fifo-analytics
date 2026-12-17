// Cloudflare Workers entry point (public demo): the same app on top of D1.
import type { Context } from 'hono';
import { D1Db, type D1Database } from './db/d1';
import { createApp } from './web/app';

const app = createApp((c: Context) => new D1Db((c.env as { DB: D1Database }).DB));

export default app;

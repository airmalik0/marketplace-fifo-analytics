// HTTP layer: server-rendered pages and a small JSON API. The same app runs on Node and on Cloudflare Workers;
// only the Db passed in differs.

import { Hono, type Context } from 'hono';
import { html } from 'hono/html';
import type { Child } from 'hono/jsx';
import { Refused, type CommitResult } from '../accounting/commit';
import {
  createProduct,
  createReceipt,
  createReturn,
  createSale,
  deleteReceipt,
  deleteReturn,
  deleteSale,
  updateReceipt,
  updateSale,
} from '../accounting/operations';
import { resetToSeed, seedIfEmpty } from '../accounting/seed';
import type { Db } from '../db/db';
import { migrate } from '../db/migrate';
import { details, METRICS, resolveFilters, summary, todayMsk, type Metric } from '../reports/reports';
import { flashFor, getReceiptRow, getSaleForm, journal, operationsData, productOptions, productsData } from './data';
import { DetailsPage } from './details';
import { echo, parseProduct, parseReceipt, parseReturn, parseSale, type Body, type Parsed } from './forms';
import { Layout } from './layout';
import { JournalPage, ProductsPage } from './misc';
import { EditPage, OperationsPage, receiptValues, saleValues, type FormState } from './operations';
import { SummaryPage } from './summary';
import { IntegrationsPage, integrationsData } from './integrations';
import { ADAPTERS, syncMarketplace } from '../integrations/sync';

type Env = { Variables: { db: Db } };
type C = Context<Env>;

export async function prepare(db: Db) {
  await migrate(db);
  await seedIfEmpty(db);
}

export function createApp(getDb: (c: Context) => Db) {
  const app = new Hono<Env>();
  let ready: Promise<void> | null = null;

  app.use(async (c, next) => {
    const db = getDb(c);
    // Migrations and the first seed run once per process (per isolate on Workers).
    ready ??= prepare(db).catch((e) => {
      ready = null;
      throw e;
    });
    await ready;
    c.set('db', db);
    await next();
  });

  const render = (c: C, title: string, node: Child, status: 200 | 404 | 409 | 422 | 500 = 200) =>
    c.html(html`<!DOCTYPE html>${(<Layout title={title} path={c.req.path}>{node}</Layout>)}`, status);

  const body = async (c: C) => (await c.req.parseBody()) as Body;
  const done = (c: C, to: string, r: CommitResult, anchor = '') => c.redirect(`${to}?done=${r.auditIds.join(',')}${anchor}`, 303);

  // ---------- dashboard and details ----------

  app.get('/', async (c) => {
    const db = c.var.db;
    const f = await resolveFilters(db, c.req.query());
    const flash = c.req.query('reset') ? 'Данные возвращены к тестовым из задания.' : null;
    return render(c, 'Сводка', <SummaryPage s={await summary(db, f)} flash={flash} />);
  });

  const metricOf = (v: string | undefined): Metric => (v && v in METRICS ? (v as Metric) : 'revenue');

  app.get('/details', async (c) => {
    const db = c.var.db;
    const f = await resolveFilters(db, c.req.query());
    const metric = metricOf(c.req.query('metric'));
    const pid = Number(c.req.query('product'));
    const product = Number.isInteger(pid) && pid > 0
      ? await db.first<{ id: number; name: string }>('SELECT id, name FROM product WHERE id = :id', { id: pid })
      : null;
    const d = await details(db, f, metric, product?.id ?? null);
    return render(c, METRICS[metric], <DetailsPage f={f} metric={metric} product={product} rows={d.rows} total={d.total} />);
  });

  // ---------- operations ----------

  const operationsPage = async (c: C, opts: { state?: FormState; error?: string | null; status?: 200 | 404 | 409 | 422 } = {}) => {
    const db = c.var.db;
    return render(
      c,
      'Операции',
      <OperationsPage
        d={await operationsData(db)}
        state={opts.state ?? null}
        flash={opts.error ? [] : await flashFor(db, c.req.query('done'))}
        error={opts.error}
        today={todayMsk()}
      />,
      opts.status ?? 200,
    );
  };

  app.get('/operations', (c) => operationsPage(c));

  /** Validates a form, runs the operation, and either redirects with a flash or shows the form again with errors. */
  async function handleCreate<T>(c: C, form: 'receipt' | 'sale' | 'return', parse: (b: Body) => Parsed<T>, run: (db: Db, v: T) => Promise<CommitResult>, anchor: string) {
    const b = await body(c);
    const p = parse(b);
    if (!p.value) return operationsPage(c, { state: { form, values: echo(b), errors: p.errors }, status: 422 });
    try {
      return done(c, '/operations', await run(c.var.db, p.value), anchor);
    } catch (e) {
      if (!(e instanceof Refused)) throw e;
      return operationsPage(c, { state: { form, values: echo(b), errors: [e.message] }, status: e.status });
    }
  }

  app.post('/operations/receipts', (c) => handleCreate(c, 'receipt', parseReceipt, createReceipt, '#receipts'));
  app.post('/operations/sales', (c) => handleCreate(c, 'sale', parseSale, createSale, '#sales'));
  app.post('/operations/returns', (c) => handleCreate(c, 'return', parseReturn, createReturn, '#returns'));

  const idParam = (c: C) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) throw new Refused('Запись не найдена', 404);
    return id;
  };

  app.get('/operations/receipts/:id/edit', async (c) => {
    const db = c.var.db;
    const r = await getReceiptRow(db, idParam(c));
    if (!r) throw new Refused('Поступление не найдено', 404);
    return render(c, 'Правка поступления', <EditPage kind="receipt" id={r.id} products={await productOptions(db)} values={receiptValues(r)} errors={[]} />);
  });

  app.get('/operations/sales/:id/edit', async (c) => {
    const db = c.var.db;
    const s = await getSaleForm(db, idParam(c));
    if (!s) throw new Refused('Продажа не найдена', 404);
    const note = s.external_id ? `Продажа пришла из API площадки (${s.external_id}). Правка сохранится, но если площадка позже изменит эту запись, синхронизация перезапишет её данными площадки.` : null;
    return render(c, 'Правка продажи', <EditPage kind="sale" id={s.id} products={await productOptions(db)} values={saleValues(s)} errors={[]} note={note} />);
  });

  async function handleUpdate<T>(c: C, kind: 'receipt' | 'sale', parse: (b: Body) => Parsed<T>, run: (db: Db, id: number, v: T) => Promise<CommitResult>, anchor: string) {
    const db = c.var.db;
    const id = idParam(c);
    const b = await body(c);
    const p = parse(b);
    const again = async (errors: string[], status: 404 | 409 | 422) =>
      render(c, 'Правка', <EditPage kind={kind} id={id} products={await productOptions(db)} values={echo(b)} errors={errors} />, status);
    if (!p.value) return again(p.errors, 422);
    try {
      return done(c, '/operations', await run(db, id, p.value), anchor);
    } catch (e) {
      if (!(e instanceof Refused)) throw e;
      return again([e.message], e.status);
    }
  }

  app.post('/operations/receipts/:id', (c) => handleUpdate(c, 'receipt', parseReceipt, updateReceipt, '#receipts'));
  app.post('/operations/sales/:id', (c) => handleUpdate(c, 'sale', parseSale, updateSale, '#sales'));

  const handleDelete = (run: (db: Db, id: number) => Promise<CommitResult>, anchor: string) => async (c: C) => {
    try {
      return done(c, '/operations', await run(c.var.db, idParam(c)), anchor);
    } catch (e) {
      if (!(e instanceof Refused)) throw e;
      return operationsPage(c, { error: e.message, status: e.status });
    }
  };

  app.post('/operations/receipts/:id/delete', handleDelete(deleteReceipt, '#receipts'));
  app.post('/operations/sales/:id/delete', handleDelete(deleteSale, '#sales'));
  app.post('/operations/returns/:id/delete', handleDelete(deleteReturn, '#returns'));

  // ---------- products, journal, reset ----------

  const productsPage = async (c: C, values: Record<string, string> = {}, errors: string[] = [], status: 200 | 422 = 200) => {
    const db = c.var.db;
    return render(
      c,
      'Товары',
      <ProductsPage rows={await productsData(db, todayMsk())} values={values} errors={errors} flash={errors.length ? [] : await flashFor(db, c.req.query('done'))} />,
      status,
    );
  };

  app.get('/products', (c) => productsPage(c));

  app.post('/products', async (c) => {
    const b = await body(c);
    const p = parseProduct(b);
    if (!p.value) return productsPage(c, echo(b), p.errors, 422);
    try {
      const r = await createProduct(c.var.db, p.value);
      return c.redirect(`/products?done=${r.auditId}`, 303);
    } catch (e) {
      if (!(e instanceof Refused)) throw e;
      return productsPage(c, echo(b), [e.message], 422);
    }
  });

  app.get('/integrations', async (c) => {
    const db = c.var.db;
    return render(c, 'Интеграции', <IntegrationsPage data={await integrationsData(db)} flash={await flashFor(db, c.req.query('done'))} />);
  });

  app.post('/integrations/:mp/sync', async (c) => {
    const mp = c.req.param('mp');
    if (mp !== 'ozon' && mp !== 'wb') throw new Refused('Такой площадки нет', 404);
    const b = await body(c);
    const iso = (v: unknown, d: string) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : d);
    const from = iso(b.from, '2026-12-01');
    const to = iso(b.to, '2026-12-31');
    const r = await syncMarketplace(c.var.db, ADAPTERS[mp], from <= to ? { from, to } : { from: to, to: from });
    return done(c, '/integrations', r.commit);
  });

  app.get('/journal', async (c) => render(c, 'Журнал', <JournalPage rows={await journal(c.var.db)} />));

  app.post('/reset', async (c) => {
    await resetToSeed(c.var.db);
    return c.redirect('/?reset=1', 303);
  });

  // ---------- JSON API ----------

  app.get('/api/summary', async (c) => {
    const db = c.var.db;
    const s = await summary(db, await resolveFilters(db, c.req.query()));
    return c.json({ money: 'kopecks', ...s });
  });

  app.get('/api/ledger', async (c) => {
    const db = c.var.db;
    const f = await resolveFilters(db, c.req.query());
    const metric = c.req.query('metric') ? metricOf(c.req.query('metric')) : null;
    const pid = Number(c.req.query('product'));
    const d = await details(db, f, metric, Number.isInteger(pid) && pid > 0 ? pid : null);
    return c.json({ money: 'kopecks', filters: f, metric, ...d });
  });

  app.notFound((c) => render(c as C, 'Не найдено', <p>Такой страницы нет. <a href="/">На сводку</a></p>, 404));

  app.onError((e, c) => {
    if (e instanceof Refused) return render(c as C, 'Ошибка', <div class="flash err">{e.message}</div>, e.status);
    console.error(e);
    return render(c as C, 'Ошибка', <div class="flash err">Что-то пошло не так. Данные не изменены: операции пишутся одной транзакцией.</div>, 500);
  });

  return app;
}

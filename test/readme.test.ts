// The numbers promised in README "Что проверить за 5 минут", step by step, through the HTTP app.
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/web/app';
import { freshDb } from './helpers';

const form = (data: Record<string, string>) => ({
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(data).toString(),
});

async function setup() {
  const db = await freshDb();
  const app = createApp(() => db);
  const kpi = async () => {
    const k = (await (await app.request('/api/summary')).json()).kpi;
    return [k.revenue, k.cogs, k.expenses, k.profit, k.margin, k.stockValue].map((v: number, i: number) => (i === 4 ? v : v / 100));
  };
  const post = async (path: string, data: Record<string, string> = {}) => {
    const res = await app.request(path, form(data));
    expect(res.status, path).toBe(303);
    return (await (await app.request(res.headers.get('location')!)).text()).replace(/\u00a0/g, ' ');
  };
  return { app, kpi, post };
}

describe('README checks', () => {
  it('1. base numbers', async () => {
    const { app, kpi } = await setup();
    expect(await kpi()).toEqual([6900, 4000, 1290, 1610, 23.3, 2800]);
    const page = (await (await app.request('/')).text()).replace(/\u00a0/g, ' ');
    expect(page).toContain('Закупки 6 800 ₽ = себестоимость 4 000 ₽ + остаток 2 800 ₽');
  });

  it('2. receipt dated 02.12, then a new price of the 01.12 lot', async () => {
    const { kpi, post } = await setup();
    const page = await post('/operations/receipts', { product: '1', date: '2026-12-02', qty: '2', unit_cost: '700' });
    expect(page).toContain('Пересчитано: себестоимость «Товар А» 2 800 ₽ → 2 200 ₽');
    expect(await kpi()).toEqual([6900, 3400, 1290, 2210, 32, 4800]);
    await post('/operations/receipts/1', { product: '1', date: '2026-12-01', qty: '1', unit_cost: '900' });
    expect(await kpi()).toEqual([6900, 3500, 1290, 2110, 30.6, 4800]);
  });

  it('3. return of 1 unit of sale #1', async () => {
    const { kpi, post } = await setup();
    const page = await post('/operations/returns', { sale: '1', date: '2026-12-08', qty: '1', return_logistics: '' });
    expect(page).toContain('Пересчитано: себестоимость «Товар А» 2 800 ₽ → 1 800 ₽');
    expect(await kpi()).toEqual([5400, 3000, 1290, 1110, 20.6, 3800]);
  });

  it('4. sync Ozon, then WB, then both again', async () => {
    const { kpi, post } = await setup();
    expect(await post('/integrations/ozon/sync')).toContain('получено 4, новых 1, изменено 0, без изменений 2, нераспознано 1');
    expect(await kpi()).toEqual([8100, 4600, 1510, 1990, 24.6, 2200]);
    expect(await post('/integrations/wb/sync')).toContain('логистика 50 ₽ → 80 ₽');
    expect(await kpi()).toEqual([8100, 4600, 1540, 1960, 24.2, 2200]);
    expect(await post('/integrations/ozon/sync')).toContain('новых 0, изменено 0');
    expect(await post('/integrations/wb/sync')).toContain('новых 0, изменено 0');
    expect(await kpi()).toEqual([8100, 4600, 1540, 1960, 24.2, 2200]);
  });
});

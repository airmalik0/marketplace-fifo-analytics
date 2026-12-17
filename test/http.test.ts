import { describe, expect, it } from 'vitest';
import { createApp } from '../src/web/app';
import { freshDb } from './helpers';

const appWith = async () => {
  const db = await freshDb();
  return { db, app: createApp(() => db) };
};

const form = (data: Record<string, string>) => ({
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(data).toString(),
});

describe('HTTP smoke', () => {
  it('every page answers 200', async () => {
    const { app } = await appWith();
    for (const path of [
      '/',
      '/?preset=dec2026&mp=ozon',
      '/details?metric=cogs&product=1',
      '/details?metric=stock',
      '/details?metric=profit&from=2026-12-06&to=2026-12-07',
      '/operations',
      '/operations/receipts/1/edit',
      '/operations/sales/1/edit',
      '/products',
      '/journal',
      '/integrations',
      '/api/summary',
      '/api/ledger?metric=revenue',
    ]) {
      const res = await app.request(path);
      expect(res.status, path).toBe(200);
    }
  });

  it('dashboard shows the assignment numbers', async () => {
    const { app } = await appWith();
    const text = (await (await app.request('/')).text()).replace(/\u00a0/g, ' ');
    for (const s of ['6 900 ₽', '4 000 ₽', '1 290 ₽', '1 610 ₽', '23,3 %', '2 800 ₽']) expect(text).toContain(s);
  });

  it('POST of a sale recalculates and shows the flash', async () => {
    const { app } = await appWith();
    const res = await app.request(
      '/operations/sales',
      form({ marketplace: 'wb', product: '2', date: '2026-12-09', qty: '1', unit_price: '1200', commission: '100', logistics: '50', advertising: '20' }),
    );
    expect(res.status).toBe(303);
    const page = (await (await app.request(res.headers.get('location')!)).text()).replace(/\u00a0/g, ' ');
    expect(page).toContain('Пересчитано: себестоимость «Товар Б» 1 200 ₽ → 1 800 ₽');
    const api = await (await app.request('/api/summary?from=2026-12-01&to=2026-12-31')).json();
    expect(api.kpi.revenue).toBe(690000 + 120000);
    expect(api.kpi.profit).toBe(161000 + 120000 - 60000 - 10000 - 5000 - 2000);
  });

  it('invalid form and a sale above stock answer 422 and write nothing', async () => {
    const { app, db } = await appWith();
    const bad = await app.request('/operations/sales', form({ marketplace: 'ozon', product: '1', date: '2026-13-01', qty: '0', unit_price: '-5' }));
    expect(bad.status).toBe(422);
    const html = await bad.text();
    expect(html).toContain('Количество: целое число больше нуля');
    expect(html).toContain('Дата: укажите дату');
    const over = await app.request('/operations/sales', form({ marketplace: 'ozon', product: '1', date: '2026-12-10', qty: '5', unit_price: '1500' }));
    expect(over.status).toBe(422);
    expect((await over.text()).replace(/\u00a0/g, ' ')).toContain('доступно 1 шт «Товар А»');
    expect((await db.first<{ n: number }>('SELECT COUNT(*) AS n FROM sale'))!.n).toBe(3);
  });

  it('sync buttons import operations and show the totals', async () => {
    const { app } = await appWith();
    const res = await app.request('/integrations/ozon/sync', form({ from: '2026-12-01', to: '2026-12-31' }));
    expect(res.status).toBe(303);
    const page = (await (await app.request(res.headers.get('location')!)).text()).replace(/\u00a0/g, ' ');
    expect(page).toContain('Ozon: получено 4, новых 1, изменено 0, без изменений 2, нераспознано 1');
    expect(page).toContain('Пересчитано: себестоимость «Товар Б» 1 200 ₽ → 1 800 ₽');
    expect(page).toContain('1745109999');
  });
});

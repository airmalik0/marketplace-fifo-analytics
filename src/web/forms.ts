// Form parsing and validation. Errors are in Russian and are shown next to the form with status 422.

import type { ReceiptInput, ReturnInput, SaleInput, ProductInput } from '../accounting/operations';

export type Body = Record<string, string | File | (string | File)[]>;

export interface Parsed<T> {
  value: T | null;
  errors: string[];
}

const str = (b: Body, k: string) => {
  const v = b[k];
  return typeof v === 'string' ? v.trim() : '';
};

class Collector {
  errors: string[] = [];

  int(b: Body, k: string, label: string): number {
    const s = str(b, k);
    if (!/^\d+$/.test(s) || Number(s) <= 0) {
      this.errors.push(`${label}: целое число больше нуля`);
      return 0;
    }
    return Number(s);
  }

  /** Rubles as typed ("1 500", "1500,50") to kopecks. Empty means 0 when optional. */
  money(b: Body, k: string, label: string, optional = false): number {
    const s = str(b, k).replace(/[\s\u00a0]/g, '').replace(',', '.');
    if (s === '' && optional) return 0;
    if (!/^\d+(\.\d{1,2})?$/.test(s)) {
      this.errors.push(`${label}: число не меньше нуля, например 1500 или 1500,50`);
      return 0;
    }
    return Math.round(Number(s) * 100);
  }

  date(b: Body, k: string): string {
    const s = str(b, k);
    const d = new Date(`${s}T00:00:00Z`);
    // Invalid Date throws in toISOString(), so check it first (2026-13-01 used to crash with 500).
    const ok = /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
    if (!ok) this.errors.push('Дата: укажите дату в формате ГГГГ-ММ-ДД');
    return s;
  }

  id(b: Body, k: string, label: string): number {
    const s = str(b, k);
    if (!/^\d+$/.test(s)) {
      this.errors.push(`${label}: выберите из списка`);
      return 0;
    }
    return Number(s);
  }

  text(b: Body, k: string, label: string, max = 100): string {
    const s = str(b, k);
    if (!s) this.errors.push(`${label}: заполните поле`);
    else if (s.length > max) this.errors.push(`${label}: не длиннее ${max} символов`);
    return s;
  }

  done<T>(value: T): Parsed<T> {
    return this.errors.length ? { value: null, errors: this.errors } : { value, errors: [] };
  }
}

export function parseReceipt(b: Body): Parsed<ReceiptInput> {
  const c = new Collector();
  return c.done({
    productId: c.id(b, 'product', 'Товар'),
    date: c.date(b, 'date'),
    qty: c.int(b, 'qty', 'Количество'),
    unitCost: c.money(b, 'unit_cost', 'Цена закупки'),
  });
}

export function parseSale(b: Body): Parsed<SaleInput> {
  const c = new Collector();
  const mp = str(b, 'marketplace');
  if (mp !== 'ozon' && mp !== 'wb') c.errors.push('Площадка: выберите Ozon или Wildberries');
  return c.done({
    marketplace: mp === 'wb' ? 'wb' : 'ozon',
    productId: c.id(b, 'product', 'Товар'),
    date: c.date(b, 'date'),
    qty: c.int(b, 'qty', 'Количество'),
    unitPrice: c.money(b, 'unit_price', 'Цена продажи'),
    commission: c.money(b, 'commission', 'Комиссия', true),
    logistics: c.money(b, 'logistics', 'Логистика', true),
    advertising: c.money(b, 'advertising', 'Реклама', true),
  });
}

export function parseReturn(b: Body): Parsed<ReturnInput> {
  const c = new Collector();
  return c.done({
    saleId: c.id(b, 'sale', 'Продажа'),
    date: c.date(b, 'date'),
    qty: c.int(b, 'qty', 'Количество'),
    returnLogistics: c.money(b, 'return_logistics', 'Обратная логистика', true),
  });
}

export function parseProduct(b: Body): Parsed<ProductInput> {
  const c = new Collector();
  const ozonSku = str(b, 'ozon_sku');
  const wbSku = str(b, 'wb_sku');
  if (ozonSku && !/^\d{1,20}$/.test(ozonSku)) c.errors.push('Ozon SKU: только цифры');
  if (wbSku && !/^\d{1,20}$/.test(wbSku)) c.errors.push('WB nm_id: только цифры');
  return c.done({ sku: c.text(b, 'sku', 'Артикул', 40), name: c.text(b, 'name', 'Название'), ozonSku, wbSku });
}

/** Values to put back into a form after an error (as typed). */
export const echo = (b: Body): Record<string, string> =>
  Object.fromEntries(Object.entries(b).filter(([, v]) => typeof v === 'string')) as Record<string, string>;

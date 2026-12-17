// Display helpers. Money is stored in kopecks; screens show rubles like "1 500 ₽".

const NBSP = '\u00a0';

const group = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);

export function rub(kopecks: number | null | undefined): string {
  if (kopecks === null || kopecks === undefined) return 'не определена';
  const sign = kopecks < 0 ? '\u2212' : '';
  const abs = Math.abs(Math.round(kopecks));
  const whole = Math.floor(abs / 100);
  const frac = abs % 100;
  return `${sign}${group(whole)}${frac ? ',' + String(frac).padStart(2, '0') : ''}${NBSP}₽`;
}

/** Margin in percent with one decimal, or null when there is no revenue. */
export function marginPct(profit: number, revenue: number): number | null {
  return revenue === 0 ? null : Math.round((profit / revenue) * 1000) / 10;
}

export const pct = (v: number | null | undefined) =>
  v === null || v === undefined ? '\u2212' : `${v.toFixed(1).replace('.', ',')}${NBSP}%`;

/** 2026-12-05 -> 05.12.2026 */
export const dateRu = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;

/** 2026-12-05 -> 05.12 */
export const dayMonth = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;

export const qty = (n: number) => `${group(n)}${NBSP}шт`;

/** ISO timestamp -> "17.12.2026 14:05 МСК" (Moscow is UTC+3 all year). */
export function timeMsk(isoTs: string | null | undefined): string {
  if (!isoTs) return 'не было';
  const d = new Date(new Date(isoTs).getTime() + 3 * 3600_000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getUTCDate())}.${p(d.getUTCMonth() + 1)}.${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())} МСК`;
}

export const MARKETPLACES = { ozon: 'Ozon', wb: 'Wildberries' } as const;
export type MarketplaceCode = keyof typeof MARKETPLACES;
export const mpName = (code: string) => MARKETPLACES[code as MarketplaceCode] ?? code;

export const EXPENSE_TYPES = {
  commission: 'Комиссия',
  logistics: 'Логистика',
  advertising: 'Реклама',
  return_logistics: 'Обратная логистика',
  storage: 'Хранение',
  other: 'Прочее',
} as const;
export type ExpenseType = keyof typeof EXPENSE_TYPES;
export const expenseName = (t: string | null) => (t ? (EXPENSE_TYPES[t as ExpenseType] ?? t) : '');

/** Russian plural: plural(4, ['строка', 'строки', 'строк']) -> 'строки'. */
export function plural(n: number, forms: [string, string, string]): string {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return forms[2];
  if (b === 1) return forms[0];
  if (b >= 2 && b <= 4) return forms[1];
  return forms[2];
}

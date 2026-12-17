import type { MarketplaceCode } from '../format';

export interface Period {
  from: string; // YYYY-MM-DD
  to: string;
}

/** One marketplace operation in our own shape. Money in kopecks. */
export interface ExternalSale {
  externalId: string;
  externalSku: string;
  date: string;
  qty: number;
  unitPrice: number;
  commission: number;
  logistics: number;
  advertising: number;
  /** How the marketplace names the item (article, title): helps to map an unknown id by hand. */
  title: string;
  /** The raw record as the marketplace sent it, kept for audit. */
  raw: unknown;
}

/**
 * A marketplace connector. fetchOperations returns the raw API answer, normalize maps it to our shape.
 * Adding a marketplace means writing one more adapter; nothing else in the system changes.
 */
export interface MarketplaceAdapter {
  code: MarketplaceCode;
  fetchOperations(period: Period): Promise<unknown>;
  normalize(raw: unknown): ExternalSale[];
}

/** Rubles from an API (number or "1500.00") to kopecks. */
export const kopecks = (v: unknown): number => Math.round(Number(v ?? 0) * 100);

/**
 * Hash of the fields that affect accounting. Equal hash = nothing to do on re-import;
 * a different hash means the marketplace changed the operation after the fact.
 */
export async function hashSale(s: Omit<ExternalSale, 'raw' | 'externalId' | 'title'>): Promise<string> {
  const canonical = JSON.stringify([s.date, s.externalSku, s.qty, s.unitPrice, s.commission, s.logistics, s.advertising]);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Marketplace timestamps are UTC; accounting days are Moscow days. */
export const mskDate = (ts: string) => {
  const t = Date.parse(/[zZ]|[+-]\d\d:\d\d$/.test(ts) ? ts : `${ts}+03:00`);
  if (Number.isNaN(t)) throw new Error(`Bad date in marketplace response: ${ts}`);
  return new Date(t + 3 * 3600_000).toISOString().slice(0, 10);
};

export const inPeriod = (date: string, p: Period) => date >= p.from && date <= p.to;

export class BadResponse extends Error {}

export function need<T>(cond: T, what: string): asserts cond {
  if (!cond) throw new BadResponse(`Unexpected marketplace response: ${what}`);
}

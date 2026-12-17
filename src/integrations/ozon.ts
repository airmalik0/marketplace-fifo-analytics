// Ozon adapter. In production fetchOperations calls POST https://api-seller.ozon.ru/v2/posting/fbo/list
// (and /v3/posting/fbs/list) with Client-Id and Api-Key headers, filter {since, to}, with.financial_data = true,
// paging by offset/limit. Here it reads a recorded, simplified answer from mock-api/ozon.

import mock from '../../mock-api/ozon/posting-fbo-list.json';
import { inPeriod, kopecks, mskDate, need, type ExternalSale, type MarketplaceAdapter, type Period } from './types';

interface OzonPosting {
  posting_number: string;
  status: string;
  in_process_at: string;
  products: { sku: number; offer_id: string; name: string; quantity: number; price: string }[];
  financial_data: {
    products: {
      product_id: number;
      commission_amount: number;
      item_services: Record<string, number>;
      advertising?: number;
    }[];
  };
}

export const ozon: MarketplaceAdapter = {
  code: 'ozon',

  async fetchOperations(period: Period) {
    const result = (mock.result as OzonPosting[]).filter((p) => inPeriod(mskDate(p.in_process_at), period));
    return { result };
  },

  normalize(raw: unknown): ExternalSale[] {
    const postings = (raw as { result?: OzonPosting[] }).result;
    need(Array.isArray(postings), 'Ozon: no result array');
    return postings
      .filter((p) => p.status === 'delivered')
      .flatMap((p) => {
        need(p.posting_number && Array.isArray(p.products) && p.financial_data, `Ozon posting ${p.posting_number}`);
        return p.products.map((item) => {
          const fin = p.financial_data.products.find((f) => f.product_id === item.sku);
          need(fin, `Ozon posting ${p.posting_number}: no financial data for sku ${item.sku}`);
          const logistics = Object.entries(fin.item_services)
            .filter(([k]) => k.includes('logistic') || k.includes('deliv'))
            .reduce((s, [, v]) => s + Math.abs(v), 0);
          return {
            // One posting may hold several products, so the id is posting + sku.
            externalId: `${p.posting_number}/${item.sku}`,
            externalSku: String(item.sku),
            date: mskDate(p.in_process_at),
            qty: item.quantity,
            unitPrice: kopecks(item.price),
            commission: kopecks(Math.abs(fin.commission_amount)),
            logistics: kopecks(logistics),
            advertising: kopecks(Math.abs(fin.advertising ?? 0)),
            title: `${item.offer_id} ${item.name}`,
            raw: p,
          };
        });
      });
  },
};

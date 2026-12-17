// Wildberries adapter. In production fetchOperations calls
// GET https://statistics-api.wildberries.ru/api/v5/supplier/reportDetailByPeriod?dateFrom=&dateTo=&rrdid=
// with the Authorization token, paging by rrd_id. The real report spreads one sale over several rows
// (sale, logistics, deductions); the recorded answer in mock-api/wb keeps one row per sale with the same field names.

import mock from '../../mock-api/wb/report-detail-by-period.json';
import { inPeriod, kopecks, mskDate, need, type ExternalSale, type MarketplaceAdapter, type Period } from './types';

interface WbRow {
  srid: string;
  nm_id: number;
  sa_name: string;
  subject_name: string;
  doc_type_name: string;
  quantity: number;
  retail_price_withdisc_rub: number;
  ppvz_sales_commission: number;
  delivery_rub: number;
  deduction: number;
  sale_dt: string;
}

export const wb: MarketplaceAdapter = {
  code: 'wb',

  async fetchOperations(period: Period) {
    return (mock as WbRow[]).filter((r) => inPeriod(mskDate(r.sale_dt), period));
  },

  normalize(raw: unknown): ExternalSale[] {
    need(Array.isArray(raw), 'WB: report is not an array');
    return (raw as WbRow[])
      .filter((r) => r.doc_type_name === 'Продажа')
      .map((r) => {
        need(r.srid && r.nm_id && r.quantity > 0, `WB row ${r.srid}`);
        return {
          externalId: r.srid,
          externalSku: String(r.nm_id),
          date: mskDate(r.sale_dt),
          qty: r.quantity,
          unitPrice: kopecks(r.retail_price_withdisc_rub),
          commission: kopecks(r.ppvz_sales_commission),
          logistics: kopecks(r.delivery_rub),
          advertising: kopecks(r.deduction),
          title: `${r.sa_name} ${r.subject_name}`,
          raw: r,
        };
      });
  },
};

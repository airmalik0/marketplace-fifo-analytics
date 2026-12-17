import type { FC } from 'hono/jsx';
import { dateRu, mpName, plural } from '../format';
import { METRICS, type DetailRow, type Filters, type Metric } from '../reports/reports';
import { Money } from './layout';
import { FilterBar, qs } from './summary';

export const DetailsPage: FC<{
  f: Filters;
  metric: Metric;
  product: { id: number; name: string } | null;
  rows: DetailRow[];
  total: number;
}> = ({ f, metric, product, rows, total }) => (
  <div>
    <h1>
      {METRICS[metric]}: {metric === 'stock' ? 'из каких партий' : 'из каких операций'}
    </h1>
    <p class="sub">
      {metric === 'stock' ? `Остатки на ${dateRu(f.to)}` : `Период с ${dateRu(f.from)} по ${dateRu(f.to)}`}. Итог внизу
      совпадает с цифрой на <a href={`/?${qs(f)}`}>сводке</a>.
    </p>
    <div class="tabs">
      {(Object.keys(METRICS) as Metric[]).map((m) => (
        <a href={`/details?${qs(f, { metric: m, product: product?.id })}`} class={m === metric ? 'on' : ''}>
          {METRICS[m]}
        </a>
      ))}
    </div>
    <div class="chips">
      {product && (
        <span class="chip">
          {product.name} · <a href={`/details?${qs(f, { metric })}`}>все товары</a>
        </span>
      )}
      {f.mp && (
        <span class="chip">
          {mpName(f.mp)} · <a href={`/details?${qs({ ...f, mp: null }, { metric, product: product?.id })}`}>обе площадки</a>
        </span>
      )}
    </div>
    <FilterBar f={f} action="/details" metric={metric} product={product?.id} />
    <section class="card">
      <table>
        <thead>
          <tr>
            <th>Дата</th>
            <th>Операция</th>
            <th>Товар</th>
            <th>Площадка</th>
            <th>Статья</th>
            <th>Расчёт</th>
            <th class="num">{metric === 'profit' ? 'Влияние на прибыль' : 'Сумма'}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr>
              <td class="date">{dateRu(r.date)}</td>
              <td>
                <a href={`/operations#${r.opType}-${r.opId}`}>{r.operation}</a>
              </td>
              <td>{r.product}</td>
              <td>{r.marketplace}</td>
              <td>{r.article}</td>
              <td class="muted">{r.formula}</td>
              <td class="num">
                <Money v={r.amount} sign={metric === 'profit'} />
              </td>
            </tr>
          ))}
          {rows.length === 0 && (
            <tr>
              <td colspan={7} class="muted">
                Операций нет
              </td>
            </tr>
          )}
        </tbody>
        <tfoot>
          <tr>
            <td colspan={6}>
              Итого: {rows.length} {plural(rows.length, ['строка', 'строки', 'строк'])}
            </td>
            <td class="num">
              <Money v={total} />
            </td>
          </tr>
        </tfoot>
      </table>
    </section>
  </div>
);

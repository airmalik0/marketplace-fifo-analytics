import type { FC } from 'hono/jsx';
import { dateRu, dayMonth, mpName, pct, qty as fmtQty, rub, timeMsk } from '../format';
import type { Filters, Metric, Summary } from '../reports/reports';
import { Money } from './layout';

/** Query string for links that keep the current filters. */
export function qs(f: Pick<Filters, 'from' | 'to' | 'mp'>, extra: Record<string, string | number | null | undefined> = {}) {
  const p = new URLSearchParams();
  p.set('from', f.from);
  p.set('to', f.to);
  if (f.mp) p.set('mp', f.mp);
  for (const [k, v] of Object.entries(extra)) if (v !== null && v !== undefined && v !== '') p.set(k, String(v));
  return p.toString();
}

const detailsHref = (f: Filters, metric: Metric, extra: Record<string, string | number | null> = {}) =>
  `/details?${qs(f, { metric, ...extra })}`;

export const FilterBar: FC<{ f: Filters; action: string; metric?: string; product?: number | null }> = ({ f, action, metric, product }) => {
  const keep = (preset: string) => {
    const p = new URLSearchParams({ preset });
    if (f.mp) p.set('mp', f.mp);
    if (metric) p.set('metric', metric);
    if (product) p.set('product', String(product));
    return `${action}?${p}`;
  };
  return (
    <form class="filters" method="get" action={action}>
      <div class="presets">
        <a href={keep('all')} class={f.preset === 'all' ? 'on' : ''}>Всё время</a>
        <a href={keep('dec2026')} class={f.preset === 'dec2026' ? 'on' : ''}>Декабрь 2026</a>
        <a href={keep('7d')} class={f.preset === '7d' ? 'on' : ''}>Последние 7 дней</a>
      </div>
      <label>
        с
        <input type="date" name="from" value={f.from} />
      </label>
      <label>
        по
        <input type="date" name="to" value={f.to} />
      </label>
      <label>
        Площадка
        <select name="mp">
          <option value="">Все</option>
          <option value="ozon" selected={f.mp === 'ozon'}>Ozon</option>
          <option value="wb" selected={f.mp === 'wb'}>Wildberries</option>
        </select>
      </label>
      {metric && <input type="hidden" name="metric" value={metric} />}
      {product && <input type="hidden" name="product" value={String(product)} />}
      <button type="submit">Показать</button>
    </form>
  );
};

const Kpi: FC<{ href: string; label: string; value: string; hint: string; cls?: string }> = (p) => (
  <a class="kpi" href={p.href}>
    <div class="label">{p.label}</div>
    <div class={`value ${p.cls ?? ''}`}>{p.value}</div>
    <div class="hint">{p.hint}</div>
  </a>
);

const Bar: FC<{ v: number; max: number }> = ({ v, max }) => (
  <div class="bar">
    <i class={v < 0 ? 'neg' : ''} style={`width:${max ? Math.max(2, Math.round((Math.abs(v) / max) * 100)) : 0}%`} />
  </div>
);

export const SummaryPage: FC<{ s: Summary; flash?: string | null }> = ({ s, flash }) => {
  const f = s.filters;
  const k = s.kpi;
  const maxProfit = Math.max(0, ...s.products.map((p) => Math.abs(p.profit)));
  const maxMp = Math.max(0, ...s.marketplaces.map((p) => Math.abs(p.profit)));
  const maxExpense = Math.max(0, ...s.expenses.flatMap((e) => e.cells.map((c) => c.amount)));
  const c = s.control;
  return (
    <div class="stack">
      <div>
        <h1>Сводка</h1>
        <p class="sub">
          Период с {dateRu(f.from)} по {dateRu(f.to)}
          {f.mp ? `, только ${mpName(f.mp)}` : ', обе площадки'}. Любая цифра открывает операции, из которых она сложилась.
        </p>
        {flash && <div class="flash ok">{flash}</div>}
        <FilterBar f={f} action="/" />
        <div class="kpis">
          <Kpi href={detailsHref(f, 'revenue')} label="Выручка" value={rub(k.revenue)} hint={`${fmtQty(k.qty)} продано за вычетом возвратов`} />
          <Kpi href={detailsHref(f, 'cogs')} label="Себестоимость FIFO" value={rub(k.cogs)} hint="по партиям закупки, старые первыми" />
          <Kpi href={detailsHref(f, 'expense')} label="Расходы маркетплейсов" value={rub(k.expenses)} hint="комиссия, логистика, реклама" />
          <Kpi href={detailsHref(f, 'profit')} label="Прибыль" value={rub(k.profit)} hint="выручка − себестоимость − расходы" cls={k.profit < 0 ? 'neg' : 'pos'} />
          <Kpi href={detailsHref(f, 'profit')} label="Маржинальность" value={pct(k.margin)} hint="прибыль / выручка" />
          <Kpi href={detailsHref(f, 'stock')} label="Деньги в остатках" value={rub(k.stockValue)} hint={`товар на складе на ${dateRu(f.to)}`} />
        </div>
      </div>

      <div class="control">
        <b>Контроль данных</b>
        <span class={c.balanced ? 'ok-dot' : 'warn-dot'}>
          Закупки {rub(c.purchases)} = себестоимость {rub(c.cogsToDate)} + остаток {rub(c.stockValue)}
          {c.balanced ? '' : ': не сходится'}
        </span>
        <span class={c.shortages.length ? 'warn-dot' : 'ok-dot'}>
          {c.shortages.length ? (
            <a href={`/operations#sales`}>
              Продаж без партии: {c.shortages.length} ({fmtQty(c.shortages.reduce((a, x) => a + x.qty, 0))}, себестоимость не определена)
            </a>
          ) : (
            'Все продажи обеспечены партиями'
          )}
        </span>
        <span class={c.unmatched ? 'warn-dot' : 'ok-dot'}>
          {c.unmatched ? <a href="/integrations">Нераспознанных артикулов: {c.unmatched}</a> : 'Нераспознанных артикулов нет'}
        </span>
        <span class="muted">Синхронизация: {timeMsk(c.lastSync)}</span>
      </div>

      <div class="grid g2">
        <section class="card wide">
          <h2>Товары по прибыли</h2>
          <table>
            <thead>
              <tr>
                <th>Товар</th>
                <th class="num">Продано</th>
                <th class="num">Выручка</th>
                <th class="num">Себестоимость</th>
                <th class="num">Расходы</th>
                <th class="num">Прибыль</th>
                <th class="num">Маржа</th>
              </tr>
            </thead>
            <tbody>
              {s.products.map((p) => (
                <tr>
                  <td>
                    <a href={detailsHref(f, 'profit', { product: p.productId })}>{p.name}</a>
                    <Bar v={p.profit} max={maxProfit} />
                  </td>
                  <td class="num">{fmtQty(p.qty)}</td>
                  <td class="num"><a href={detailsHref(f, 'revenue', { product: p.productId })}>{rub(p.revenue)}</a></td>
                  <td class="num"><a href={detailsHref(f, 'cogs', { product: p.productId })}>{rub(p.cogs)}</a></td>
                  <td class="num"><a href={detailsHref(f, 'expense', { product: p.productId })}>{rub(p.expenses)}</a></td>
                  <td class="num"><Money v={p.profit} sign /></td>
                  <td class="num">{pct(p.margin)}</td>
                </tr>
              ))}
              {s.products.length === 0 && (
                <tr>
                  <td colspan={7} class="muted">За период продаж нет</td>
                </tr>
              )}
            </tbody>
          </table>
        </section>

        <section class="card">
          <h2>Площадки</h2>
          <table>
            <thead>
              <tr>
                <th>Площадка</th>
                <th class="num">Выручка</th>
                <th class="num">Себестоимость</th>
                <th class="num">Расходы</th>
                <th class="num">Прибыль</th>
                <th class="num">Маржа</th>
              </tr>
            </thead>
            <tbody>
              {s.marketplaces.map((m) => (
                <tr>
                  <td>
                    <a href={`/details?${qs({ ...f, mp: m.code }, { metric: 'profit' })}`}>{m.name}</a>
                    <Bar v={m.profit} max={maxMp} />
                  </td>
                  <td class="num">{rub(m.revenue)}</td>
                  <td class="num">{rub(m.cogs)}</td>
                  <td class="num">{rub(m.expenses)}</td>
                  <td class="num"><Money v={m.profit} sign /></td>
                  <td class="num">{pct(m.margin)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section class="card">
          <h2>Расходы: где больше</h2>
          <p class="sub small">Сумма и доля от выручки площадки. Самая крупная статья подсвечена.</p>
          <table>
            <thead>
              <tr>
                <th>Статья</th>
                {s.marketplaces.map((m) => (
                  <th class="num">{m.name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {s.expenses.map((e) => (
                <tr>
                  <td>{e.name}</td>
                  {e.cells.map((cell) => (
                    <td class={`num ${cell.amount === maxExpense && maxExpense > 0 ? 'hot' : ''}`}>
                      <a href={`/details?${qs({ ...f, mp: cell.code }, { metric: 'expense' })}`}>{rub(cell.amount)}</a>
                      <div class="muted small">{pct(cell.share)} выручки</div>
                    </td>
                  ))}
                </tr>
              ))}
              {s.expenses.length === 0 && (
                <tr>
                  <td class="muted">Расходов за период нет</td>
                </tr>
              )}
            </tbody>
          </table>
        </section>

        <section class="card wide">
          <h2>Остатки на {dateRu(f.to)}</h2>
          <p class="sub small">Склад общий для обеих площадок. Стоимость по ценам партий, которые ещё не проданы.</p>
          <table>
            <thead>
              <tr>
                <th>Товар и партии</th>
                <th class="num">Остаток</th>
                <th class="num">Стоимость</th>
              </tr>
            </thead>
            <tbody>
              {s.stock.map((p) => (
                <tr>
                  <td>
                    <a href={detailsHref(f, 'stock', { product: p.productId })}>{p.name}</a>
                    <ul class="lots">
                      {p.lots.map((l) => (
                        <li>
                          партия от {dayMonth(l.date)}: {fmtQty(l.remaining)} × {rub(l.unit_cost)}
                        </li>
                      ))}
                    </ul>
                  </td>
                  <td class="num">{fmtQty(p.qty)}</td>
                  <td class="num">{rub(p.value)}</td>
                </tr>
              ))}
              {s.stock.length === 0 && (
                <tr>
                  <td colspan={3} class="muted">Склад пуст</td>
                </tr>
              )}
            </tbody>
            <tfoot>
              <tr>
                <td>Итого</td>
                <td class="num">{fmtQty(s.stock.reduce((a, p) => a + p.qty, 0))}</td>
                <td class="num">{rub(k.stockValue)}</td>
              </tr>
            </tfoot>
          </table>
        </section>
      </div>
    </div>
  );
};

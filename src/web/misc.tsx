import type { FC } from 'hono/jsx';
import { qty as fmtQty, rub, timeMsk } from '../format';
import { Errors, Flash } from './layout';

const SOURCE: Record<string, string> = { manual: 'вручную', seed: 'тестовые данные', ozon: 'Ozon API', wb: 'WB API' };

export const ProductsPage: FC<{
  rows: { id: number; sku: string; name: string; ozon: string | null; wb: string | null; stock_qty: number; stock_value: number }[];
  values: Record<string, string>;
  errors: string[];
  flash: string[];
}> = ({ rows, values, errors, flash }) => (
  <div class="stack">
    <div>
      <h1>Товары</h1>
      <p class="sub">
        Один товар в нашем учёте, у каждой площадки свой ID. По этим ID синхронизация узнаёт товар в ответах API.
      </p>
      <Flash ok={flash} />
    </div>
    <section class="card">
      <table>
        <thead>
          <tr>
            <th>Артикул</th>
            <th>Название</th>
            <th>Ozon SKU</th>
            <th>WB nm_id</th>
            <th class="num">Остаток сегодня</th>
            <th class="num">Стоимость остатка</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr>
              <td>{p.sku}</td>
              <td>{p.name}</td>
              <td>{p.ozon ?? <span class="muted">нет</span>}</td>
              <td>{p.wb ?? <span class="muted">нет</span>}</td>
              <td class="num">{fmtQty(p.stock_qty)}</td>
              <td class="num">{rub(p.stock_value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
    <form class="card" method="post" action="/products">
      <h2>Новый товар</h2>
      <div class="form">
        <label>
          Артикул
          <input name="sku" value={values.sku ?? ''} placeholder="C-001" required />
        </label>
        <label>
          Название
          <input name="name" value={values.name ?? ''} placeholder="Товар В" required />
        </label>
        <label>
          Ozon SKU
          <input name="ozon_sku" inputmode="numeric" value={values.ozon_sku ?? ''} />
        </label>
        <label>
          WB nm_id
          <input name="wb_sku" inputmode="numeric" value={values.wb_sku ?? ''} />
        </label>
        <div class="full">
          <button type="submit">Добавить товар</button>
        </div>
      </div>
      <Errors errors={errors} />
    </form>
  </div>
);

export const JournalPage: FC<{
  rows: { id: number; created_at: string; action: string; entity: string; product_name: string | null; summary: string; cogs_before: number | null; cogs_after: number | null; source: string }[];
}> = ({ rows }) => (
  <div>
    <h1>Журнал изменений</h1>
    <p class="sub">Кто и что поменял и как от этого изменилась себестоимость товара. Последние 300 записей.</p>
    <section class="card">
      <table>
        <thead>
          <tr>
            <th>Когда</th>
            <th>Источник</th>
            <th>Что произошло</th>
            <th class="num">Себестоимость товара: было → стало</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr>
              <td class="date">{timeMsk(r.created_at)}</td>
              <td>{SOURCE[r.source] ?? r.source}</td>
              <td class="text">{r.summary}</td>
              <td class="num">
                {r.cogs_after === null ? (
                  ''
                ) : (
                  <>
                    {r.product_name}: {r.cogs_before === null ? 'нет' : rub(r.cogs_before)} → {rub(r.cogs_after)}
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  </div>
);

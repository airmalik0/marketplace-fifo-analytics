import type { FC } from 'hono/jsx';
import type { Db } from '../db/db';
import { dateRu, mpName, qty as fmtQty, rub, timeMsk } from '../format';
import { Flash } from './layout';

export async function integrationsData(db: Db) {
  const [runs, unmatched] = await Promise.all([
    db.all<{ id: number; marketplace_code: string; period_from: string; period_to: string; finished_at: string; fetched: number; inserted: number; updated: number; unchanged: number; unmatched: number }>(
      'SELECT * FROM import_run ORDER BY id DESC LIMIT 50',
    ),
    db.all<{ marketplace_code: string; external_id: string; external_sku: string; payload: string; updated_at: string }>(
      "SELECT marketplace_code, external_id, external_sku, payload, updated_at FROM external_record WHERE status = 'unmatched' ORDER BY updated_at DESC",
    ),
  ]);
  return { runs, unmatched };
}

const SOURCES = [
  {
    code: 'ozon',
    api: 'POST /v2/posting/fbo/list с financial_data',
    file: 'mock-api/ozon/posting-fbo-list.json',
    what: 'отправления: posting_number, sku и offer_id, цена, комиссия, логистика',
  },
  {
    code: 'wb',
    api: 'GET /api/v5/supplier/reportDetailByPeriod',
    file: 'mock-api/wb/report-detail-by-period.json',
    what: 'отчёт реализации: srid, nm_id, doc_type_name, цена, комиссия, delivery_rub',
  },
] as const;

export const IntegrationsPage: FC<{ data: Awaited<ReturnType<typeof integrationsData>>; flash: string[] }> = ({ data, flash }) => (
  <div class="stack">
    <div>
      <h1>Интеграции с маркетплейсами</h1>
      <p class="sub">
        Ответы API здесь имитированы файлами с полями как у настоящих методов (формат упрощён). Повторная загрузка не
        создаёт дублей: запись узнаётся по ID площадки, изменённая задним числом обновляется и пересчитывается.
      </p>
      <Flash ok={flash} />
    </div>
    <div class="grid g2">
      {SOURCES.map((s) => {
        const last = data.runs.find((r) => r.marketplace_code === s.code);
        return (
          <form class="card" method="post" action={`/integrations/${s.code}/sync`}>
            <h2>{mpName(s.code)}</h2>
            <p class="small muted">
              Метод: {s.api}. Берём {s.what}. Источник в демо: <code>{s.file}</code>.
            </p>
            <p class="small">
              Последняя загрузка:{' '}
              {last
                ? `${timeMsk(last.finished_at)}, получено ${last.fetched}, новых ${last.inserted}, изменено ${last.updated}, без изменений ${last.unchanged}, нераспознано ${last.unmatched}`
                : 'не было'}
            </p>
            <div class="form">
              <label>
                с
                <input type="date" name="from" value="2026-12-01" />
              </label>
              <label>
                по
                <input type="date" name="to" value="2026-12-31" />
              </label>
              <div class="full">
                <button type="submit">Загрузить операции {mpName(s.code)}</button>
              </div>
            </div>
          </form>
        );
      })}
    </div>

    <section class="card">
      <h2>Нераспознанные артикулы</h2>
      <p class="sub small">
        Площадка прислала товар, которого нет в справочнике. В учёт он не попал. Добавьте товар с этим ID на странице{' '}
        <a href="/products">Товары</a> и загрузите операции ещё раз.
      </p>
      <table>
        <thead>
          <tr>
            <th>Площадка</th>
            <th>ID площадки</th>
            <th>Операция</th>
            <th>Что прислали</th>
          </tr>
        </thead>
        <tbody>
          {data.unmatched.map((u) => {
            const p = JSON.parse(u.payload) as { date: string; qty: number; unitPrice: number; title?: string };
            return (
              <tr>
                <td>{mpName(u.marketplace_code)}</td>
                <td>{u.external_sku}</td>
                <td>{u.external_id}</td>
                <td>
                  {p.title ?? ''}: {dateRu(p.date)}, {fmtQty(p.qty)} × {rub(p.unitPrice)}
                </td>
              </tr>
            );
          })}
          {data.unmatched.length === 0 && (
            <tr>
              <td colspan={4} class="muted">Всё распознано</td>
            </tr>
          )}
        </tbody>
      </table>
    </section>

    <section class="card">
      <h2>История загрузок</h2>
      <table>
        <thead>
          <tr>
            <th>Когда</th>
            <th>Площадка</th>
            <th>Период</th>
            <th class="num">Получено</th>
            <th class="num">Новых</th>
            <th class="num">Изменено</th>
            <th class="num">Без изменений</th>
            <th class="num">Нераспознано</th>
          </tr>
        </thead>
        <tbody>
          {data.runs.map((r) => (
            <tr>
              <td class="date">{timeMsk(r.finished_at)}</td>
              <td>{mpName(r.marketplace_code)}</td>
              <td class="date">
                {dateRu(r.period_from)} по {dateRu(r.period_to)}
              </td>
              <td class="num">{r.fetched}</td>
              <td class="num">{r.inserted}</td>
              <td class="num">{r.updated}</td>
              <td class="num">{r.unchanged}</td>
              <td class="num">{r.unmatched}</td>
            </tr>
          ))}
          {data.runs.length === 0 && (
            <tr>
              <td colspan={8} class="muted">Загрузок ещё не было</td>
            </tr>
          )}
        </tbody>
      </table>
    </section>
  </div>
);

import type { FC } from 'hono/jsx';
import { dateRu, dayMonth, expenseName, mpName, qty as fmtQty, rub } from '../format';
import type { OperationsData, ProductOpt } from './data';
import { Errors, Flash, Money } from './layout';

export type FormState = { form: 'receipt' | 'sale' | 'return'; values: Record<string, string>; errors: string[] } | null;

const kop = (v: number) => (v / 100).toString().replace('.', ',');

const ProductSelect: FC<{ products: ProductOpt[]; value?: string }> = ({ products, value }) => (
  <label>
    Товар
    <select name="product" required>
      <option value="">выберите</option>
      {products.map((p) => (
        <option value={String(p.id)} selected={value === String(p.id)}>
          {p.name}
        </option>
      ))}
    </select>
  </label>
);

export const ReceiptFields: FC<{ products: ProductOpt[]; v: Record<string, string> }> = ({ products, v }) => (
  <>
    <ProductSelect products={products} value={v.product} />
    <label>
      Дата
      <input type="date" name="date" value={v.date ?? ''} required />
    </label>
    <label>
      Количество, шт
      <input name="qty" inputmode="numeric" value={v.qty ?? ''} required />
    </label>
    <label>
      Цена закупки, ₽
      <input name="unit_cost" inputmode="decimal" value={v.unit_cost ?? ''} required />
    </label>
  </>
);

export const SaleFields: FC<{ products: ProductOpt[]; v: Record<string, string> }> = ({ products, v }) => (
  <>
    <label>
      Площадка
      <select name="marketplace">
        <option value="ozon" selected={v.marketplace !== 'wb'}>Ozon</option>
        <option value="wb" selected={v.marketplace === 'wb'}>Wildberries</option>
      </select>
    </label>
    <ProductSelect products={products} value={v.product} />
    <label>
      Дата
      <input type="date" name="date" value={v.date ?? ''} required />
    </label>
    <label>
      Количество, шт
      <input name="qty" inputmode="numeric" value={v.qty ?? ''} required />
    </label>
    <label>
      Цена за шт, ₽
      <input name="unit_price" inputmode="decimal" value={v.unit_price ?? ''} required />
    </label>
    <label>
      Комиссия, ₽
      <input name="commission" inputmode="decimal" value={v.commission ?? ''} placeholder="0" />
    </label>
    <label>
      Логистика, ₽
      <input name="logistics" inputmode="decimal" value={v.logistics ?? ''} placeholder="0" />
    </label>
    <label>
      Реклама, ₽
      <input name="advertising" inputmode="decimal" value={v.advertising ?? ''} placeholder="0" />
    </label>
  </>
);

export const OperationsPage: FC<{ d: OperationsData; state: FormState; flash: string[]; error?: string | null; today: string }> = ({
  d,
  state,
  flash,
  error,
  today,
}) => {
  const v = (form: string) => (state?.form === form ? state.values : { date: today });
  const errs = (form: string) => (state?.form === form ? state.errors : []);
  const returnable = d.sales.filter((s) => s.qty > s.returned);
  return (
    <div class="stack">
      <div>
        <h1>Операции</h1>
        <p class="sub">
          Любая запись, правка или удаление сразу пересчитывает себестоимость FIFO по товару, в том числе задним числом.
          Отказ (например, продажа больше остатка) ничего не записывает.
        </p>
        <Flash ok={flash} err={error} />
      </div>

      <div class="grid g3">
        <form class="card" method="post" action="/operations/receipts" id="new-receipt">
          <h2>Новое поступление</h2>
          <div class="form">
            <ReceiptFields products={d.products} v={v('receipt')} />
            <div class="full">
              <button type="submit">Добавить поступление</button>
            </div>
          </div>
          <Errors errors={errs('receipt')} />
        </form>

        <form class="card" method="post" action="/operations/sales" id="new-sale">
          <h2>Новая продажа</h2>
          <div class="form">
            <SaleFields products={d.products} v={v('sale')} />
            <div class="full">
              <button type="submit">Добавить продажу</button>
            </div>
          </div>
          <Errors errors={errs('sale')} />
        </form>

        <form class="card" method="post" action="/operations/returns" id="new-return">
          <h2>Возврат от покупателя</h2>
          <div class="form">
            <label class="full">
              Продажа
              <select name="sale" required>
                <option value="">выберите</option>
                {returnable.map((s) => (
                  <option value={String(s.id)} selected={v('return').sale === String(s.id)}>
                    #{s.id} {dateRu(s.date)} {mpName(s.marketplace_code)} {s.product_name}, {s.qty - s.returned} из {s.qty} шт
                  </option>
                ))}
              </select>
            </label>
            <label>
              Дата
              <input type="date" name="date" value={v('return').date ?? ''} required />
            </label>
            <label>
              Количество, шт
              <input name="qty" inputmode="numeric" value={v('return').qty ?? ''} required />
            </label>
            <label>
              Обратная логистика, ₽
              <input name="return_logistics" inputmode="decimal" value={v('return').return_logistics ?? ''} placeholder="0" />
            </label>
            <div class="full">
              <button type="submit">Оформить возврат</button>
            </div>
          </div>
          <Errors errors={errs('return')} />
          <p class="muted small">Товар возвращается в ту партию, из которой был списан. Комиссия площадки не возвращается автоматически.</p>
        </form>
      </div>

      <section class="card" id="sales">
        <h2>Продажи</h2>
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>Дата</th>
              <th>Площадка</th>
              <th>Товар</th>
              <th class="num">Кол-во</th>
              <th class="num">Цена</th>
              <th class="num">Выручка</th>
              <th class="num">Себестоимость FIFO</th>
              <th class="num">Расходы</th>
              <th class="num">Прибыль</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {d.sales.map((s) => {
              const revenue = s.qty * s.unit_price;
              const lots = d.lots.filter((l) => l.sale_id === s.id);
              return (
                <tr id={`sale-${s.id}`}>
                  <td class="num">{s.id}</td>
                  <td class="date">{dateRu(s.date)}</td>
                  <td>
                    {mpName(s.marketplace_code)}
                    {s.external_id && <div class="muted small">{s.external_id}</div>}
                  </td>
                  <td>
                    {s.product_name}
                    {s.returned > 0 && <div class="muted small">возвращено {fmtQty(s.returned)}</div>}
                  </td>
                  <td class="num">{fmtQty(s.qty)}</td>
                  <td class="num">{rub(s.unit_price)}</td>
                  <td class="num">{rub(revenue)}</td>
                  <td class="num">
                    <details>
                      <summary>{s.shortage ? `${rub(s.cogs)} + ${s.shortage} шт без партии` : rub(s.cogs)}</summary>
                      <ul class="lots">
                        {lots.map((l) =>
                          l.receipt_id === null ? (
                            <li class="neg">{fmtQty(l.qty)} без партии</li>
                          ) : (
                            <li>
                              {fmtQty(l.qty)} × {rub(l.unit_cost)}, партия от {dayMonth(l.receipt_date ?? '')}
                            </li>
                          ),
                        )}
                      </ul>
                    </details>
                  </td>
                  <td class="num">{rub(s.expenses)}</td>
                  <td class="num">
                    <Money v={revenue - s.cogs - s.expenses} sign />
                  </td>
                  <td class="num small">
                    <a href={`/operations/sales/${s.id}/edit`}>изменить</a>{' '}
                    <form class="inline" method="post" action={`/operations/sales/${s.id}/delete`} onsubmit="return confirm('Удалить продажу?')">
                      <button class="danger" type="submit">удалить</button>
                    </form>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p class="muted small">Прибыль по строке: выручка продажи минус её себестоимость и расходы, без учёта возвратов.</p>
      </section>

      <div class="stack">
        <section class="card" id="receipts">
          <h2>Поступления (партии FIFO)</h2>
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>Дата</th>
                <th>Товар</th>
                <th class="num">Кол-во</th>
                <th class="num">Цена</th>
                <th class="num">Сумма</th>
                <th class="num">Осталось</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {d.receipts.map((r) => (
                <tr id={`receipt-${r.id}`}>
                  <td class="num">{r.id}</td>
                  <td class="date">{dateRu(r.date)}</td>
                  <td>{r.product_name}</td>
                  <td class="num">{fmtQty(r.qty)}</td>
                  <td class="num">{rub(r.unit_cost)}</td>
                  <td class="num">{rub(r.qty * r.unit_cost)}</td>
                  <td class="num">{fmtQty(r.remaining)}</td>
                  <td class="num small">
                    <a href={`/operations/receipts/${r.id}/edit`}>изменить</a>{' '}
                    <form class="inline" method="post" action={`/operations/receipts/${r.id}/delete`} onsubmit="return confirm('Удалить поступление?')">
                      <button class="danger" type="submit">удалить</button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section class="card" id="returns">
          <h2>Возвраты</h2>
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>Дата</th>
                <th>Продажа</th>
                <th class="num">Кол-во</th>
                <th class="num">Выручка</th>
                <th class="num">Себестоимость</th>
                <th class="num">Обр. логистика</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {d.returns.map((r) => (
                <tr id={`return-${r.id}`}>
                  <td class="num">{r.id}</td>
                  <td class="date">{dateRu(r.date)}</td>
                  <td>
                    <a href={`#sale-${r.sale_id}`}>#{r.sale_id}</a> {mpName(r.marketplace_code)}, {r.product_name}
                  </td>
                  <td class="num">{fmtQty(r.qty)}</td>
                  <td class="num">{rub(-r.qty * r.unit_price)}</td>
                  <td class="num">{rub(r.cogs)}</td>
                  <td class="num">{rub(r.logistics)}</td>
                  <td class="num small">
                    <form class="inline" method="post" action={`/operations/returns/${r.id}/delete`} onsubmit="return confirm('Удалить возврат?')">
                      <button class="danger" type="submit">удалить</button>
                    </form>
                  </td>
                </tr>
              ))}
              {d.returns.length === 0 && (
                <tr>
                  <td colspan={8} class="muted">Возвратов нет</td>
                </tr>
              )}
            </tbody>
          </table>
        </section>
      </div>

      <section class="card" id="expenses">
        <h2>Расходы маркетплейсов</h2>
        <table>
          <thead>
            <tr>
              <th>Дата</th>
              <th>Площадка</th>
              <th>Товар</th>
              <th>Статья</th>
              <th>Основание</th>
              <th class="num">Сумма</th>
            </tr>
          </thead>
          <tbody>
            {d.expenses.map((e) => (
              <tr id={`expense-${e.id}`}>
                <td class="date">{dateRu(e.date)}</td>
                <td>{mpName(e.marketplace_code)}</td>
                <td>{e.product_name ?? ''}</td>
                <td>{expenseName(e.type)}</td>
                <td>
                  {e.sale_id ? <a href={`#sale-${e.sale_id}`}>продажа #{e.sale_id}</a> : e.return_id ? <a href={`#return-${e.return_id}`}>возврат #{e.return_id}</a> : ''}
                </td>
                <td class="num">{rub(e.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
};

export const EditPage: FC<{
  kind: 'receipt' | 'sale';
  id: number;
  products: ProductOpt[];
  values: Record<string, string>;
  errors: string[];
  note?: string | null;
}> = ({ kind, id, products, values, errors, note }) => (
  <div>
    <h1>{kind === 'receipt' ? `Поступление #${id}` : `Продажа #${id}`}: правка</h1>
    <p class="sub">После сохранения себестоимость FIFO пересчитается по всем операциям товара, включая более поздние.</p>
    {note && <div class="flash err">{note}</div>}
    <form class="card" method="post" action={`/operations/${kind === 'receipt' ? 'receipts' : 'sales'}/${id}`}>
      <div class="form">
        {kind === 'receipt' ? <ReceiptFields products={products} v={values} /> : <SaleFields products={products} v={values} />}
        <div class="full">
          <button type="submit">Сохранить и пересчитать</button> <a href="/operations">отмена</a>
        </div>
      </div>
      <Errors errors={errors} />
    </form>
  </div>
);

export const receiptValues = (r: { product_id: number; date: string; qty: number; unit_cost: number }) => ({
  product: String(r.product_id),
  date: r.date,
  qty: String(r.qty),
  unit_cost: kop(r.unit_cost),
});

export const saleValues = (s: {
  marketplace_code: string;
  product_id: number;
  date: string;
  qty: number;
  unit_price: number;
  commission: number;
  logistics: number;
  advertising: number;
}) => ({
  marketplace: s.marketplace_code,
  product: String(s.product_id),
  date: s.date,
  qty: String(s.qty),
  unit_price: kop(s.unit_price),
  commission: kop(s.commission),
  logistics: kop(s.logistics),
  advertising: kop(s.advertising),
});

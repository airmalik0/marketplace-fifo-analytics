# Архитектура

## Модули и потоки данных

```mermaid
flowchart TB
  subgraph SRC[Источники]
    OZ[Ozon Seller API]
    WB[WB API: отчёт реализации]
    MAN[Ручной ввод: формы]
    FUT_SRC[Будущие: 1С, банк, поставщики]
  end

  subgraph ADP[Адаптеры]
    AOZ[ozon.ts: fetchOperations, normalize]
    AWB[wb.ts: fetchOperations, normalize]
  end

  subgraph CORE[Учёт операций]
    SYNC[sync.ts: upsert по external_id + хеш]
    OPS[operations.ts: проверки, правка, удаление]
    COMMIT[commit.ts: одна транзакция на запись]
    EXT[(external_record, import_run)]
    AUDIT[(audit_log)]
  end

  subgraph FIFO[Себестоимость]
    ENGINE[fifo.ts: чистая функция по товару]
    CA[(cost_allocation)]
  end

  subgraph REP[Отчётность]
    VIEW[(VIEW v_fin_ledger)]
    SQL[pnl.sql, ledger.sql, stock.sql, control.sql]
  end

  subgraph UI[Интерфейс и API]
    PAGES[Сводка, детализация, операции, товары, интеграции, журнал]
    API["JSON API: /api/summary, /api/ledger"]
  end

  subgraph NEXT[Будущие модули]
    PUR[Закупки]
    WH[Склады FBO и FBS]
    AI[ИИ-ассистент собственника]
    TAX[Налоги]
  end

  OZ --> AOZ --> SYNC
  WB --> AWB --> SYNC
  MAN --> OPS
  FUT_SRC -.-> ADP
  SYNC --> COMMIT
  OPS --> COMMIT
  COMMIT --> ENGINE --> CA
  COMMIT --> EXT
  COMMIT --> AUDIT
  CA --> VIEW
  VIEW --> SQL --> PAGES
  SQL --> API
  API -.-> AI
  PUR -.->|создаёт receipt| COMMIT
  WH -.->|читает партии| CA
  TAX -.->|читает| VIEW
```

Один код работает в двух средах через интерфейс `Db` (`all`, `first`, `run`, `batch` атомарно, `exec`):
Node 22+ со встроенным `node:sqlite` (локально, Docker, тесты) и Cloudflare Workers с D1 (публичное демо).
Миграции применяет само приложение при старте, таблица `schema_migrations`.

## Схема БД

DDL целиком: [`migrations/0001_init.sql`](../migrations/0001_init.sql). Деньги в копейках (INTEGER), даты `YYYY-MM-DD`.

```mermaid
erDiagram
  marketplace ||--o{ marketplace_listing : "ID товара на площадке"
  product ||--o{ marketplace_listing : ""
  product ||--o{ receipt : "партии закупки"
  product ||--o{ sale : ""
  marketplace ||--o{ sale : ""
  sale ||--o{ sale_return : "возвраты"
  sale ||--o{ expense : "комиссия, логистика, реклама"
  sale_return ||--o{ expense : "обратная логистика"
  receipt ||--o{ cost_allocation : "из какой партии"
  sale ||--o{ cost_allocation : "списание +qty"
  sale_return ||--o{ cost_allocation : "возврат в партию -qty"
  import_run ||--o{ external_record : ""
  marketplace ||--o{ external_record : ""

  product {
    int id PK
    text sku UK
    text name
    int rev "версия для защиты от параллельной записи"
  }
  marketplace {
    text code PK "ozon, wb"
  }
  marketplace_listing {
    int product_id FK
    text marketplace_code FK
    text external_sku "UNIQUE(marketplace_code, external_sku)"
  }
  receipt {
    int id PK
    int product_id FK
    text date
    int qty "CHECK > 0"
    int unit_cost "копейки"
  }
  sale {
    int id PK
    text marketplace_code FK
    int product_id FK
    text date
    int qty
    int unit_price
    text external_id "UNIQUE(marketplace_code, external_id)"
    text source "manual, seed, ozon, wb"
  }
  sale_return {
    int id PK
    int sale_id FK
    text date
    int qty
  }
  expense {
    int id PK
    int sale_id FK "NULL для общих"
    int return_id FK
    text type "commission, logistics, advertising, return_logistics, storage, other"
    int amount
  }
  cost_allocation {
    int receipt_id FK "NULL = нехватка"
    int sale_id FK
    int return_id FK
    text date
    int qty "+ списание, - возврат"
    int unit_cost
  }
  external_record {
    text marketplace_code PK
    text external_id PK
    text payload_hash
    text payload
    text status "imported, unmatched"
  }
  import_run {
    int id PK
    int fetched
    int inserted
    int updated
    int unchanged
    int unmatched
  }
  audit_log {
    int id PK
    text action
    text summary
    int cogs_before
    int cogs_after
    text source
  }
```

Как связаны поступления, товары, продажи и деньги:

- `product` это наш товар; `marketplace_listing` хранит его ID на каждой площадке (Ozon SKU, WB nm_id), по нему
  синхронизация узнаёт товар в ответе API.
- `receipt` это поступление и одновременно партия FIFO.
- `sale` списывает единицы из партий; результат FIFO лежит в `cost_allocation`: одна строка = сколько единиц какой
  продажи взято из какой партии и по какой цене. Возврат пишет строки с минусом в те же партии.
- `expense` это деньги, которые забрала площадка; обычно они привязаны к продаже или возврату.
- `v_fin_ledger` сводит все денежные движения в один поток: выручка из продаж и возвратов, себестоимость из
  `cost_allocation`, расходы из `expense`. Все отчёты читают только его.

## Главный SQL отчётности

Представление (из миграции):

```sql
CREATE VIEW v_fin_ledger AS
SELECT s.date, s.product_id, s.marketplace_code, 'revenue' AS metric, NULL AS expense_type,
       s.qty * s.unit_price AS amount, 'sale' AS op_type, s.id AS op_id, NULL AS receipt_id,
       s.qty AS qty, s.unit_price AS unit_value
FROM sale s
UNION ALL
SELECT r.date, s.product_id, s.marketplace_code, 'revenue', NULL,
       -r.qty * s.unit_price, 'return', r.id, NULL, -r.qty, s.unit_price
FROM sale_return r
JOIN sale s ON s.id = r.sale_id
UNION ALL
SELECT ca.date, ca.product_id, s.marketplace_code, 'cogs', NULL,
       ca.qty * ca.unit_cost, CASE WHEN ca.sale_id IS NOT NULL THEN 'sale' ELSE 'return' END,
       COALESCE(ca.sale_id, ca.return_id), ca.receipt_id, ca.qty, ca.unit_cost
FROM cost_allocation ca
LEFT JOIN sale_return r ON r.id = ca.return_id
JOIN sale s ON s.id = COALESCE(ca.sale_id, r.sale_id)
UNION ALL
SELECT e.date, e.product_id, e.marketplace_code, 'expense', e.type,
       e.amount, CASE WHEN e.return_id IS NOT NULL THEN 'return' WHEN e.sale_id IS NOT NULL THEN 'sale' ELSE 'expense' END,
       COALESCE(e.return_id, e.sale_id, e.id), NULL, NULL, NULL
FROM expense e;
```

P&L по товару и площадке за период, [`sql/reports/pnl.sql`](../sql/reports/pnl.sql):

```sql
WITH ledger AS (
  SELECT *
  FROM v_fin_ledger
  WHERE date BETWEEN :from AND :to
    AND (:mp IS NULL OR marketplace_code = :mp)
),
agg AS (
  SELECT
    product_id,
    marketplace_code,
    SUM(CASE WHEN metric = 'revenue' THEN qty ELSE 0 END) AS qty,
    SUM(CASE WHEN metric = 'revenue' THEN amount ELSE 0 END) AS revenue,
    COALESCE(SUM(CASE WHEN metric = 'cogs' THEN amount END), 0) AS cogs,
    SUM(CASE WHEN metric = 'expense' AND expense_type = 'commission' THEN amount ELSE 0 END) AS commission,
    SUM(CASE WHEN metric = 'expense' AND expense_type = 'logistics' THEN amount ELSE 0 END) AS logistics,
    SUM(CASE WHEN metric = 'expense' AND expense_type = 'advertising' THEN amount ELSE 0 END) AS advertising,
    SUM(CASE WHEN metric = 'expense' AND expense_type = 'return_logistics' THEN amount ELSE 0 END) AS return_logistics,
    SUM(CASE WHEN metric = 'expense' AND expense_type IN ('storage', 'other') THEN amount ELSE 0 END) AS other,
    SUM(CASE WHEN metric = 'expense' THEN amount ELSE 0 END) AS expenses,
    SUM(CASE WHEN metric = 'cogs' AND receipt_id IS NULL THEN qty ELSE 0 END) AS shortage_qty
  FROM ledger
  GROUP BY product_id, marketplace_code
)
SELECT
  p.id AS product_id, p.name AS product_name, a.marketplace_code,
  a.qty, a.revenue, a.cogs, a.commission, a.logistics, a.advertising, a.return_logistics, a.other, a.expenses,
  a.revenue - a.cogs - a.expenses AS profit,
  CASE WHEN a.revenue = 0 THEN NULL
       ELSE ROUND(100.0 * (a.revenue - a.cogs - a.expenses) / a.revenue, 1) END AS margin_pct,
  a.shortage_qty
FROM agg a
JOIN product p ON p.id = a.product_id
ORDER BY profit DESC, p.name, a.marketplace_code;
```

Детализация (`ledger.sql`) выбирает те же строки `v_fin_ledger` с теми же фильтрами, поэтому любая цифра на сводке
равна сумме строк своей детализации; тест проверяет это для каждой метрики и нескольких фильтров.

## Обоснование решений

- **Себестоимость хранится результатом, а не считается в отчёте.** FIFO это последовательный алгоритм, в SQL он
  получается громоздким и медленным. Поэтому FIFO считается в коде (`fifo.ts`, чистая функция по событиям одного товара),
  а результат пишется в `cost_allocation`. Отчёты остаются простыми `SUM` и объяснимыми до партии.
- **Любая правка пересчитывает товар целиком.** При создании, правке или удалении поступления, продажи или возврата
  и при импорте берутся все события товара, изменение применяется в памяти, FIFO считается заново. Так правка
  задним числом корректна по построению: нет инкрементальной логики, которую можно испортить. Если ручная правка
  создаёт продажу без партии, запись отклоняется с понятным текстом; иначе операция, новые строки `cost_allocation`
  и запись журнала с себестоимостью до и после пишутся одной транзакцией. Параллельную запись по тому же товару ловит
  версия `product.rev`: устаревшая транзакция откатывается целиком.
- **Деньги в копейках, INTEGER.** Нет ошибок округления, итоги по товарам и площадкам складываются точно.
- **Один поток денежных движений (`v_fin_ledger`).** Новые отчёты пишутся как SQL над ним, KPI всегда равен сумме
  строк детализации.
- **SQLite.** Для прототипа и для объёма одного продавца этого достаточно, запуск без сервера БД. Код работает через
  интерфейс `Db`, SQL стандартный, переход на PostgreSQL затрагивает адаптер БД и несколько функций дат.
- **Сервер рендерит страницы (Hono JSX).** Нет фронтенд-сборки и CDN, страница открывается быстро, один и тот же код
  работает в Node, в Docker и в Cloudflare Workers.

## Интеграция с API Ozon и Wildberries

- **Адаптер на площадку** (`src/integrations/*.ts`) реализует `fetchOperations(period)`, который возвращает сырой ответ
  API, и `normalize(raw)`, который переводит его в единую операцию: внешний ID, ID товара на площадке, дата, количество,
  цена, комиссия, логистика, реклама. Новая площадка = новый адаптер, остальная система не меняется.
- **Повторное получение тех же операций.** Каждая запись хранится в `external_record` по ключу (площадка, внешний ID)
  с хешем полей, влияющих на учёт. Новый ID вставляется, тот же хеш пропускается, поэтому синхронизацию можно запускать
  сколько угодно раз: дублей нет. В `sale` тот же ключ защищён `UNIQUE(marketplace_code, external_id)`.
- **Данные изменились за прошлый период.** Хеш отличается: продажа и её расходы обновляются, FIFO по товару
  пересчитывается, в журнал пишется «изменено маркетплейсом задним числом» с разницей полей. Сырой ответ сохраняется
  в `external_record.payload` для разбора.
- **Нераспознанный артикул** не попадает в учёт, хранится со статусом `unmatched` и виден в «Контроле данных».
  После привязки ID к товару следующая синхронизация его загрузит.
- **Полнота данных.** Каждый запуск пишет `import_run`: период, получено, новых, изменено, без изменений, нераспознано.
  В рабочей версии к этому добавляются сверка с итогами финансового отчёта площадки за период, загрузка
  перекрывающимися окнами (последние 30 дней каждую ночь), алерт, если за день пришло подозрительно мало операций.
- Сейчас ответы API записаны в `mock-api/` с полями как у настоящих методов, формат упрощён. Боевой клиент
  отличается только телом `fetchOperations`: HTTP-запрос с ключом, пагинация, повторы при ошибках.

## Как подключать новые модули без переделки основы

- **Новые данные** добавляются новой миграцией (`migrations/0002_*.sql`), существующие таблицы не меняются. Модуль
  ссылается на общие сущности: `product`, `receipt`, `sale`, `marketplace`.
- **Закупки:** заказ поставщику живёт в своих таблицах, а при приёмке создаёт `receipt` через тот же `commit`,
  то есть FIFO и отчёты подхватывают его сами.
- **Склады FBO и FBS:** колонка склада у `receipt` и `sale` и FIFO по паре (товар, склад); отчёты не меняются.
- **Новые источники** (1С, банк, другая площадка) это новые адаптеры с тем же upsert по внешнему ID.
- **Новые отчёты** это SQL над `v_fin_ledger` и `cost_allocation`; **ИИ-ассистент** читает те же цифры через
  `/api/summary` и `/api/ledger` и не получает прав на запись.
- **Журнал** (`audit_log`) общий: любой модуль пишет туда, что изменил, и видно, откуда взялась каждая цифра.

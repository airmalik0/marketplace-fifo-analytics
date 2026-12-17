import type { FC, PropsWithChildren } from 'hono/jsx';
import { rub as fmt } from '../format';

const CSS = `
:root { color-scheme: light; --bg: #f5f6f8; --card: #fff; --line: #e4e7ec; --text: #1d2939; --muted: #667085;
  --accent: #3559c7; --good: #157347; --bad: #b42318; --warm: #fff3e0; --warm-line: #f5c27a; --soft: #eef2fb; }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--text); font: 15px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
a { color: var(--accent); text-decoration: none; }
a:hover { text-decoration: underline; }
.num, td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.demo { background: #fdf6e3; border-bottom: 1px solid #f0e2b6; font-size: 13px; color: #6b5a1e; }
.demo .wrap { display: flex; gap: 12px; align-items: center; justify-content: space-between; padding: 6px 24px; }
.demo button { font-size: 13px; padding: 3px 10px; }
header { background: var(--card); border-bottom: 1px solid var(--line); }
header .wrap { display: flex; gap: 28px; align-items: center; padding: 12px 24px; }
header .brand { font-weight: 650; color: var(--text); }
nav { display: flex; gap: 4px; flex-wrap: wrap; }
nav a { color: var(--muted); padding: 6px 10px; border-radius: 6px; }
nav a.on { color: var(--text); background: var(--soft); }
main.wrap { padding: 20px 24px 48px; }
.wrap { max-width: 1240px; margin: 0 auto; }
h1 { font-size: 22px; margin: 0 0 4px; font-weight: 650; }
h2 { font-size: 16px; margin: 0 0 12px; font-weight: 650; }
.sub { color: var(--muted); margin: 0 0 16px; }
.card { background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 16px 18px; overflow-x: auto; }
.wide { grid-column: 1 / -1; }
.grid { display: grid; gap: 16px; }
.g2 { grid-template-columns: repeat(auto-fit, minmax(480px, 1fr)); }
.g3 { grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); }
.stack > * + * { margin-top: 16px; }
.kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; }
a.kpi { display: block; background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 14px 16px; color: var(--text); }
a.kpi:hover { border-color: var(--accent); text-decoration: none; }
.kpi .label { color: var(--muted); font-size: 13px; }
.kpi .value { font-size: 24px; font-weight: 650; margin: 2px 0; font-variant-numeric: tabular-nums; white-space: nowrap; }
.kpi .hint { color: var(--muted); font-size: 12px; }
.pos { color: var(--good); } .neg { color: var(--bad); }
table { width: 100%; border-collapse: collapse; }
th { text-align: left; font-weight: 550; color: var(--muted); font-size: 13px; border-bottom: 1px solid var(--line); padding: 6px 8px; }
td { border-bottom: 1px solid var(--line); padding: 7px 8px; vertical-align: top; white-space: nowrap; }
td.text { white-space: normal; min-width: 260px; }
td.date { font-variant-numeric: tabular-nums; }
tr:last-child td { border-bottom: 0; }
tfoot td { font-weight: 650; border-top: 1px solid var(--text); }
.bar { height: 6px; background: var(--soft); border-radius: 3px; margin-top: 4px; min-width: 80px; }
.bar i { display: block; height: 6px; border-radius: 3px; background: var(--good); }
.bar i.neg { background: var(--bad); }
td.hot { background: var(--warm); box-shadow: inset 0 0 0 1px var(--warm-line); font-weight: 600; }
.muted { color: var(--muted); }
.small { font-size: 13px; }
.filters { display: flex; flex-wrap: wrap; gap: 8px 16px; align-items: end; margin-bottom: 16px; }
.presets { display: flex; gap: 4px; }
.presets a { padding: 6px 10px; border: 1px solid var(--line); border-radius: 6px; background: var(--card); color: var(--text); }
.presets a.on { border-color: var(--accent); background: var(--soft); }
label { display: flex; flex-direction: column; gap: 3px; font-size: 13px; color: var(--muted); }
input, select { font: inherit; color: var(--text); padding: 6px 8px; border: 1px solid #cfd4dc; border-radius: 6px; background: #fff; min-width: 0; }
button { font: inherit; padding: 7px 14px; border-radius: 6px; border: 1px solid var(--accent); background: var(--accent); color: #fff; cursor: pointer; }
button.ghost { background: #fff; color: var(--accent); }
button.link { background: none; border: 0; color: var(--accent); padding: 0; }
button.danger { background: none; border: 0; color: var(--bad); padding: 0; }
form.inline { display: inline; }
.form { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 10px; align-items: end; }
.form .full { grid-column: 1 / -1; }
.flash { border-radius: 8px; padding: 10px 14px; margin-bottom: 16px; }
.flash.ok { background: #ecfdf3; border: 1px solid #abefc6; color: #085d3a; }
.flash.err { background: #fef3f2; border: 1px solid #fecdca; color: #912018; }
.errors { color: var(--bad); font-size: 13px; margin: 8px 0 0; padding-left: 18px; }
.control { display: flex; flex-wrap: wrap; gap: 8px 24px; align-items: center; background: var(--card); border: 1px solid var(--line);
  border-radius: 10px; padding: 10px 16px; font-size: 14px; }
.control b { font-weight: 600; }
.ok-dot::before, .warn-dot::before { content: ""; display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 6px; }
.ok-dot::before { background: var(--good); } .warn-dot::before { background: #e8a33d; }
details summary { cursor: pointer; color: var(--accent); }
.tabs { display: flex; gap: 4px; flex-wrap: wrap; margin-bottom: 12px; }
.tabs a { padding: 5px 10px; border-radius: 6px; color: var(--muted); border: 1px solid transparent; }
.tabs a.on { color: var(--text); border-color: var(--line); background: var(--card); }
.chips { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 12px; }
.chip { background: var(--soft); border-radius: 12px; padding: 2px 10px; font-size: 13px; }
.lots { margin: 4px 0 0; padding-left: 16px; color: var(--muted); font-size: 13px; }
`;

const NAV = [
  ['/', 'Сводка'],
  ['/operations', 'Операции'],
  ['/products', 'Товары'],
  ['/integrations', 'Интеграции'],
  ['/journal', 'Журнал'],
] as const;

export const Layout: FC<PropsWithChildren<{ title: string; path: string }>> = ({ title, path, children }) => (
  <html lang="ru">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <meta name="color-scheme" content="light" />
      <link rel="icon" href="data:," />
      <title>{title} · Аналитика маркетплейсов</title>
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
    </head>
    <body>
      <div class="demo">
        <div class="wrap">
          <span>Демо: данные общие для всех, кто открыл ссылку. Можно смело менять, всё возвращается одной кнопкой.</span>
          <form method="post" action="/reset" class="inline" onsubmit="return confirm('Вернуть тестовые данные из задания? Все изменения удалятся.')">
            <button class="ghost" type="submit">Сбросить к тестовым данным</button>
          </form>
        </div>
      </div>
      <header>
        <div class="wrap">
          <a class="brand" href="/">Аналитика маркетплейсов</a>
          <nav>
            {NAV.map(([href, label]) => (
              <a href={href} class={(href === '/' ? path === '/' || path === '/details' : path.startsWith(href)) ? 'on' : ''}>
                {label}
              </a>
            ))}
          </nav>
        </div>
      </header>
      <main class="wrap">{children}</main>
    </body>
  </html>
);

export const Flash: FC<{ ok?: string[]; err?: string | null }> = ({ ok, err }) => (
  <>
    {ok && ok.length > 0 && (
      <div class="flash ok">
        {ok.map((m) => (
          <div>{m}</div>
        ))}
      </div>
    )}
    {err && <div class="flash err">{err}</div>}
  </>
);

export const Errors: FC<{ errors?: string[] }> = ({ errors }) =>
  errors && errors.length > 0 ? (
    <ul class="errors">
      {errors.map((e) => (
        <li>{e}</li>
      ))}
    </ul>
  ) : null;

export const Money: FC<{ v: number | null; sign?: boolean }> = ({ v, sign }) => {
  const cls = sign && v !== null ? (v < 0 ? 'neg' : v > 0 ? 'pos' : '') : '';
  return <span class={cls}>{v === null ? 'не определена' : fmt(v)}</span>;
};

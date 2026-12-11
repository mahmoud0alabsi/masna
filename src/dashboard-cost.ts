// Dashboard sections for model spend (phase 4a). Show only: no limits, no alerts.
import { SOURCE_LABEL, spendText, type SpendSummary, type SpendTotal } from './cost/spend.ts';
import { esc } from './dashboard.ts';

const label = (s: string) => {
  const l = SOURCE_LABEL[s] ?? s;
  return l.charAt(0).toUpperCase() + l.slice(1);
};
const calls = (t: SpendTotal) => `${t.calls} call${t.calls === 1 ? '' : 's'}`;
const row = (name: string, t: SpendTotal) => `<tr><td>${name}</td><td class="n">${esc(spendText(t))}</td><td class="n dim calls">${calls(t)}</td></tr>`;
const table = (head: string, rows: string) =>
  `<table class="jobs spend"><thead><tr><th scope="col">${head}</th><th scope="col" class="n">Spend</th><th scope="col" class="n calls">Calls</th></tr></thead><tbody>${rows}</tbody></table>`;

const NOTE = '<p class="dim">Dollars come from the agent runner or the price table in factory.yml. Calls with no known price show their tokens instead.</p>';

/** Overview: this month's spend per project. */
export function costOverview(s: SpendSummary): string {
  const head = '<section aria-labelledby="spend-h"><h2 id="spend-h">Spend this month</h2>';
  if (!s.total.calls) return `${head}<p class="dim">No model spend recorded this month.</p></section>`;
  const rows = Object.entries(s.byProject)
    .sort((a, b) => b[1].usd - a[1].usd)
    .map(([id, t]) => row(`<a href="/projects/${esc(id)}">${esc(id)}</a>`, t))
    .join('');
  return `${head}<p>${esc(s.month)}: <strong>${esc(spendText(s.total))}</strong></p>${table('Project', rows)}${NOTE}</section>`;
}

/** Project page: this month by kind and by task, and the last 6 months. */
export function costProject(s: SpendSummary): string {
  const head = '<section aria-labelledby="spend-h"><h2 id="spend-h">Spend this month</h2>';
  const months = `<h3>Last 6 months</h3><table class="jobs spend months"><thead><tr>${s.months.map((m) => `<th scope="col" class="n">${esc(m.month)}</th>`).join('')}</tr></thead><tbody><tr>${s.months
    .map((m) => `<td class="n">${m.total.calls ? esc(spendText(m.total)) : '<span class="dim">none</span>'}</td>`)
    .join('')}</tr></tbody></table>`;
  if (!s.total.calls) return `${head}<p class="dim">No model spend recorded this month.</p>${months}</section>`;
  const kinds = Object.entries(s.bySource)
    .sort((a, b) => b[1].usd - a[1].usd)
    .map(([k, t]) => row(esc(label(k)), t))
    .join('');
  const tasks = s.byTask.length
    ? `<h3>By task</h3>${table('Task', s.byTask.slice(0, 20).map((t) => row(`<a href="/tasks/${t.taskId}">#${t.taskId} ${esc(t.title)}</a>`, t.total)).join(''))}`
    : '';
  return `${head}<p>${esc(s.month)}: <strong>${esc(spendText(s.total))}</strong></p><h3>By kind</h3>${table('Kind', kinds)}${tasks}${months}${NOTE}</section>`;
}

export const COST_CSS = `.spend{max-width:760px;margin-bottom:8px}.spend th.n{text-align:right}.spend td,.spend th{white-space:nowrap}@media (max-width:600px){.spend td,.spend th{white-space:normal}.spend .calls{display:none}.spend.months{display:block;overflow-x:auto}.spend.months td,.spend.months th{white-space:nowrap}}`;

(function () {
  'use strict';
  const { validateExpense, weeklySummary, weeklyReports, weekRange } = window.Expenses, KEY = 'expense-demo', CHAT = 'demo';
  const $ = (id) => document.getElementById(id);
  const el = (tag, text, cls) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e; };
  const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  let rows = [], waiting = null;
  try { const saved = JSON.parse(localStorage.getItem(KEY)); if (Array.isArray(saved)) rows = saved.filter((r) => r && Number.isFinite(r.amount) && r.spentOn); } catch { /* start empty */ }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(rows)); } catch { /* private mode: keep in memory */ } };

  function say(text, me) { $('log').append(el('div', text, me ? 'b me' : 'b')); $('log').scrollTop = $('log').scrollHeight; }
  function showCalls(calls) {
    $('calls').replaceChildren(...(calls.length ? calls.map((c) => el('pre', c.tool + '(' + JSON.stringify(c.args) + ')\n→ ' + c.result, c.ok ? '' : 'no')) : [el('p', 'No tool was called.', 'muted')]));
  }
  function run(call) { // same steps as the n8n workflow: check, then save or refuse
    if (call.tool === 'weekly_summary') return { ...call, ok: true, result: weeklySummary(rows, today(), call.args.weeksAgo) };
    const r = validateExpense({ ...call.args, chatId: CHAT }, today());
    if (!r.ok) return { ...call, ok: false, result: 'Not saved. ' + r.error };
    rows.push(r.row);
    return { ...call, ok: true, row: r.row, result: `Saved: ${r.row.description}, ${r.row.amount} ${r.row.currency}, category ${r.row.category}, on ${r.row.spentOn}.` };
  }
  function answer(text) {
    let { calls, missing } = window.Demo.understand(text, today());
    if (waiting && calls.length === 1 && calls[0].args.description === 'expense') calls = window.Demo.understand(waiting + ' ' + text, today()).calls; // "taxi" ... "12"
    waiting = null;
    const done = calls.map(run), saved = done.filter((c) => c.row), out = [];
    save(); showCalls(done);
    if (saved.length) out.push('Saved: ' + saved.map(({ row: r }) => `${r.description}, ${r.amount} ${r.currency} (${r.category})` + (r.spentOn === today() ? '' : ' on ' + r.spentOn)).join(' and ') + '.');
    for (const c of done) if (!c.ok) out.push(/future/.test(c.result) ? 'That date is in the future, so I did not save it. Which day do you mean?' : /above zero/.test(c.result) ? 'The amount must be above zero, so I did not save it. How much did you spend?' : 'I did not save that: the amount looks too large. Can you check it?');
    for (const c of done) if (c.tool === 'weekly_summary') out.push(c.result);
    if (missing.length) { waiting = missing[0]; out.push(`How much did you spend on ${missing.join(' and ')}?`); }
    if (!out.length) out.push('I record expenses and total them by week. Try "coffee 4.5" or "how much this week?".');
    say(out.join('\n\n')); render();
  }
  function render() {
    const { start, end } = weekRange(today()), week = rows.filter((r) => r.spentOn >= start && r.spentOn <= end), box = $('week');
    box.replaceChildren();
    if (!week.length) box.append(el('p', 'Nothing recorded yet this week.', 'muted'));
    for (const currency of [...new Set(week.map((r) => r.currency))].sort()) {
      const sums = {}; week.filter((r) => r.currency === currency).forEach((r) => { sums[r.category] = (sums[r.category] || 0) + Math.round(r.amount * 1000); });
      const list = Object.entries(sums).sort((a, b) => b[1] - a[1]), money = (v) => (v / 1000).toFixed(currency === 'TND' ? 3 : 2) + ' ' + currency;
      for (const [name, v] of list) { const c = el('div', name, 'cat'), bar = el('div'); c.append(el('span', money(v)), bar); bar.style.width = v / list[0][1] * 100 + '%'; box.append(c); }
      box.append(el('p', 'Total: ' + money(list.reduce((s, x) => s + x[1], 0)), 'sum'));
    }
    if (!rows.length) { $('rows').replaceChildren(el('p', 'No expenses yet.', 'muted')); return; }
    const t = el('table'), h = el('tr'); ['Date', 'What', 'Category', 'Amount'].forEach((x) => h.append(el('th', x))); t.append(h);
    [...rows].sort((a, b) => (a.spentOn < b.spentOn ? 1 : -1)).forEach((r) => { const tr = el('tr'); [r.spentOn, r.description, r.category, r.amount + ' ' + r.currency].forEach((x) => tr.append(el('td', x))); t.append(tr); });
    $('rows').replaceChildren(t);
  }
  function send(text) { say(text, true); setTimeout(() => answer(text), 250); }
  $('form').onsubmit = (e) => { e.preventDefault(); const v = $('msg').value.trim(); if (v) { $('msg').value = ''; send(v); } };
  $('clear').onclick = () => { rows = []; waiting = null; save(); render(); showCalls([]); say('All demo expenses are deleted.'); };
  ['coffee 4.5 and taxi 12', 'I paid 20 euros for shoes yesterday', 'how much this week?', 'taxi 5 tomorrow'].forEach((x) => { const b = el('button', x); b.type = 'button'; b.onclick = () => send(x); $('try').append(b); });
  const monday = el('button', 'Preview the Monday report'); monday.type = 'button';
  monday.onclick = () => { const r = weeklyReports(rows, today(), 0); say(r.length ? r[0].text : 'No report: nothing was recorded this week.'); };
  $('try').append(monday);
  say('Hi! Tell me what you spent, for example "coffee 4.5 and taxi 12".'); render();
})();

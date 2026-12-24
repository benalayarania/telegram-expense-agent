// Pure functions, no n8n dependency. build.mjs copies this code into the
// workflow's Code nodes, so the tests cover the same logic n8n runs.

const CATEGORIES = ['Food', 'Transport', 'Housing', 'Bills', 'Health', 'Shopping', 'Education', 'Leisure', 'Other'];
const DEFAULT_CURRENCY = 'TND';

/** True for a real calendar date written as YYYY-MM-DD. */
function isDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function addDays(date, days) {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Monday to Sunday week that contains `today`, moved back by `weeksAgo`. */
function weekRange(today, weeksAgo = 0) {
  const weekday = (new Date(today + 'T00:00:00Z').getUTCDay() + 6) % 7; // Monday = 0
  const start = addDays(today, -weekday - 7 * weeksAgo);
  return { start, end: addDays(start, 6) };
}

/** Checks what the model extracted. Returns { ok, row } or { ok, error }. */
function validateExpense(input, today) {
  const amount = Number(input.amount);
  if (input.amount === null || input.amount === '' || !Number.isFinite(amount) || amount <= 0) {
    return { ok: false, error: 'The amount must be a number above zero. Ask the user how much they spent.' };
  }
  if (amount > 1000000) return { ok: false, error: 'The amount looks too large. Ask the user to confirm it.' };

  const currency = String(input.currency || DEFAULT_CURRENCY).trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) {
    return { ok: false, error: 'The currency must be a 3-letter code such as TND, EUR or USD.' };
  }

  const spentOn = String(input.date || today).trim();
  if (!isDate(spentOn)) return { ok: false, error: 'The date must be a real date written as YYYY-MM-DD.' };
  if (spentOn > today) return { ok: false, error: 'The date is in the future. Ask the user which day they mean.' };

  const wanted = String(input.category || '').trim().toLowerCase();
  const category = CATEGORIES.find((c) => c.toLowerCase() === wanted) || 'Other';

  return {
    ok: true,
    row: {
      chatId: String(input.chatId),
      amount: Math.round(amount * 1000) / 1000, // the Tunisian dinar has 3 decimals
      currency,
      category,
      description: String(input.description || category).trim().slice(0, 200),
      spentOn,
    },
  };
}

function formatAmount(thousandths, currency) {
  return (thousandths / 1000).toFixed(currency === 'TND' ? 3 : 2) + ' ' + currency;
}

/** Text summary of one chat's week. Currencies are never added together. */
function weeklySummary(rows, today, weeksAgo = 0) {
  const { start, end } = weekRange(today, weeksAgo);
  const inWeek = rows.filter((r) => r.spentOn >= start && r.spentOn <= end);
  const title = 'Spending from ' + start + ' to ' + end;
  if (inWeek.length === 0) return title + ': nothing recorded.';

  const totals = {}; // currency -> category -> thousandths (integers avoid 0.1 + 0.2 errors)
  for (const r of inWeek) {
    totals[r.currency] = totals[r.currency] || {};
    totals[r.currency][r.category] = (totals[r.currency][r.category] || 0) + Math.round(r.amount * 1000);
  }

  const lines = [title];
  for (const currency of Object.keys(totals).sort()) {
    const categories = Object.entries(totals[currency]).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    lines.push('');
    for (const [category, value] of categories) lines.push('- ' + category + ': ' + formatAmount(value, currency));
    lines.push('Total: ' + formatAmount(categories.reduce((sum, c) => sum + c[1], 0), currency));
  }
  return lines.join('\n');
}

/** One report per chat that recorded something in the week. */
function weeklyReports(rows, today, weeksAgo = 1) {
  const { start, end } = weekRange(today, weeksAgo);
  const active = rows.filter((r) => r.chatId && r.spentOn >= start && r.spentOn <= end);
  return [...new Set(active.map((r) => r.chatId))].map((chatId) => ({
    chatId,
    text: weeklySummary(active.filter((r) => r.chatId === chatId), today, weeksAgo),
  }));
}
// --- end of code copied into n8n ---

module.exports = { CATEGORIES, isDate, weekRange, validateExpense, weeklySummary, weeklyReports };

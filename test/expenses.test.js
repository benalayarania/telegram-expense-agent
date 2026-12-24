const test = require('node:test');
const assert = require('node:assert/strict');
const { isDate, weekRange, validateExpense, weeklySummary, weeklyReports } = require('../src/expenses.js');

const TODAY = '2026-12-24'; // a Thursday
const row = (over = {}) => ({ chatId: '1', amount: 10, currency: 'TND', category: 'Food', description: 'x', spentOn: TODAY, ...over });

test('a week runs from Monday to Sunday', () => {
  assert.deepEqual(weekRange(TODAY), { start: '2026-12-21', end: '2026-12-27' });
  assert.deepEqual(weekRange('2026-12-27'), { start: '2026-12-21', end: '2026-12-27' });
  assert.deepEqual(weekRange('2026-12-28'), { start: '2026-12-28', end: '2027-01-03' });
  assert.deepEqual(weekRange(TODAY, 1), { start: '2026-12-14', end: '2026-12-20' });
});

test('impossible dates are rejected', () => {
  assert.equal(isDate('2026-02-29'), false);
  assert.equal(isDate('2028-02-29'), true);
  assert.equal(isDate('24/12/2026'), false);
});

test('a complete expense is accepted and cleaned', () => {
  const r = validateExpense({ chatId: 7, amount: '4.5', currency: 'eur', category: 'food', description: ' coffee ', date: '2026-12-23' }, TODAY);
  assert.deepEqual(r.row, { chatId: '7', amount: 4.5, currency: 'EUR', category: 'Food', description: 'coffee', spentOn: '2026-12-23' });
});

test('defaults: TND, today, Other', () => {
  const { row: r } = validateExpense({ chatId: '1', amount: 3, category: 'spaceships' }, TODAY);
  assert.equal(r.currency, 'TND');
  assert.equal(r.spentOn, TODAY);
  assert.equal(r.category, 'Other');
});

test('bad amounts, currencies and dates are refused', () => {
  for (const amount of [undefined, null, '', 0, -5, 'abc', Infinity, 5000000]) {
    assert.equal(validateExpense({ chatId: '1', amount }, TODAY).ok, false, String(amount));
  }
  assert.equal(validateExpense({ chatId: '1', amount: 1, currency: 'dinars' }, TODAY).ok, false);
  assert.equal(validateExpense({ chatId: '1', amount: 1, date: '2026-12-25' }, TODAY).ok, false);
});

test('totals are grouped by category, largest first', () => {
  const text = weeklySummary([row({ amount: 4.5 }), row({ amount: 12 }), row({ amount: 30, category: 'Transport' })], TODAY);
  assert.equal(text, 'Spending from 2026-12-21 to 2026-12-27\n\n- Transport: 30.000 TND\n- Food: 16.500 TND\nTotal: 46.500 TND');
});

test('0.1 + 0.2 is 0.3', () => {
  assert.match(weeklySummary([row({ amount: 0.1 }), row({ amount: 0.2 })], TODAY), /Total: 0\.300 TND/);
});

test('currencies are never added together', () => {
  const text = weeklySummary([row(), row({ currency: 'EUR' })], TODAY);
  assert.match(text, /Total: 10\.00 EUR/);
  assert.match(text, /Total: 10\.000 TND/);
});

test('other weeks are left out', () => {
  assert.match(weeklySummary([row({ spentOn: '2026-12-20' })], TODAY), /nothing recorded/);
  assert.match(weeklySummary([row({ spentOn: '2026-12-20' })], TODAY, 1), /Total: 10\.000 TND/);
});

test('weekly reports keep each chat separate and skip inactive chats', () => {
  const reports = weeklyReports([
    row({ chatId: '1', spentOn: '2026-12-15', amount: 5 }),
    row({ chatId: '2', spentOn: '2026-12-16', amount: 9 }),
    row({ chatId: '3', spentOn: TODAY }),
  ], TODAY);
  assert.deepEqual(reports.map((r) => r.chatId), ['1', '2']);
  assert.match(reports[0].text, /Total: 5\.000 TND/);
  assert.doesNotMatch(reports[0].text, /9\.000/);
});

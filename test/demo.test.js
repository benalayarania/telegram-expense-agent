const test = require('node:test');
const assert = require('node:assert/strict');
const { understand } = require('../demo/parse.js');

const TODAY = '2026-12-24'; // a Thursday
const args = (text) => understand(text, TODAY).calls.map((c) => c.args);

test('two expenses in one message', () => {
  assert.deepEqual(args('coffee 4.5 and taxi 12'), [
    { amount: 4.5, currency: 'TND', category: 'Food', description: 'coffee', date: TODAY },
    { amount: 12, currency: 'TND', category: 'Transport', description: 'taxi', date: TODAY },
  ]);
});

test('currencies, decimal commas and dates', () => {
  assert.deepEqual(args('I paid 20 euros for shoes yesterday'), [{ amount: 20, currency: 'EUR', category: 'Shopping', description: 'shoes', date: '2026-12-23' }]);
  assert.equal(args('café 4,5')[0].amount, 4.5);
  assert.equal(args('lunch 9 on monday')[0].date, '2026-12-21');
  assert.deepEqual([args('book 30 2026-12-20')[0].amount, args('book 30 2026-12-20')[0].date], [30, '2026-12-20']);
  assert.equal(args('taxi 5 tomorrow')[0].date, '2026-12-25'); // refused later by validateExpense
});

test('questions about a week', () => {
  assert.deepEqual(understand('how much this week?', TODAY).calls, [{ tool: 'weekly_summary', args: { weeksAgo: 0 } }]);
  assert.deepEqual(understand('and last week?', TODAY).calls, [{ tool: 'weekly_summary', args: { weeksAgo: 1 } }]);
});

test('a missing amount is reported, not guessed', () => {
  assert.deepEqual(understand('taxi', TODAY), { calls: [], missing: ['taxi'] });
  assert.deepEqual(understand('hello', TODAY), { calls: [], missing: [] });
});

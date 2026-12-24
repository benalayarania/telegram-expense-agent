// Generates workflow/telegram-expense-agent.json from src/expenses.js.
import { readFileSync, writeFileSync } from 'node:fs';

const lib = readFileSync(new URL('./src/expenses.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n').split('// --- end of code')[0].trim();
const TODAY = "const today = $now.toFormat('yyyy-LL-dd');";
const TABLE = { __rl: true, mode: 'name', value: 'expenses' };

const nodes = [];
const connections = {};
const add = (name, type, typeVersion, position, parameters, extra = {}) =>
  nodes.push({ id: 'node-' + (nodes.length + 1), name, type, typeVersion, position, parameters, ...extra });
const link = (from, to, output = 0, kind = 'main') => {
  const outputs = ((connections[from] ??= {})[kind] ??= []);
  while (outputs.length <= output) outputs.push([]);
  outputs[output].push({ node: to, type: kind, index: 0 });
};
const code = (name, position, body) => add(name, 'n8n-nodes-base.code', 2, position, { jsCode: lib + '\n\n' + body });
const condition = (name, position, leftValue, operator, rightValue = '') =>
  add(name, 'n8n-nodes-base.if', 2.2, position, {
    conditions: {
      options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
      conditions: [{ id: 'c1', leftValue, rightValue, operator }],
      combinator: 'and',
    },
    options: {},
  });
const table = (name, position) =>
  add(name, 'n8n-nodes-base.dataTable', 1.1, position, {
    resource: 'table', operation: 'create', tableName: 'expenses',
    columns: { column: ['chatId', 'currency', 'category', 'description', 'spentOn'].map((n) => ({ name: n, type: 'string' })).concat({ name: 'amount', type: 'number' }) },
    options: { createIfNotExists: true },
  }, { executeOnce: true, retryOnFail: true, maxTries: 3, waitBetweenTries: 500 });
const send = (name, position, chatId, text) =>
  add(name, 'n8n-nodes-base.telegram', 1.2, position, { chatId, text, additionalFields: { appendAttribution: false, parse_mode: 'HTML' } });
const escaped = (field) => `={{ $json.${field}.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;') }}`;

// 1. Chat: message -> agent -> reply
add('Telegram Trigger', 'n8n-nodes-base.telegramTrigger', 1.2, [0, 0], { updates: ['message'], additionalFields: {} }, { webhookId: 'telegram-expense-agent' });
add('Read message', 'n8n-nodes-base.set', 3.4, [220, 0], {
  assignments: { assignments: [
    { id: 'a1', name: 'chatId', value: '={{ String($json.message.chat.id) }}', type: 'string' },
    { id: 'a2', name: 'text', value: "={{ $json.message.text ?? '' }}", type: 'string' },
  ] },
  options: {},
});
condition('Is it text?', [440, 0], '={{ $json.text }}', { type: 'string', operation: 'notEmpty', singleValue: true });
// The table must exist before the agent runs: it may call record_expense several times in parallel.
table('Create table if missing', [560, -100]);
add('Expense Agent', '@n8n/n8n-nodes-langchain.agent', 2.2, [780, -100], {
  promptType: 'define',
  text: "={{ $('Read message').item.json.text }}",
  options: {
    maxIterations: 8,
    systemMessage: `=You are an expense tracker inside a Telegram chat. Today is {{ $now.toFormat('cccc yyyy-LL-dd') }}.

- When the user mentions money they spent, call record_expense once for each expense. Never say an expense is saved unless the tool said so.
- When the user asks what they spent in a week, call weekly_summary and send the text of its response field exactly as returned, line breaks included. Never add up amounts yourself.
- If the amount is missing, ask for it. Do not guess.
- If a tool returns an error, explain it simply and ask for what is missing.
- Reply in the user's language, in one or two short sentences, as plain text without Markdown.
- If the message is about anything else, say briefly what you can do.`,
  },
}, { onError: 'continueErrorOutput' });
add('OpenAI Chat Model', '@n8n/n8n-nodes-langchain.lmChatOpenAi', 1.2, [560, 140], { model: { __rl: true, mode: 'id', value: 'gpt-4.1-mini' }, options: { temperature: 0 } });
add('Chat memory', '@n8n/n8n-nodes-langchain.memoryBufferWindow', 1.3, [700, 140], { sessionIdType: 'customKey', sessionKey: "={{ $('Read message').item.json.chatId }}", contextWindowLength: 6 });

const inputs = [['action', 'string'], ['chatId', 'string'], ['amount', 'number'], ['currency', 'string'], ['category', 'string'], ['description', 'string'], ['date', 'string'], ['weeksAgo', 'number']];
const tool = (name, position, description, value) =>
  add(name, '@n8n/n8n-nodes-langchain.toolWorkflow', 2.2, position, {
    description, source: 'database',
    workflowId: { __rl: true, mode: 'id', value: '={{ $workflow.id }}' }, // the tools call this same workflow
    workflowInputs: {
      mappingMode: 'defineBelow', matchingColumns: [], attemptToConvertTypes: false, convertFieldsToString: false,
      // The chat ID comes from Telegram, never from the model, so one chat cannot read another's data.
      value: { chatId: "={{ $('Read message').item.json.chatId }}", ...value },
      schema: inputs.map(([id, type]) => ({ id, displayName: id, type, required: false, defaultMatch: false, display: true, canBeUsedToMatch: true })),
    },
  });
const ai = (key, description, type) => `={{ $fromAI('${key}', '${description}', '${type}') }}`;
tool('record_expense', [840, 140], 'Saves one expense. Call it once per expense.', {
  action: 'record',
  amount: ai('amount', 'Amount spent, as a number', 'number'),
  currency: ai('currency', '3-letter currency code. Use TND if the user did not name a currency', 'string'),
  category: ai('category', 'One of: Food, Transport, Housing, Bills, Health, Shopping, Education, Leisure, Other', 'string'),
  description: ai('description', 'What it was for, in a few words', 'string'),
  date: ai('date', 'Day of the expense as YYYY-MM-DD. Use today if the user did not say', 'string'),
});
tool('weekly_summary', [980, 140], 'Returns the total spent per category for one week, Monday to Sunday.', {
  action: 'summary',
  weeksAgo: ai('weeksAgo', '0 for this week, 1 for last week, and so on', 'number'),
});
send('Send reply', [1140, -160], "={{ $('Read message').item.json.chatId }}", escaped('output'));
send('Send error message', [1140, 0], "={{ $('Read message').item.json.chatId }}", 'Something went wrong, so please check your summary before sending that expense again.');
send('Ask for text', [680, 320], "={{ $('Read message').item.json.chatId }}", 'I can only read text messages for now. Try: "coffee 4.5".');

link('Telegram Trigger', 'Read message');
link('Read message', 'Is it text?');
link('Is it text?', 'Create table if missing', 0);
link('Create table if missing', 'Expense Agent');
link('Is it text?', 'Ask for text', 1);
link('Expense Agent', 'Send reply', 0);
link('Expense Agent', 'Send error message', 1);
link('OpenAI Chat Model', 'Expense Agent', 0, 'ai_languageModel');
link('Chat memory', 'Expense Agent', 0, 'ai_memory');
link('record_expense', 'Expense Agent', 0, 'ai_tool');
link('weekly_summary', 'Expense Agent', 0, 'ai_tool');

// 2. Tools: called by the agent
add('Tool called by agent', 'n8n-nodes-base.executeWorkflowTrigger', 1.1, [0, 620], { workflowInputs: { values: inputs.map(([name, type]) => ({ name, type })) } });
condition('Record or summary?', [340, 620], '={{ $json.action }}', { type: 'string', operation: 'equals' }, 'record');
code('Check expense', [680, 520], `${TODAY}
const result = validateExpense($('Tool called by agent').first().json, today);
return [{ json: result }];`);
condition('Is it valid?', [900, 520], '={{ $json.ok }}', { type: 'boolean', operation: 'true', singleValue: true });
add('Save expense', 'n8n-nodes-base.dataTable', 1.1, [1120, 440], {
  resource: 'row', operation: 'insert', dataTableId: TABLE,
  columns: {
    mappingMode: 'defineBelow', matchingColumns: [], attemptToConvertTypes: false, convertFieldsToString: false,
    value: Object.fromEntries(['chatId', 'amount', 'currency', 'category', 'description', 'spentOn'].map((c) => [c, `={{ $json.row.${c} }}`])),
    schema: ['chatId', 'amount', 'currency', 'category', 'description', 'spentOn'].map((c) => ({ id: c, displayName: c, type: c === 'amount' ? 'number' : 'string', required: false, defaultMatch: false, display: true, canBeUsedToMatch: true })),
  },
  options: {},
});
add('Confirm saved', 'n8n-nodes-base.set', 3.4, [1340, 440], { assignments: { assignments: [{ id: 'r1', name: 'response', type: 'string', value: '=Saved: {{ $json.description }}, {{ $json.amount }} {{ $json.currency }}, category {{ $json.category }}, on {{ $json.spentOn }}.' }] }, options: {} });
add('Return problem', 'n8n-nodes-base.set', 3.4, [1120, 620], { assignments: { assignments: [{ id: 'r2', name: 'response', type: 'string', value: '=Not saved. {{ $json.error }}' }] }, options: {} });
add("Get this chat's expenses", 'n8n-nodes-base.dataTable', 1.1, [680, 780], {
  resource: 'row', operation: 'get', dataTableId: TABLE, matchType: 'allConditions',
  filters: { conditions: [{ keyName: 'chatId', condition: 'eq', keyValue: "={{ $('Tool called by agent').first().json.chatId }}" }] },
  returnAll: true,
}, { alwaysOutputData: true });
code('Total by category', [900, 780], `${TODAY}
const weeksAgo = Math.max(0, Math.trunc(Number($('Tool called by agent').first().json.weeksAgo) || 0));
const rows = $input.all().map((item) => item.json).filter((row) => row.chatId);
return [{ json: { response: weeklySummary(rows, today, weeksAgo) } }];`);

link('Tool called by agent', 'Record or summary?');
link('Record or summary?', 'Check expense', 0);
link('Record or summary?', "Get this chat's expenses", 1);
link('Check expense', 'Is it valid?');
link('Is it valid?', 'Save expense', 0);
link('Is it valid?', 'Return problem', 1);
link('Save expense', 'Confirm saved');
link("Get this chat's expenses", 'Total by category');

// 3. Weekly report, every Monday at 08:00
add('Every Monday at 08:00', 'n8n-nodes-base.scheduleTrigger', 1.2, [0, 1040], { rule: { interval: [{ field: 'weeks', weeksInterval: 1, triggerAtDay: [1], triggerAtHour: 8, triggerAtMinute: 0 }] } });
table('Create table if missing (report)', [220, 1040]);
add('Get all expenses', 'n8n-nodes-base.dataTable', 1.1, [440, 1040], { resource: 'row', operation: 'get', dataTableId: TABLE, filters: { conditions: [] }, returnAll: true });
code('Build reports for last week', [680, 1040], `${TODAY}
return weeklyReports($input.all().map((item) => item.json), today, 1).map((json) => ({ json }));`);
send('Send weekly report', [900, 1040], '={{ $json.chatId }}', escaped('text'));
link('Every Monday at 08:00', 'Create table if missing (report)');
link('Create table if missing (report)', 'Get all expenses');
link('Get all expenses', 'Build reports for last week');
link('Build reports for last week', 'Send weekly report');

const workflow = { id: 'telegramExpense1', name: 'Telegram Expense Agent', nodes, connections, active: false, settings: { executionOrder: 'v1', timezone: 'Africa/Tunis', callerPolicy: 'workflowsFromSameOwner' } };
writeFileSync(new URL('./workflow/telegram-expense-agent.json', import.meta.url), JSON.stringify(workflow, null, 2) + '\n');
console.log(`Built ${nodes.length} nodes`);

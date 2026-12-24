// Runs the real workflow in a throwaway n8n (needs `n8n` installed globally).
// Telegram and the language model are replaced by local fake servers, so this
// checks the workflow and its tools, not how well a real model understands text.
import { createServer } from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const N8N_PORT = 5699, TELEGRAM_PORT = 5698, LLM_PORT = 5697;
const dir = mkdtempSync(join(tmpdir(), 'expense-e2e-'));
const iso = (d) => new Date(Date.now() - d * 86400000).toLocaleDateString('en-CA', { timeZone: 'Africa/Tunis' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const body = async (req) => { let s = ''; for await (const c of req) s += c; try { return JSON.parse(s || '{}'); } catch { return {}; } };

// --- fake Telegram ---
const sent = [];
let webhook = null;
const telegram = createServer(async (req, res) => {
  const data = await body(req);
  const method = req.url.split('/').pop();
  if (method === 'setWebhook') webhook = data;
  if (method === 'sendMessage') sent.push(data);
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ ok: true, result: method === 'getWebhookInfo' ? { url: '' } : method === 'sendMessage' ? { message_id: sent.length } : true }));
}).listen(TELEGRAM_PORT);

// --- fake model: fixed tool calls for each message, then repeats the tool results ---
const script = {
  'coffee 4.5 and taxi 12': [
    ['record_expense', { amount: 4.5, currency: 'TND', category: 'Food', description: 'coffee', date: iso(0) }],
    ['record_expense', { amount: 12, currency: 'TND', category: 'Transport', description: 'taxi', date: iso(0) }],
  ],
  'lunch 20 last week': [['record_expense', { amount: 20, currency: 'EUR', category: 'Food', description: 'lunch <team>', date: iso(7) }]],
  'I spent -5': [['record_expense', { amount: -5, currency: 'TND', category: 'Food', description: 'bad', date: iso(0) }]],
  'how much this week?': [['weekly_summary', { weeksAgo: 0 }]],
};
// n8n returns tool results as JSON, but tool errors as plain text
const toolText = (s) => { try { return JSON.parse(s).map((r) => r.response); } catch { return [s]; } };
const offered = new Set();
const llm = createServer(async (req, res) => {
  const { messages = [], tools = [] } = await body(req);
  for (const t of tools) offered.add(t.function.name);
  const lastUser = messages.map((m) => m.role).lastIndexOf('user');
  const text = [messages[lastUser]?.content].flat().map((c) => c?.text ?? c).join('');
  const results = messages.slice(lastUser + 1).filter((m) => m.role === 'tool').flatMap((m) => toolText([m.content].flat().map((c) => c?.text ?? c).join('')));
  const calls = script[text];
  const message = calls && results.length === 0
    ? { role: 'assistant', content: null, tool_calls: calls.map(([name, args], i) => ({ id: `call_${Date.now()}_${i}`, type: 'function', function: { name, arguments: JSON.stringify(args) } })) }
    : { role: 'assistant', content: results.join('\n') || 'Hello' };
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ id: 'x', object: 'chat.completion', created: 1, model: 'fake', choices: [{ index: 0, message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
}).listen(LLM_PORT);

// --- throwaway n8n ---
const env = { ...process.env, N8N_USER_FOLDER: dir, N8N_PORT: String(N8N_PORT), N8N_RUNNERS_BROKER_PORT: '5696', WEBHOOK_URL: `http://127.0.0.1:${N8N_PORT}/`, N8N_DIAGNOSTICS_ENABLED: 'false', N8N_VERSION_NOTIFICATIONS_ENABLED: 'false', N8N_TEMPLATES_ENABLED: 'false', N8N_PERSONALIZATION_ENABLED: 'false', N8N_LISTEN_ADDRESS: '127.0.0.1' };
const cli = (...args) => {
  const r = spawnSync(`n8n ${args.join(' ')}`, { env, shell: true, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`n8n ${args[0]} failed\n${r.stdout}\n${r.stderr}`);
};
const workflow = JSON.parse(readFileSync(new URL('../workflow/telegram-expense-agent.json', import.meta.url), 'utf8'));
for (const node of workflow.nodes) {
  if (/telegram/i.test(node.type)) node.credentials = { telegramApi: { id: 'credTelegram0001', name: 'Fake Telegram' } };
  if (/lmChatOpenAi/.test(node.type)) node.credentials = { openAiApi: { id: 'credOpenAi000001', name: 'Fake model' } };
  if (node.name === 'Every Monday at 08:00') node.parameters = { rule: { interval: [{ field: 'seconds', secondsInterval: 5 }] } }; // do not wait for Monday
}
writeFileSync(join(dir, 'workflow.json'), JSON.stringify(workflow));
writeFileSync(join(dir, 'credentials.json'), JSON.stringify([
  { id: 'credTelegram0001', name: 'Fake Telegram', type: 'telegramApi', data: { accessToken: '1:fake', baseUrl: `http://127.0.0.1:${TELEGRAM_PORT}` } },
  { id: 'credOpenAi000001', name: 'Fake model', type: 'openAiApi', data: { apiKey: 'fake', url: `http://127.0.0.1:${LLM_PORT}/v1` } },
]));

let n8n, log = '';
const until = async (what, check, ms = 45000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = await check(); if (v) return v; await sleep(200); }
  throw new Error(`Timed out: ${what}`);
};
const isReport = (m) => m.text.startsWith(`Spending from`) && m.text.includes('EUR');
const say = async (chatId, message, headers) => {
  const seen = sent.length;
  const res = await fetch(webhook.url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': webhook.secret_token, ...headers }, body: JSON.stringify({ update_id: seen + 1, message: { message_id: 1, date: 1, chat: { id: chatId, type: 'private' }, from: { id: chatId }, ...message } }) });
  if (!res.ok) return res.status;
  return until(`reply to ${JSON.stringify(message)}`, () => sent.slice(seen).find((m) => !isReport(m)));
};

let failed = 0;
const check = async (name, run) => {
  try { await run(); console.log('ok  ', name); } catch (e) { failed++; console.log('FAIL', name, '\n', e.message); }
};
try {
  cli('import:credentials', `--input="${join(dir, 'credentials.json')}"`);
  cli('import:workflow', `--input="${join(dir, 'workflow.json')}"`);
  cli('update:workflow', `--id=${workflow.id}`, '--active=true');
  n8n = spawn('n8n start', { env, shell: true });
  for (const s of [n8n.stdout, n8n.stderr]) s.on('data', (d) => { log += d; });
  await until('n8n start', () => webhook?.url, 90000);
  await sleep(1500);

  await check('two expenses in one message are both saved', async () => {
    const m = await say(111, { text: 'coffee 4.5 and taxi 12' });
    assert.equal(String(m.chat_id), '111');
    assert.match(m.text, /Saved: coffee, 4\.5 TND, category Food/);
    assert.match(m.text, /Saved: taxi, 12 TND, category Transport/);
  });
  await check('both tools are offered to the model', () => assert.deepEqual([...offered].sort(), ['record_expense', 'weekly_summary']));
  await check('an invalid amount is not saved', async () => assert.match((await say(111, { text: 'I spent -5' })).text, /Not saved/));
  await check('the weekly summary adds up correctly', async () => {
    const { text } = await say(111, { text: 'how much this week?' });
    assert.match(text, /- Transport: 12\.000 TND\n- Food: 4\.500 TND\nTotal: 16\.500 TND/);
  });
  await check('another chat cannot see these expenses', async () => assert.match((await say(222, { text: 'how much this week?' })).text, /nothing recorded/));
  await check('a photo gets a helpful answer', async () => assert.match((await say(111, { photo: [] })).text, /only read text/));
  await check('a request without the Telegram secret is refused', async () => assert.equal(await say(111, { text: 'hi' }, { 'x-telegram-bot-api-secret-token': 'wrong' }), 403));
  await check('the scheduled report covers last week', async () => {
    await say(333, { text: 'lunch 20 last week' });
    const m = await until('weekly report', () => sent.find((x) => String(x.chat_id) === '333' && isReport(x)));
    assert.match(m.text, /- Food: 20\.00 EUR\nTotal: 20\.00 EUR/);
  });
} catch (e) {
  failed++;
  console.log('FAIL', e.message);
}
if (failed) console.log('\nn8n log:\n' + log.slice(-3500), '\nsent:', JSON.stringify(sent.slice(-6)));
if (n8n) process.platform === 'win32' ? spawnSync('taskkill', ['/pid', String(n8n.pid), '/T', '/F']) : n8n.kill();
telegram.close(); llm.close();
await sleep(1000);
try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } catch { console.log('Could not remove', dir); }
console.log(failed ? `${failed} failed` : 'All end-to-end checks passed');
process.exit(failed ? 1 : 0);

# Telegram Expense Agent

A Telegram bot that records what you spend from ordinary chat messages and totals it each week by category. Built with [n8n](https://n8n.io) and an LLM that calls tools.

**[Try the browser demo](https://benalayarania.github.io/telegram-expense-agent/)**. It has no AI model: simple rules in `demo/parse.js` read short messages instead. Checks and totals run the same `src/expenses.js` as the bot.

```
You:  coffee 4.5 and taxi 12
Bot:  Saved: coffee, 4.5 TND (Food) and taxi, 12 TND (Transport).

You:  how much this week?
Bot:  Spending from 2026-12-21 to 2026-12-27

      - Transport: 12.000 TND
      - Food: 4.500 TND
      Total: 16.500 TND
```

(Example conversation. The exact wording of the replies depends on the model.)

## How it works

```mermaid
flowchart LR
  T[Telegram message] --> A[AI agent]
  A -->|record_expense| V[Check the data] --> D[(n8n Data Table)]
  A -->|weekly_summary| S[Add up in code]
  D --> S
  A --> R[Telegram reply]
  M[Every Monday, 08:00] --> S2[Last week, per chat] --> R2[Telegram report]
  D --> S2
```

- **The model understands, the code calculates.** The model turns a message into an amount, currency, category and date. Validation and totals are plain JavaScript, so a sum is never invented by the model.
- **Bad data is refused.** A missing or negative amount, an impossible or future date, or an unknown currency format is sent back to the agent, which asks the user again.
- **Chats are kept apart.** The chat ID comes from Telegram and is never chosen by the model, so one user cannot ask for another user's expenses.
- **Currencies are never mixed.** Each currency has its own total. The default is the Tunisian dinar, with 3 decimals.
- **One workflow file.** The agent's tools call the same workflow, and the table is created on first use.

## Set up

You need n8n (tested on 2.8.4), a bot token from [@BotFather](https://t.me/BotFather) and an OpenAI API key. Telegram must be able to reach your n8n over HTTPS.

1. In n8n, import `workflow/telegram-expense-agent.json`.
2. Add your Telegram credential to **Telegram Trigger** and to the four nodes that send messages.
3. Add your OpenAI credential to **OpenAI Chat Model**.
4. Optional: in **Telegram Trigger**, add **Restrict to Chat IDs** so that only you can use the bot and your API credit.
5. Publish the workflow and send the bot a message.

The time zone is `Africa/Tunis`. You can change it in the workflow settings.

## Tests

```
npm test           # date, validation and totals logic, and the demo's message reader
npm run test:e2e   # the whole workflow in a temporary n8n (needs n8n installed)
```

The end-to-end test runs the real workflow and checks saving, refusing bad amounts, weekly totals, separation between chats, the scheduled report and the Telegram secret check. Telegram and the language model are replaced by local stand-ins, so it does not measure how well a real model understands messages.

To change the logic, edit `src/expenses.js` or `build.mjs`, then run `npm run build` to regenerate the workflow file.

## Limits

- Text messages only: no receipts or voice notes.
- Expenses cannot be edited or deleted from the chat yet. Use the `expenses` table in n8n.
- Messages are sent to OpenAI to be understood.

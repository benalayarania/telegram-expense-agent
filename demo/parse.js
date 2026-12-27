/* Web demo only: simple rules that stand in for the language model.
   They turn a message into the same tool calls the real agent makes (record_expense, weekly_summary).
   Checking and totals are NOT here: the page runs src/expenses.js, the code used inside n8n. */
(function (root) {
  'use strict';
  const WORDS = {
    Food: 'coffee cafe café tea lunch dinner breakfast restaurant pizza burger sandwich groceries grocery food bread bakery market supermarket courses déjeuner dîner snack water juice',
    Transport: 'taxi bus train metro uber bolt fuel gas petrol essence parking flight ticket louage tram car',
    Housing: 'rent loyer furniture hotel',
    Bills: 'electricity internet phone bill bills facture wifi steg sonede subscription',
    Health: 'doctor pharmacy medicine dentist hospital médecin pharmacie gym',
    Shopping: 'clothes shoes shirt dress jacket bag vêtements chaussures gift phonecase',
    Education: 'book books course school university tuition livre livres exam',
    Leisure: 'cinema movie game games concert netflix spotify museum party',
  };
  const CURRENCY = [[/€|\beuros?\b|\beur\b/i, 'EUR'], [/\$|\bdollars?\b|\busd\b/i, 'USD'], [/£|\bpounds?\b|\bgbp\b/i, 'GBP'], [/\btnd\b|\bdt\b|\bdinars?\b/i, 'TND']];
  const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const FILLER = /\b(i|we|have|just|spent|spend|paid|pay|bought|buy|for|on|a|an|the|my|and|cost|costs|was|it|of|to|at|in|some|new|j'ai|payé|dépensé|acheté|pour|un|une|le|la|les|du|de|et|today|yesterday|hier|aujourd'hui)\b/gi;

  function shift(date, days) {
    const d = new Date(date + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  }
  function findDate(text, today) {
    const iso = text.match(/\b\d{4}-\d{2}-\d{2}\b/);
    if (iso) return iso[0];
    if (/\b(yesterday|hier)\b/i.test(text)) return shift(today, -1);
    if (/\btomorrow\b/i.test(text)) return shift(today, 1);
    const day = DAYS.findIndex((d) => new RegExp('\\b' + d + '\\b', 'i').test(text));
    if (day >= 0) return shift(today, -((new Date(today + 'T00:00:00Z').getUTCDay() - day + 7) % 7));
    return null;
  }
  function categoryOf(text) {
    const words = text.toLowerCase().match(/[\p{L}]+/gu) || [];
    return Object.keys(WORDS).find((c) => words.some((w) => WORDS[c].split(' ').includes(w))) || null;
  }
  function describe(text) {
    return text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ').replace(/-?\d+(?:[.,]\d+)?/g, ' ').replace(/[€$£]/g, ' ')
      .replace(/\b(euros?|eur|dollars?|usd|pounds?|gbp|tnd|dt|dinars?)\b/gi, ' ').replace(new RegExp('\\b(' + DAYS.join('|') + '|tomorrow)\\b', 'gi'), ' ')
      .replace(FILLER, ' ').replace(/[?!.,:]+/g, ' ').replace(/\s+/g, ' ').trim();
  }

  /** Returns { calls: [{ tool, args }], missing: [descriptions without an amount] }. */
  function understand(text, today) {
    const bare = text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' '), hasAmount = /\d/.test(bare);
    if (!hasAmount && /\b(how much|total|summary|report|week|combien|semaine|résumé|spending|spent)\b/i.test(text)) {
      const ago = bare.match(/\b(last week|semaine dernière|semaine passée)\b/i) ? 1 : 0;
      return { calls: [{ tool: 'weekly_summary', args: { weeksAgo: ago } }], missing: [] };
    }
    const calls = [], missing = [], shared = findDate(text, today);
    for (const part of text.split(/\n|;|\+|,(?!\d)|\b(?:and|et|then)\b/i)) {
      const clean = part.replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' '), number = clean.match(/-?\d+(?:[.,]\d+)?/);
      const description = describe(part), category = categoryOf(part);
      if (!number) { if (category) missing.push(description); continue; }
      const found = CURRENCY.find(([re]) => re.test(clean));
      calls.push({ tool: 'record_expense', args: {
        amount: Number(number[0].replace(',', '.')), currency: found ? found[1] : 'TND', category: category || 'Other',
        description: description || category || 'expense', date: findDate(part, today) || shared || today,
      } });
    }
    return { calls, missing };
  }
  const api = { understand };
  if (typeof module !== 'undefined' && module.exports && typeof window === 'undefined') module.exports = api; else root.Demo = api;
})(typeof window === 'undefined' ? globalThis : window);

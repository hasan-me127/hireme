// A small relay between the Landit app and the Zhipu GLM API.
// The API key lives here as a secret, so people who download the app never need one.
// Each install, each address and each day has a limit, so nobody can use the key up.

import { DurableObject } from 'cloudflare:workers';

const API = 'https://open.bigmodel.cn/api/paas/v4/chat/completions';
const MAX_CHARS = 30000;

// The only jobs this relay does. These are the system lines in app/src/services/aiClient.ts, word for word.
// When one changes there, change it here too, or the relay will refuse it.
const KNOWN_JOBS = new Set([
  'You are a career coach AI. Always respond with valid JSON only.',
  'You are a job-matching AI. Return only a JSON array.',
  'You are an expert cover letter writer. Write natural, compelling letters. No clichés.',
  'You are a career coach AI. Return only valid JSON.',
  'You read page text from LinkedIn and return only valid JSON.',
]);

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** Counts uses per day in one small table. */
export class Counter extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS used (day TEXT, who TEXT, n INTEGER, PRIMARY KEY (day, who))');
  }

  /** Adds one use for every name, unless one of them is already at its limit. Returns the full name, or null. */
  take(day, limits) {
    const sql = this.ctx.storage.sql;
    for (const [who, max] of limits) {
      const row = sql.exec('SELECT n FROM used WHERE day = ? AND who = ?', day, who).toArray()[0];
      if (row && row.n >= max) return who;
    }
    for (const [who] of limits) {
      sql.exec('INSERT INTO used (day, who, n) VALUES (?, ?, 1) ON CONFLICT (day, who) DO UPDATE SET n = n + 1', day, who);
    }
    sql.exec('DELETE FROM used WHERE day < ?', day);
    return null;
  }
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (request.method === 'GET' && pathname === '/') return json({ ok: true, name: 'landit relay' });
    if (request.method !== 'POST' || pathname !== '/v1/chat') return json({ ok: false, message: 'Not found.' }, 404);
    if (env.PAUSED === 'true') return json({ ok: false, message: 'The AI is resting. Try again later.' }, 503);

    let body = null;
    try { body = await request.json(); } catch { /* handled below */ }
    const { install, system, user } = body || {};
    const valid = typeof install === 'string' && /^[0-9a-f-]{36}$/.test(install)
      && KNOWN_JOBS.has(system) && typeof user === 'string' && user.length > 0 && user.length <= MAX_CHARS;
    if (!valid) return json({ ok: false, message: 'Bad request.' }, 400);

    const day = new Date().toISOString().slice(0, 10);
    const address = request.headers.get('cf-connecting-ip') || 'unknown';
    const counter = env.COUNTER.get(env.COUNTER.idFromName('all'));
    const full = await counter.take(day, [
      [`install:${install}`, Number(env.DAILY_PER_INSTALL)],
      [`address:${address}`, Number(env.DAILY_PER_ADDRESS)],
      ['everyone', Number(env.DAILY_TOTAL)],
    ]);
    if (full === 'everyone') return json({ ok: false, message: 'The AI is resting until tomorrow. Too many people used it today.' }, 429);
    if (full) return json({ ok: false, message: "You reached today's limit. I can do more tomorrow." }, 429);

    const temperature = Math.min(1, Math.max(0, Number(body.temperature) || 0.7));
    let text = '';
    try {
      const reply = await fetch(API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.ZHIPU_KEY}` },
        body: JSON.stringify({
          model: env.MODEL,
          temperature,
          max_tokens: 6000,
          thinking: { type: 'disabled' },
          messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        }),
      });
      const data = await reply.json();
      text = reply.ok ? String(data?.choices?.[0]?.message?.content || '').trim() : '';
    } catch { /* handled below */ }
    if (!text) return json({ ok: false, message: 'The AI service did not answer. Try again in a minute.' }, 502);
    return json({ ok: true, text });
  },
};

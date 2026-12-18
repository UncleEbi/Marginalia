// tests/guest-summary-server-limit.test.js
//
// The guest preview spends host-funded OpenAI credits, so its one-summary allowance must live on
// the server. IndexedDB can be cleared; this test drives /api/summarize against an in-memory stand-in
// for the shared Postgres counter functions and checks that only the first guest call reaches OpenAI.
import test from 'node:test';
import assert from 'node:assert/strict';
import { TIERS } from '../api/_lib/rate-limit.js';

const summarizePath = new URL('../api/summarize.js', import.meta.url).href;

function makeReq(ip) {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': ip },
    body: { text: 'The lantern swings above the night train.', mode: 'chapter', guest: true }
  };
}

function makeRes() {
  const headers = {};
  let statusCode = 200;
  let payload = null;
  return {
    setHeader(name, value) { headers[name.toLowerCase()] = value; },
    status(code) { statusCode = code; return this; },
    json(data) { payload = data; return this; },
    get statusCode() { return statusCode; },
    get payload() { return payload; },
    get headers() { return headers; }
  };
}

function mockCounterStore() {
  const counters = new Map();
  return async (url, init) => {
    const u = String(url);
    const now = Math.floor(Date.now() / 1000);
    if (u.endsWith('/rpc/rate_limit_ttl')) {
      const { p_keys: keys } = JSON.parse(init.body);
      const rows = (keys || [])
        .filter((key) => counters.has(key) && counters.get(key).expiresAt > now)
        .map((key) => ({ counter_key: key, seconds_left: counters.get(key).expiresAt - now }));
      return new Response(JSON.stringify(rows), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (u.endsWith('/rpc/rate_limit_hit')) {
      const { p_bumps: bumps = [], p_reset_keys: resetKeys = [] } = JSON.parse(init.body);
      for (const key of resetKeys) counters.delete(key);
      const rows = bumps.map(({ key, window_seconds: windowSeconds }) => {
        const existing = counters.get(key);
        const fresh = !existing || existing.expiresAt <= now;
        const count = fresh ? 1 : existing.count + 1;
        const expiresAt = fresh ? now + windowSeconds : existing.expiresAt;
        counters.set(key, { count, expiresAt });
        return { counter_key: key, hit_count: count, seconds_left: expiresAt - now };
      });
      return new Response(JSON.stringify(rows), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (u.endsWith('/rpc/rate_limit_clear')) return new Response('', { status: 204 });
    throw new Error(`Unexpected store request: ${u}`);
  };
}

test('guest_summary tier allows one summary per IP for a long window', () => {
  assert.ok(TIERS.guest_summary, 'the guest_summary tier exists');
  assert.equal(TIERS.guest_summary.ip.limit, 1);
  assert.ok(TIERS.guest_summary.ip.windowSeconds >= 30 * 24 * 60 * 60,
    'the window is long enough that clearing browser storage does not reset the allowance');
});

test('a second guest summary is refused on the server before OpenAI is called', async () => {
  const { default: handler } = await import(summarizePath);
  const saved = {
    url: process.env.SUPABASE_URL,
    key: process.env.SUPABASE_SERVICE_ROLE_KEY,
    openai: process.env.OPENAI_API_KEY,
    fetch: globalThis.fetch
  };
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
  process.env.OPENAI_API_KEY = 'test-openai-key';

  const storeFetch = mockCounterStore();
  let openAiCalls = 0;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.startsWith('https://example.supabase.co/rest/v1/rpc/')) return storeFetch(url, init);
    if (u.startsWith('https://api.openai.com/')) {
      openAiCalls += 1;
      return new Response(JSON.stringify({
        choices: [{ message: { content: 'A server-enforced guest summary.' } }]
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    throw new Error(`Unexpected fetch: ${u}`);
  };

  try {
    const first = makeRes();
    await handler(makeReq('203.0.113.10'), first);
    assert.equal(first.statusCode, 200);
    assert.equal(first.payload.guest, true);
    assert.equal(first.payload.summary, 'A server-enforced guest summary.');
    assert.equal(openAiCalls, 1);

    const second = makeRes();
    await handler(makeReq('203.0.113.10'), second);
    assert.equal(second.statusCode, 429);
    assert.equal(second.payload.error, 'RATE_LIMITED');
    assert.equal(openAiCalls, 1, 'the refused guest call never reached OpenAI');

    const otherIp = makeRes();
    await handler(makeReq('203.0.113.11'), otherIp);
    assert.equal(otherIp.statusCode, 200, 'the allowance is keyed per IP');
    assert.equal(openAiCalls, 2);
  } finally {
    globalThis.fetch = saved.fetch;
    if (saved.url === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = saved.url;
    if (saved.key === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = saved.key;
    if (saved.openai === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = saved.openai;
  }
});

test('guest summaries fail closed when the counter store is not configured', async () => {
  const { default: handler } = await import(summarizePath);
  const saved = {
    url: process.env.SUPABASE_URL,
    projectUrl: process.env.SUPABASE_PROJECT_URL,
    nextUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
    anon: process.env.SUPABASE_ANON_KEY,
    key: process.env.SUPABASE_SERVICE_ROLE_KEY,
    fetch: globalThis.fetch
  };
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_PROJECT_URL;
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.SUPABASE_ANON_KEY;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;

  let openAiCalls = 0;
  globalThis.fetch = async () => {
    openAiCalls += 1;
    throw new Error('no network expected');
  };

  try {
    const res = makeRes();
    await handler(makeReq('203.0.113.12'), res);
    assert.equal(res.statusCode, 503);
    assert.equal(res.payload.error, 'RATE_LIMIT_UNAVAILABLE');
    assert.equal(openAiCalls, 0, 'no paid OpenAI call happens without a working guest counter');
  } finally {
    globalThis.fetch = saved.fetch;
    const restore = (name, value) => {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    };
    restore('SUPABASE_URL', saved.url);
    restore('SUPABASE_PROJECT_URL', saved.projectUrl);
    restore('NEXT_PUBLIC_SUPABASE_URL', saved.nextUrl);
    restore('SUPABASE_ANON_KEY', saved.anon);
    restore('SUPABASE_SERVICE_ROLE_KEY', saved.key);
  }
});

// tests/turnstile-siteverify.test.js
//
// /api/auth refuses Turnstile-protected attempts a half-configured deployment can never accept.
// Setting TURNSTILE_SECRET without TURNSTILE_HOSTNAMES used to fail every sign-in with "Please
// complete the verification challenge", which blames the reader for an operator error. It is now a
// logged server error (503) naming the missing setting.
//
// The acceptance rule itself is also pinned: siteverify answering success is not enough. The token
// must have been minted for our action and one of our hostnames, so a token minted elsewhere cannot
// unlock the endpoint.
import test from 'node:test';
import assert from 'node:assert/strict';

import authHandler from '../api/auth.js';

const ENV_KEYS = [
  'TURNSTILE_SECRET',
  'TURNSTILE_SECRET_KEY',
  'TURNSTILE_HOSTNAMES',
  'SUPABASE_URL',
  'SUPABASE_PROJECT_URL',
  'NEXT_PUBLIC_SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_ANON_KEY',
  'NEXT_PUBLIC_SUPABASE_ANON_KEY'
];

const BASE_ENV = {
  SUPABASE_URL: 'https://project.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
  SUPABASE_ANON_KEY: 'anon-key'
};

async function withEnv(overrides, fn) {
  const saved = new Map(ENV_KEYS.map((key) => [key, process.env[key]]));
  for (const key of ENV_KEYS) delete process.env[key];
  Object.assign(process.env, overrides);
  try {
    return await fn();
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

// Routes the handler's outbound calls: siteverify is answered with `siteverifyBody`, the rate-limit
// RPCs get the smallest answers that let the request through, and GoTrue rejects the credentials.
function stubFetch(siteverifyBody) {
  const originalFetch = globalThis.fetch;
  const siteverifyCalls = [];

  globalThis.fetch = async (url, init = {}) => {
    const target = String(url);

    if (target.includes('challenges.cloudflare.com')) {
      siteverifyCalls.push(new URLSearchParams(String(init.body || '')));
      return jsonResponse(siteverifyBody);
    }
    if (target.includes('/rest/v1/rpc/rate_limit_ttl')) return jsonResponse([]);
    if (target.includes('/rest/v1/rpc/rate_limit_hit')) {
      const { p_bumps = [] } = JSON.parse(init.body || '{}');
      return jsonResponse(
        p_bumps.map((bump) => ({
          counter_key: bump.key,
          hit_count: 1,
          seconds_left: bump.window_seconds
        }))
      );
    }
    if (target.includes('/rest/v1/rpc/rate_limit_clear')) return new Response('', { status: 200 });
    if (target.includes('/auth/v1/')) {
      return jsonResponse({ msg: 'Invalid login credentials' }, 400);
    }
    throw new Error(`unexpected outbound call: ${target}`);
  };

  return {
    siteverifyCalls,
    restore() {
      globalThis.fetch = originalFetch;
    }
  };
}

function mockRes() {
  const res = {
    statusCode: 0,
    body: null,
    headers: {},
    setHeader(key, value) { this.headers[key] = value; },
    status(code) { this.statusCode = code; return res; },
    json(body) { this.body = body; return res; }
  };
  return res;
}

function signinRequest(captchaToken = 'token-123') {
  return {
    method: 'POST',
    headers: { 'x-forwarded-for': '203.0.113.9' },
    body: { action: 'signin', email: 'reader@example.com', password: 'correct-horse', captchaToken }
  };
}

async function signinWith(env, siteverifyBody) {
  const stub = stubFetch(siteverifyBody);
  try {
    const res = mockRes();
    await withEnv(env, () => authHandler(signinRequest(), res));
    return { res, siteverifyCalls: stub.siteverifyCalls };
  } finally {
    stub.restore();
  }
}

test('a secret with no hostname allowlist is a logged server error, not a challenge failure', async (t) => {
  const logged = t.mock.method(console, 'error', () => {});

  const { res, siteverifyCalls } = await signinWith(
    { ...BASE_ENV, TURNSTILE_SECRET: 'turnstile-secret' },
    { success: true, action: 'auth', hostname: 'marginalia-rme.vercel.app' }
  );

  assert.equal(res.statusCode, 503, 'a misconfigured deployment is unavailable, not a 400 at the reader');
  assert.match(res.body.error, /TURNSTILE_HOSTNAMES/);
  assert.doesNotMatch(res.body.error, /complete the verification challenge/i);
  assert.equal(siteverifyCalls.length, 0, 'nothing can be verified without an allowlist');
  const messages = logged.mock.calls.map((call) => call.arguments.join(' '));
  assert.ok(
    messages.some((message) => /Turnstile is misconfigured/.test(message) && /TURNSTILE_HOSTNAMES/.test(message)),
    'the missing setting is named in the server log'
  );
});

test('siteverify success with the wrong action is still rejected', async () => {
  const { res, siteverifyCalls } = await signinWith(
    { ...BASE_ENV, TURNSTILE_SECRET: 'turnstile-secret', TURNSTILE_HOSTNAMES: 'marginalia-rme.vercel.app' },
    { success: true, action: 'signin', hostname: 'marginalia-rme.vercel.app' }
  );

  assert.equal(siteverifyCalls.length, 1, 'the token was actually checked');
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.requireCaptcha, true);
  assert.match(res.body.error, /Verification failed/);
});

test('siteverify success from an unapproved hostname is still rejected', async () => {
  const { res } = await signinWith(
    { ...BASE_ENV, TURNSTILE_SECRET: 'turnstile-secret', TURNSTILE_HOSTNAMES: 'marginalia-rme.vercel.app' },
    { success: true, action: 'auth', hostname: 'evil.example' }
  );

  assert.equal(res.statusCode, 400);
  assert.equal(res.body.requireCaptcha, true);
  assert.match(res.body.error, /Verification failed/);
});

test('a success for our action and hostname passes the challenge gate', async () => {
  // Reaching GoTrue (whose stub rejects the credentials) proves the captcha gate opened; a 400 with
  // requireCaptcha would mean it did not.
  const { res } = await signinWith(
    { ...BASE_ENV, TURNSTILE_SECRET: 'turnstile-secret', TURNSTILE_HOSTNAMES: 'marginalia-rme.vercel.app' },
    { success: true, action: 'auth', hostname: 'marginalia-rme.vercel.app' }
  );

  assert.equal(res.statusCode, 401);
  assert.equal(res.body.error, 'Invalid login credentials');
  assert.equal(res.body.requireCaptcha, undefined);
});

test('no secret configured still skips Turnstile for local development', async () => {
  const { res, siteverifyCalls } = await signinWith(
    { ...BASE_ENV },
    { success: true, action: 'auth', hostname: 'marginalia-rme.vercel.app' }
  );

  assert.equal(siteverifyCalls.length, 0);
  assert.equal(res.statusCode, 401, 'the request proceeds to GoTrue');
});

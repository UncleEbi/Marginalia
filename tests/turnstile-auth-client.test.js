// tests/turnstile-auth-client.test.js
//
// With a Turnstile secret configured, /api/auth refuses a tokenless sign-in before it looks at the
// password and answers 400 { requireCaptcha: true }. The client used to count that as a failed
// attempt and only reveal the widget after three, so a fresh reader was told to "complete the
// verification challenge" with nothing on screen to complete. This pins the fix: the first refusal
// shows the widget.
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractFunction } from './helpers/extract-function.mjs';

// The real shipped function, pulled out of public/app.js (a classic DOM script Node cannot import).
const submitAuth = extractFunction('submitAuth');

function jsonResponse(body, status) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    json: async () => body
  };
}

// submitAuth runs against app.js module state through globals; each case supplies its own copy and
// records what the DOM helpers were asked to do.
function harness(response) {
  const calls = { showCaptcha: 0, resetCaptcha: 0, alerts: [], busy: [], requests: [] };
  const overrides = {
    authStatusAlert: { style: {} },
    supabaseClient: { auth: { setSession: async () => {} } },
    authEmail: { value: 'reader@example.com' },
    authPass: { value: 'correct-horse' },
    TURNSTILE_SITE_KEY: '0x4AAAAAAGc4yDQRWCgALFiI',
    captchaRequired: false,
    captchaToken: '',
    authFailures: 0,
    authCooldownTimer: null,
    setAuthBusy: (busy, label) => calls.busy.push({ busy, label }),
    showAuthAlert: (msg, type) => calls.alerts.push({ msg, type }),
    showCaptchaChallenge: () => { calls.showCaptcha += 1; },
    resetCaptchaChallenge: () => { calls.resetCaptcha += 1; },
    startAuthCooldown: () => {},
    fetch: async (url, init) => {
      calls.requests.push({ url, body: JSON.parse(init.body) });
      return response;
    }
  };

  const saved = new Map();
  for (const [key, value] of Object.entries(overrides)) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }

  return {
    calls,
    restore() {
      for (const [key, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else delete globalThis[key];
      }
    }
  };
}

test('a requireCaptcha 400 reveals the widget on the first attempt', async () => {
  const { calls, restore } = harness(
    jsonResponse({ error: 'Please complete the verification challenge.', requireCaptcha: true }, 400)
  );
  let failuresAfter;
  try {
    await submitAuth('signin');
    failuresAfter = globalThis.authFailures;
  } finally {
    restore();
  }

  assert.equal(calls.requests.length, 1, 'the first attempt was actually sent');
  assert.equal(calls.requests[0].body.captchaToken, '', 'a fresh reader has no token yet');
  assert.equal(calls.showCaptcha, 1, 'the widget is revealed immediately, not after three failures');
  assert.equal(failuresAfter, 0, 'a missing token is not a failed sign-in');
  assert.equal(calls.resetCaptcha, 1, 'a refused token cannot be reused, so the widget starts over');
  assert.equal(calls.alerts.length, 1);
  assert.match(calls.alerts[0].msg, /verification challenge/);
  assert.equal(calls.busy.at(-1).busy, false, 'the button is not left in the busy state');
});

test('wrong credentials still do not show the widget on the first attempt', async () => {
  const { calls, restore } = harness(jsonResponse({ error: 'Invalid login credentials' }, 401));
  try {
    await submitAuth('signin');
  } finally {
    restore();
  }

  assert.equal(calls.showCaptcha, 0, 'only the captcha gate reveals the widget up front');
  assert.equal(calls.alerts[0].msg, 'Invalid login credentials');
});

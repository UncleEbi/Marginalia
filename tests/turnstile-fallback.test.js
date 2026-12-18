// tests/turnstile-fallback.test.js
//
// When the Turnstile widget cannot load (blocked script, no network, ad blocker), the Account
// Access modal must not leave an empty space: showCaptchaChallenge surfaces a clear message and
// reveals the fallback element instead.
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractFunction } from './helpers/extract-function.mjs';

const showCaptchaChallenge = extractFunction('showCaptchaChallenge');

function harness({ hasTurnstile = false } = {}) {
  const calls = { alerts: [], intervals: 0, cleared: 0 };
  const overrides = {
    TURNSTILE_SITE_KEY: '0x4AAAAAAGc4yDQRWCgALFiI',
    turnstileWrap: { style: {} },
    turnstileWidgetEl: {},
    turnstileFallback: { style: {} },
    window: hasTurnstile ? { turnstile: { render: () => 1 } } : {},
    captchaRequired: false,
    captchaToken: '',
    turnstileWidgetId: null,
    turnstileWaitTimer: null,
    renderTurnstileWidget: () => false,
    showAuthAlert: (msg, type) => calls.alerts.push({ msg, type }),
    setInterval: (cb) => { calls.intervals += 1; return calls.intervals; },
    clearInterval: () => { calls.cleared += 1; }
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

test('showCaptchaChallenge shows a clear message when the widget cannot load', () => {
  const { calls, restore } = harness({ hasTurnstile: false });
  try {
    showCaptchaChallenge();
  } finally {
    restore();
  }
  assert.equal(calls.alerts.length, 1, 'a message is shown instead of an empty space');
  assert.match(calls.alerts[0].msg, /couldn't load/i);
  assert.match(calls.alerts[0].msg, /connection/i);
  assert.match(calls.alerts[0].msg, /blocker/i);
});

test('showCaptchaChallenge hides the fallback once the widget renders', () => {
  const { restore } = harness({ hasTurnstile: true });
  const fallback = globalThis.turnstileFallback;
  // make render succeed
  globalThis.renderTurnstileWidget = () => true;
  fallback.style.display = '';
  try {
    showCaptchaChallenge();
  } finally {
    restore();
  }
  assert.equal(fallback.style.display, 'none', 'fallback hidden after render');
});
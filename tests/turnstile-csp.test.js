// tests/turnstile-csp.test.js
//
// The Turnstile widget is an iframe served from challenges.cloudflare.com. The site CSP sets
// default-src 'self' and has no frame-src fallback, so the widget iframe was blocked and the
// sign-in modal showed "Please complete the verification challenge" with nothing to complete.
// This pins the frame-src allowlist so removing it cannot silently hide the challenge again.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const TURNSTILE_ORIGIN = 'https://challenges.cloudflare.com';

const vercel = JSON.parse(readFileSync(fileURLToPath(new URL('../vercel.json', import.meta.url)), 'utf8'));

function siteCsp() {
  const header = (vercel.headers || [])
    .filter((entry) => entry.source === '/(.*)')
    .flatMap((entry) => entry.headers || [])
    .find((item) => item.key.toLowerCase() === 'content-security-policy');
  return header ? header.value : '';
}

function directive(csp, name) {
  const match = csp.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name} `));
  return match ? match.slice(name.length + 1).split(/\s+/) : [];
}

test('the site CSP allows the Turnstile iframe to load', () => {
  const csp = siteCsp();
  assert.ok(csp, 'vercel.json declares a Content-Security-Policy for the site');
  assert.ok(
    directive(csp, 'frame-src').includes(TURNSTILE_ORIGIN),
    'frame-src names https://challenges.cloudflare.com; default-src would block the widget'
  );
});

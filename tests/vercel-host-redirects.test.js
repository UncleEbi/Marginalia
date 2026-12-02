// tests/vercel-host-redirects.test.js
//
// Turnstile only accepts sign-in from the hostnames the widget is configured for
// (marginalia-rme.vercel.app, and localhost for development). The other production
// hostnames Vercel hands out — the team alias and the git-branch alias — are not on
// that list, so a reader who lands there gets a challenge that can never pass.
// vercel.json redirects them to the canonical host; this pins the rules so deleting
// one cannot silently put sign-in back on a host Turnstile rejects.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const CANONICAL_HOST = 'marginalia-rme.vercel.app';
const CANONICAL_ORIGIN = `https://${CANONICAL_HOST}`;
const ALIASES = ['marginalia-ebi12.vercel.app', 'marginalia-git-main-ebi12.vercel.app'];

const vercel = JSON.parse(readFileSync(fileURLToPath(new URL('../vercel.json', import.meta.url)), 'utf8'));

function hostConditions(entry) {
  return (entry.has || []).filter((condition) => condition.type === 'host');
}

function rulesForHost(host) {
  return (vercel.redirects || []).filter((entry) =>
    hostConditions(entry).some((condition) => condition.value === host)
  );
}

for (const host of ALIASES) {
  test(`${host} redirects to the canonical host`, () => {
    const rules = rulesForHost(host);
    assert.equal(rules.length, 1, `exactly one redirect is declared for ${host}`);

    const [rule] = rules;
    assert.equal(rule.source, '/(.*)', 'every path on the alias is covered, not just the sign-in page');
    assert.equal(
      rule.destination,
      `${CANONICAL_ORIGIN}/$1`,
      'the path (and its query) reach the canonical host, so a deep link still works'
    );
    assert.equal(rule.permanent, true, 'a 308 tells browsers and crawlers the alias is not the site');
  });
}

test('the canonical host is never redirected away from itself', () => {
  const rules = rulesForHost(CANONICAL_HOST);
  assert.equal(rules.length, 0, `${CANONICAL_HOST} must serve sign-in, not bounce it`);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  REFERRAL_CHARS,
  REFERRAL_CAP,
  generateReferralCode,
  normalizeReferralCode,
  isReferralCode,
  referralLink,
  redemptionProblem,
  creditReferralChars
} from '../lib/referrals.js';
import referralHandler from '../api/referral.js';
import { TIERS } from '../api/_lib/rate-limit.js';

test('a code is 8 characters from an unambiguous alphabet', () => {
  for (let i = 0; i < 200; i += 1) {
    const code = generateReferralCode();
    assert.equal(code.length, 8);
    assert.match(code, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/);
    // O/0 and I/1 are the pairs people mistype when a code is read aloud or copied by hand.
    assert.doesNotMatch(code, /[O0I1]/);
  }
});

test('codes are normalised the way people type them', () => {
  assert.equal(normalizeReferralCode(' abcd-2345 '), 'ABCD2345');
  assert.equal(normalizeReferralCode('ABCD 2345'), 'ABCD2345');
  assert.equal(isReferralCode('abcd2345'), true);
  assert.equal(isReferralCode('ABCD234'), false, 'too short');
  assert.equal(isReferralCode('ABCD23O5'), false, 'contains an ambiguous character');
  assert.equal(isReferralCode(''), false);
  assert.equal(isReferralCode(null), false);
});

test('the invite link carries the code and nothing else', () => {
  assert.equal(referralLink('https://marginalia-rme.vercel.app', 'ABCD2345'),
    'https://marginalia-rme.vercel.app/?ref=ABCD2345');
  assert.equal(referralLink('https://marginalia-rme.vercel.app/', 'ABCD2345'),
    'https://marginalia-rme.vercel.app/?ref=ABCD2345', 'a trailing slash is not doubled');
});

test('the referral rules refuse self-referral and stop at the cap', () => {
  assert.equal(redemptionProblem({ inviterId: 'a', inviteeId: 'a', creditedForInviter: 0 }), 'self');
  assert.equal(redemptionProblem({ inviterId: 'a', inviteeId: 'b', creditedForInviter: REFERRAL_CAP }), 'cap');
  assert.equal(redemptionProblem({ inviterId: 'a', inviteeId: 'b', creditedForInviter: REFERRAL_CAP - 1 }), null);
  assert.equal(redemptionProblem({ inviterId: 'a', inviteeId: 'b', creditedForInviter: 0 }), null);
  assert.equal(redemptionProblem({ inviterId: null, inviteeId: 'b', creditedForInviter: 0 }), 'unknown');
});

test('the credit is a top-up, not a monthly allowance', () => {
  // The bucket that never resets is the one that has to be topped up: a monthly bucket would wipe
  // the referral at the next refill, which would make the reward feel like a loan.
  const lib = fs.readFileSync('lib/referrals.js', 'utf8');
  assert.match(lib, /topup_neural_chars/);
  assert.doesNotMatch(lib, /neural_chars_remaining/);
  assert.equal(REFERRAL_CHARS, 5000);
});

/** A tiny stand-in for the Supabase query builder: one row, compare-and-set on the guarded value. */
function fakeProfileDb(initial) {
  const state = { topup: initial, writes: 0, loseNextRace: false };
  const builder = (mode, payload) => {
    const api = {
      eq() { return api; },
      is() { return api; },
      maybeSingle() { return Promise.resolve({ data: { topup_neural_chars: state.topup }, error: null }); },
      select() {
        if (mode === 'update') {
          state.writes += 1;
          if (state.loseNextRace) { state.loseNextRace = false; return Promise.resolve({ data: [], error: null }); }
          state.topup = payload.topup_neural_chars;
          return Promise.resolve({ data: [{ topup_neural_chars: state.topup }], error: null });
        }
        return api;
      }
    };
    return api;
  };
  return {
    state,
    from() {
      return {
        select: () => builder('select'),
        update: (payload) => builder('update', payload)
      };
    }
  };
}

test('crediting adds to the existing top-up balance', async () => {
  const db = fakeProfileDb(1200);
  assert.equal(await creditReferralChars(db, 'user-1'), true);
  assert.equal(db.state.topup, 1200 + REFERRAL_CHARS);
});

test('crediting starts from zero when the column is empty', async () => {
  const db = fakeProfileDb(null);
  assert.equal(await creditReferralChars(db, 'user-1'), true);
  assert.equal(db.state.topup, REFERRAL_CHARS);
});

test('a lost race is retried rather than dropped', async () => {
  const db = fakeProfileDb(0);
  db.state.loseNextRace = true;
  const before = db.state.writes;
  assert.equal(await creditReferralChars(db, 'user-1'), true);
  assert.equal(db.state.writes, before + 2, 'the second attempt is what lands');
  assert.equal(db.state.topup, REFERRAL_CHARS, 'the credit is applied once, not twice');
});

test('the referral tier is slow enough that codes cannot be guessed', () => {
  assert.ok(TIERS.referral);
  assert.equal(TIERS.referral.user.limit, 10);
  assert.equal(TIERS.referral.ip.limit, 30);
});

test('the endpoint refuses what it cannot trust', async () => {
  const statuses = [];
  const res = (capture) => ({
    setHeader: () => {},
    status(code) { statuses.push(code); capture.code = code; return this; },
    json(body) { capture.body = body; },
    end: () => {}
  });

  // Wrong method.
  let capture = {};
  await referralHandler({ method: 'PUT', headers: {} }, res(capture));
  assert.equal(capture.code, 405);

  // No Supabase in the test environment: refuse rather than credit nothing.
  capture = {};
  await referralHandler({ method: 'GET', headers: {}, query: {} }, res(capture));
  assert.equal(capture.code, 503);
});

test('the endpoint requires authentication when configured', async () => {
  const res = (capture) => ({
    setHeader: () => {},
    status(code) { capture.code = code; return this; },
    json(body) { capture.body = body; },
    end: () => {}
  });
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'anon-key';
  try {
    let capture = {};
    await referralHandler({ method: 'GET', headers: {}, query: {} }, res(capture));
    assert.equal(capture.code, 401, 'GET without a bearer token is rejected');

    capture = {};
    await referralHandler({ method: 'POST', headers: {}, body: {} }, res(capture));
    assert.equal(capture.code, 401, 'POST without a bearer token is rejected');
  } finally {
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_ANON_KEY;
  }
});

test('the browser never touches the ledger directly', () => {
  const app = fs.readFileSync('public/app.js', 'utf8');
  assert.doesNotMatch(app, /from\('referrals'\)/, 'the client goes through /api/referral');
  assert.doesNotMatch(app, /referral_code/, 'codes are minted and read server-side only');
  assert.match(app, /fetch\('\/api\/referral'/);
  assert.match(app, /REFERRAL_PENDING_KEY/);
});

test('the migration makes the ledger server-only', () => {
  const sql = fs.readFileSync('supabase/migrations/20261201_referrals.sql', 'utf8');
  assert.match(sql, /create table if not exists public\.referrals/i);
  assert.match(sql, /create unique index if not exists referrals_invitee_key on public\.referrals \(invitee_id\)/i);
  assert.match(sql, /alter table public\.referrals enable row level security/i);
  assert.match(sql, /revoke all on table public\.referrals from public, anon, authenticated/i);
  assert.match(sql, /add column if not exists referral_code text/i);
  assert.match(sql, /create unique index if not exists profiles_referral_code_key/i);
});

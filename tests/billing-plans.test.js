// Tests for the paid plan table and the Paystack handlers that depend on it.
//
// The prices are the contract: the paywall shows them, checkout charges them, and the webhook
// refuses anything that does not match them. These tests pin the table (two tiers x three terms,
// each with its own allowance) and the verification rules so a pricing change cannot silently
// desync the three.

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import initHandler from '../api/paystack-init.js';
import webhookHandler, { applyProUpgrade } from '../api/paystack-webhook.js';
import {
  PRO_PLANS, DEFAULT_PLAN_ID, DEFAULT_CURRENCY, MAX_PRO_STACK_DAYS, NGN_PER_USD, TIERS, PRO_PERIOD_DAYS,
  getPlan, tierAllowance, isProActive, nextProExpiry, nextQuotaReset, isQuotaResetDue, renewProQuota,
  refreshProQuota, planAmount, planTierLabel, currencyForCountry, proPriceDisplay, proUsdEquivalentDisplay,
  evaluateChargeEvent
} from '../lib/pro-plan.js';

// Paystack's published webhook source addresses; the handler allowlists them.
const PAYSTACK_IP = '52.31.139.75';

const DAY = 86400000;
const NOW = Date.parse('2026-10-15T12:00:00Z');
const iso = (ms) => new Date(ms).toISOString();

const studentMonthly = getPlan('student_monthly');
const studentQuarterly = getPlan('student_quarterly');
const studentYearly = getPlan('student_yearly');
const studioMonthly = getPlan('studio_monthly');
const studioQuarterly = getPlan('studio_quarterly');
const studioYearly = getPlan('studio_yearly');

// ---------------------------------------------------------------- plan table

test('lists only the two active Pro plans: monthly then yearly', () => {
  assert.deepEqual(PRO_PLANS.map((p) => p.id), ['pro_monthly', 'pro_yearly']);
  assert.equal(DEFAULT_PLAN_ID, 'pro_monthly', 'the monthly plan is the default');
  assert.deepEqual(PRO_PLANS.map((p) => p.days), [30, 365]);
  assert.deepEqual(PRO_PLANS.map((p) => p.months), [1, 12]);
});

test('legacy student, studio and quarterly plan ids still resolve for old checkout metadata', () => {
  for (const id of ['student_monthly', 'studio_monthly', 'student_yearly', 'studio_yearly']) {
    const plan = getPlan(id);
    assert.ok(plan, `${id} resolves`);
    assert.equal(plan.id, id, 'the legacy id is preserved on the resolved plan');
    assert.equal(planAmount(plan, 'NGN'), id.endsWith('_yearly') ? 1990000 : 240000);
    assert.equal(planAmount(plan, 'USD'), id.endsWith('_yearly') ? 4900 : 699);
  }
  const quarterly = getPlan('student_quarterly');
  assert.ok(quarterly, 'the old quarterly plan still validates');
  assert.equal(quarterly.days, 90);
  assert.equal(planAmount(quarterly, 'NGN'), 240000 * 3);
  assert.equal(planAmount(quarterly, 'USD'), 699 * 3);
});

test('the naira market charges the modal prices', () => {
  assert.equal(planAmount(studentMonthly, 'NGN'), 240000, 'Marginalia Pro is ₦2,400 / month');
  assert.equal(planAmount(studioMonthly, 'NGN'), 240000, 'legacy studio id uses the same Pro price');
  assert.equal(proPriceDisplay(planAmount(studentMonthly, 'NGN'), 'NGN'), '₦2,400');
  assert.equal(proPriceDisplay(planAmount(studioMonthly, 'NGN'), 'NGN'), '₦2,400');
});

test('the international market charges the modal dollar prices', () => {
  assert.equal(planAmount(studentMonthly, 'USD'), 699, 'Marginalia Pro is $6.99 / month');
  assert.equal(planAmount(studioMonthly, 'USD'), 699, 'legacy studio id uses the same Pro price');
  assert.equal(proPriceDisplay(planAmount(studentMonthly, 'USD'), 'USD'), '$6.99');
  assert.equal(proPriceDisplay(planAmount(studioMonthly, 'USD'), 'USD'), '$6.99');
  // The dollar table is its own price, not ₦2,400 converted.
  assert.ok(planAmount(studentMonthly, 'USD') / 100 > 2400 / NGN_PER_USD);
});

test('the market is chosen from the country, and only one market is ever offered', () => {
  assert.equal(currencyForCountry('NG'), 'NGN');
  assert.equal(currencyForCountry('ng'), 'NGN');
  assert.equal(currencyForCountry('US'), 'USD');
  assert.equal(currencyForCountry('GB'), 'USD');
  assert.equal(currencyForCountry(''), DEFAULT_CURRENCY, 'no country → home market');
  assert.equal(currencyForCountry(undefined), DEFAULT_CURRENCY);
  assert.equal(currencyForCountry(null), DEFAULT_CURRENCY);
});

test('monthly and yearly prices match the modal, with quarterly as 3 x monthly', () => {
  for (const currency of ['NGN', 'USD']) {
    assert.equal(planAmount(studentQuarterly, currency), planAmount(studentMonthly, currency) * 3);
    assert.equal(planAmount(studioQuarterly, currency), planAmount(studioMonthly, currency) * 3);
    assert.equal(planAmount(studioYearly, currency), planAmount(studentYearly, currency));
  }
  assert.equal(planAmount(studentYearly, 'NGN'), 1990000, '₦19,900 / year');
  assert.equal(planAmount(studentYearly, 'USD'), 4900, '$49 / year');
  assert.deepEqual(
    PRO_PLANS.map((p) => proPriceDisplay(planAmount(p, 'NGN'), 'NGN')),
    ['₦2,400', '₦19,900']
  );
  assert.deepEqual(
    PRO_PLANS.map((p) => proPriceDisplay(planAmount(p, 'USD'), 'USD')),
    ['$6.99', '$49']
  );
  assert.match(studentYearly.note, /save/i);
});

test('every term grants the tier’s monthly allowance, refilled each period', () => {
  // The term buys time, not a bigger lump: a yearly plan refills monthly for twelve months
  for (const plan of PRO_PLANS) {
    const tier = TIERS[plan.tier];
    assert.equal(plan.summaryCredits, tier.summaryCredits, `${plan.id} grants the monthly summaries`);
    assert.equal(plan.neuralChars, tier.neuralChars, `${plan.id} grants the monthly chars`);
  }
  assert.equal(studioMonthly.neuralChars, 300000, 'the Pro cap is per month, not per term');
});

test('tiers carry the Marginalia Pro label and shared allowance', () => {
  assert.deepEqual(tierAllowance('studio'), { label: 'Marginalia Pro', summaryCredits: 150, neuralChars: 300000 });
  assert.equal(tierAllowance('free'), null, 'free is not a purchasable tier');
  assert.equal(studioYearly.tier, 'studio');
});

test('every paid plan is named Marginalia Pro in both markets', () => {
  assert.equal(planTierLabel(studentMonthly, 'NGN'), 'Marginalia Pro');
  assert.equal(planTierLabel(studentMonthly, 'USD'), 'Marginalia Pro');
  assert.equal(planTierLabel(studioYearly, 'NGN'), 'Marginalia Pro');
  assert.equal(planTierLabel(studioYearly, 'USD'), 'Marginalia Pro');
  assert.deepEqual(tierAllowance('student', 'NGN'), { label: 'Marginalia Pro', summaryCredits: 150, neuralChars: 300000 });
  assert.deepEqual(tierAllowance('student', 'USD'), { label: 'Marginalia Pro', summaryCredits: 150, neuralChars: 300000 });
});

test('unknown plan ids resolve to nothing', () => {
  assert.equal(getPlan('pro_lifetime'), null);
  assert.equal(getPlan('enterprise_monthly'), null);
  assert.equal(getPlan(''), null);
  assert.equal(getPlan(undefined), null);
});

test('each plan shows a USD estimate that does not overstate the price', () => {
  assert.equal(NGN_PER_USD, 1332, 'the estimate uses the configured display rate');
  assert.equal(proUsdEquivalentDisplay(planAmount(studentMonthly, 'NGN')), '$1.80');
  assert.equal(proUsdEquivalentDisplay(planAmount(studentQuarterly, 'NGN')), '$5.41');
  assert.equal(proUsdEquivalentDisplay(planAmount(studentYearly, 'NGN')), '$15');
  assert.equal(proUsdEquivalentDisplay(planAmount(studioMonthly, 'NGN')), '$1.80');
  assert.equal(proUsdEquivalentDisplay(planAmount(studioQuarterly, 'NGN')), '$5.41');
  assert.equal(proUsdEquivalentDisplay(planAmount(studioYearly, 'NGN')), '$15');
});

test('the USD estimate is hidden, not invented, when it cannot be computed', () => {
  assert.equal(proUsdEquivalentDisplay(0), '');
  assert.equal(proUsdEquivalentDisplay('abc'), '');
  assert.equal(proUsdEquivalentDisplay(planAmount(studentMonthly, 'NGN'), 0), '', 'no rate → no estimate');
  assert.equal(proUsdEquivalentDisplay(planAmount(studentMonthly, 'NGN'), -5), '', 'negative rate → no estimate');
});

// ------------------------------------------------------- expiry per plan

test('each plan grants its own duration', () => {
  for (const plan of PRO_PLANS) {
    const expiry = nextProExpiry(null, NOW, plan.days, NOW);
    assert.equal(expiry.getTime(), NOW + plan.days * DAY, `${plan.id} grants ${plan.days} days`);
  }
});

test('renewing while active stacks from the current expiry', () => {
  const existing = NOW + 10 * DAY;
  assert.equal(nextProExpiry(iso(existing), NOW, studioYearly.days, NOW).getTime(), existing + 365 * DAY);
});

test('a stacked expiry cannot run past the cap', () => {
  const already = NOW + 300 * DAY;
  const capped = nextProExpiry(iso(already), NOW, 3650, NOW);
  assert.equal(capped.getTime(), already + MAX_PRO_STACK_DAYS * DAY);
});

test('pro is active only while the expiry is in the future', () => {
  assert.equal(isProActive({ tier: 'pro', pro_expires_at: iso(NOW + DAY) }, NOW), true);
  assert.equal(isProActive({ tier: 'pro', pro_expires_at: iso(NOW - DAY) }, NOW), false);
  assert.equal(isProActive({ tier: 'pro', pro_expires_at: null }, NOW), false);
  assert.equal(isProActive({ tier: 'free', pro_expires_at: iso(NOW + DAY) }, NOW), false);
});

// ------------------------------------------------ monthly allowance refills

test('the next refill lands a whole period ahead, never in the past', () => {
  assert.equal(PRO_PERIOD_DAYS, 30);
  assert.equal(nextQuotaReset(NOW, NOW).getTime(), NOW + 30 * DAY, 'fresh anchor lands one period out');
  assert.equal(nextQuotaReset(iso(NOW + 5 * DAY), NOW).getTime(), NOW + 5 * DAY, 'inside the period: unchanged');
  // A refill that runs a day late still steps from the purchase date, so the next one is 29 days
  // out rather than 30: the monthly anniversary does not drift forward every time someone is slow.
  assert.equal(nextQuotaReset(iso(NOW - DAY), NOW).getTime(), NOW + 29 * DAY);

  // Three months away still gets one refill, not three stacked ones
  const stale = NOW - 75 * DAY;
  const moved = nextQuotaReset(iso(stale), NOW).getTime();
  assert.ok(moved > NOW, 'the anchor always lands in the future');
  assert.equal(moved, stale + 90 * DAY);
});

test('a refill is due only for an active subscription with an anchor in the past', () => {
  const active = { tier: 'pro', pro_tier: 'student', pro_expires_at: iso(NOW + 200 * DAY) };
  assert.equal(isQuotaResetDue({ ...active, pro_quota_resets_at: iso(NOW - DAY) }, NOW), true);
  assert.equal(isQuotaResetDue({ ...active, pro_quota_resets_at: iso(NOW + DAY) }, NOW), false);
  assert.equal(isQuotaResetDue({ ...active, pro_quota_resets_at: null }, NOW), false, 'no anchor: left alone');
  assert.equal(isQuotaResetDue({ ...active, pro_quota_resets_at: iso(NOW - DAY), pro_expires_at: iso(NOW - DAY) }, NOW), false, 'expired');
  assert.equal(isQuotaResetDue({ tier: 'free', pro_quota_resets_at: iso(NOW - DAY) }, NOW), false, 'free');
});

// Minimal stand-in for the Supabase row builder: one profile row, written only while the anchor
// the caller read still matches (the compare-and-swap renewProQuota relies on).
function fakeDb(row) {
  const state = { row: { ...row }, updates: 0 };
  const api = {
    from() {
      const q = {
        filters: [], patch: null,
        update(patch) { q.patch = patch; return q; },
        select() { return q; },
        eq(k, v) { q.filters.push([k, v]); return q; },
        maybeSingle() {
          const matches = q.filters.every(([k, v]) => state.row[k] === v);
          return Promise.resolve({ data: matches ? state.row : null, error: null });
        },
        then(resolve) {
          const matches = q.filters.every(([k, v]) => state.row[k] === v);
          if (matches && q.patch) { Object.assign(state.row, q.patch); state.updates++; }
          return Promise.resolve({ data: matches ? [state.row] : [], error: null }).then(resolve);
        }
      };
      return q;
    }
  };
  return { api, state };
}

test('a due refill restores the monthly allowance and moves the anchor', async () => {
  const { api, state } = fakeDb({
    id: 'user-1', tier: 'pro', pro_tier: 'studio',
    pro_expires_at: iso(NOW + 300 * DAY), pro_quota_resets_at: iso(NOW),
    summary_credits_remaining: 0, neural_chars_remaining: 12
  });

  const renewed = await renewProQuota(api, 'user-1', state.row, NOW);
  assert.equal(renewed.summary_credits_remaining, 150, 'Pro summaries per month (fair-use cap)');
  assert.equal(renewed.neural_chars_remaining, 300000, 'Pro cloud voice chars per month');
  assert.equal(Date.parse(renewed.pro_quota_resets_at), NOW + 30 * DAY);
  assert.equal(state.updates, 1);
});

test('two refills racing on the same snapshot only apply once', async () => {
  const { api, state } = fakeDb({
    id: 'user-1', tier: 'pro', pro_tier: 'student',
    pro_expires_at: iso(NOW + 300 * DAY), pro_quota_resets_at: iso(NOW - DAY),
    summary_credits_remaining: 2, neural_chars_remaining: 0
  });
  const snapshot = { ...state.row };

  assert.ok(await renewProQuota(api, 'user-1', snapshot, NOW), 'first refill lands');
  assert.equal(await renewProQuota(api, 'user-1', snapshot, NOW), null, 'second finds the anchor moved');
  assert.equal(state.updates, 1, 'the balance was reset exactly once');
});

test('refreshProQuota refills a due account and leaves a current one alone', async () => {
  const due = fakeDb({
    id: 'user-1', tier: 'pro', pro_tier: 'student',
    pro_expires_at: iso(NOW + 200 * DAY), pro_quota_resets_at: iso(NOW - DAY),
    summary_credits_remaining: 1, neural_chars_remaining: 40
  });
  const refreshed = await refreshProQuota(due.api, 'user-1', NOW);
  assert.equal(refreshed.error, null);
  assert.equal(refreshed.profile.summary_credits_remaining, 150, 'refilled to the monthly allowance');
  assert.equal(refreshed.profile.neural_chars_remaining, 300000);
  assert.equal(due.state.updates, 1);

  // Mid-period: the balance is whatever the account has left, untouched
  const current = fakeDb({
    id: 'user-1', tier: 'pro', pro_tier: 'studio',
    pro_expires_at: iso(NOW + 200 * DAY), pro_quota_resets_at: iso(NOW + 5 * DAY),
    summary_credits_remaining: 7, neural_chars_remaining: 999
  });
  const untouched = await refreshProQuota(current.api, 'user-1', NOW);
  assert.equal(untouched.profile.summary_credits_remaining, 7);
  assert.equal(current.state.updates, 0);
});

// ------------------------------------------------ webhook event evaluation

const event = (over = {}, metaOver = {}, planId = 'student_monthly', currency = 'NGN') => ({
  event: 'charge.success',
  data: {
    status: 'success',
    amount: planAmount(getPlan(planId), currency),
    currency,
    reference: 'ref_abc123',
    paid_at: '2026-10-15T11:55:00Z',
    metadata: { user_id: 'user-1', plan: planId, ...metaOver },
    ...over
  }
});

test('accepts a correctly priced charge for each plan in either currency', () => {
  for (const plan of PRO_PLANS) {
    for (const currency of ['NGN', 'USD']) {
      const decision = evaluateChargeEvent(event({}, {}, plan.id, currency));
      assert.equal(decision.ok, true, `${plan.id} in ${currency} accepted`);
      assert.equal(decision.planId, plan.id);
      assert.equal(decision.durationDays, plan.days);
      assert.equal(decision.currency, currency);
    }
  }
});

test('rejects a charge whose amount does not match the plan it claims', () => {
  // Paying the monthly price but claiming the yearly plan must not grant a year
  const decision = evaluateChargeEvent(event({ amount: planAmount(studentMonthly, 'NGN') }, {}, 'student_yearly', 'NGN'));
  assert.equal(decision.ok, false);
  assert.match(decision.reason, /does not match/);
});

test('rejects the old prices and wrong-currency amounts', () => {
  assert.equal(evaluateChargeEvent(event({ amount: 200000 }, {}, 'student_monthly', 'NGN')).ok, false, 'old ₦2,000 monthly rejected');
  assert.equal(evaluateChargeEvent(event({ amount: 2000000 }, {}, 'student_yearly', 'NGN')).ok, false, 'old ₦20,000 yearly rejected');
  assert.equal(evaluateChargeEvent(event({ amount: 799 }, {}, 'student_monthly', 'NGN')).ok, false, 'old $7.99 sent as naira rejected');
  assert.equal(evaluateChargeEvent(event({ amount: 799 }, {}, 'student_monthly', 'USD')).ok, false, 'old $7.99 monthly rejected');
  assert.equal(evaluateChargeEvent(event({ amount: 7990 }, {}, 'student_yearly', 'USD')).ok, false, 'old $79.90 yearly rejected');
});

test('rejects a currency the plans are not sold in', () => {
  const decision = evaluateChargeEvent(event({ currency: 'EUR' }, {}, 'student_monthly', 'EUR'));
  assert.equal(decision.ok, false);
  assert.match(decision.reason, /not sold in EUR/);
});

test('rejects an unknown plan in the metadata', () => {
  const decision = evaluateChargeEvent(event({}, { plan: 'pro_lifetime' }));
  assert.equal(decision.ok, false);
  assert.match(decision.reason, /unknown plan/);
});

test('rejects missing plan, missing user, wrong currency and failed status', () => {
  assert.equal(evaluateChargeEvent(event({}, { plan: '' })).ok, false, 'missing plan');
  assert.equal(evaluateChargeEvent(event({}, { user_id: undefined })).ok, false, 'missing user_id');
  assert.equal(evaluateChargeEvent(event({ status: 'failed' })).ok, false, 'failed status');
  assert.equal(evaluateChargeEvent({ event: 'invoice.created', data: {} }).ok, false, 'other event type');
  assert.equal(evaluateChargeEvent(null).ok, false, 'null payload');
});

test('falls back to the transaction id when no reference is present', () => {
  const decision = evaluateChargeEvent(event({ reference: undefined, id: 4242 }));
  assert.equal(decision.ok, true);
  assert.equal(decision.reference, '4242');
});

// ------------------------------------------------------- handler behaviour

const res = () => ({
  statusCode: null, body: undefined, headers: {},
  setHeader(k, v) { this.headers[k] = v; },
  status(c) { this.statusCode = c; return this; },
  json(o) { this.body = o; return this; },
  send(s) { this.body = s; return this; }
});
const sign = (payload, secret) => crypto.createHmac('sha512', secret).update(payload).digest('hex');

test('GET /api/paystack-init lists every plan with its price, tier and allowance', async () => {
  const r = res();
  await initHandler({ method: 'GET', headers: {} }, r);

  assert.equal(r.statusCode, 200);
  assert.equal(r.body.currency, 'NGN', 'no geo header → home market');
  assert.equal(r.body.country, null);
  assert.equal(r.body.default_plan, 'pro_monthly');
  assert.deepEqual(r.body.plans.map((p) => p.id), ['pro_monthly', 'pro_yearly']);
  assert.deepEqual(r.body.plans.map((p) => p.tier_label), ['Marginalia Pro', 'Marginalia Pro']);
  assert.deepEqual(r.body.plans.map((p) => p.amount_display), ['₦2,400', '₦19,900']);
  assert.deepEqual(r.body.plans.map((p) => p.amount_usd_display), ['$1.80', '$15']);
  assert.deepEqual(r.body.plans.map((p) => p.days), [30, 365]);
  assert.deepEqual(r.body.plans.map((p) => [p.summary_credits, p.neural_chars]), [
    [150, 300000], [150, 300000]
  ]);
  assert.equal(r.body.usd_rate, NGN_PER_USD);
});

test('a visitor outside Nigeria sees only dollar prices', async () => {
  const r = res();
  await initHandler({ method: 'GET', headers: { 'x-vercel-ip-country': 'US' } }, r);

  assert.equal(r.statusCode, 200);
  assert.equal(r.body.currency, 'USD');
  assert.equal(r.body.country, 'US');
  assert.deepEqual(r.body.plans.map((p) => p.amount), [699, 4900]);
  assert.deepEqual(r.body.plans.map((p) => p.amount_display), ['$6.99', '$49']);
  assert.deepEqual(r.body.plans.map((p) => p.amount_usd_display), [null, null],
    'a dollar price needs no dollar estimate beside it');
  assert.deepEqual(r.body.plans.map((p) => p.tier_label), ['Marginalia Pro', 'Marginalia Pro']);
});

test('a Nigerian visitor is offered naira even behind another proxy', async () => {
  const r = res();
  await initHandler({ method: 'GET', headers: { 'cf-ipcountry': 'NG' } }, r);
  assert.equal(r.body.currency, 'NGN');
  assert.equal(r.body.plans[0].amount_display, '₦2,400');
});

test('POST rejects an unknown plan before touching Paystack', async () => {
  process.env.PAYSTACK_SECRET_KEY = 'test_secret';
  const r = res();
  await initHandler({ method: 'POST', headers: {}, body: { plan: 'pro_lifetime' } }, r);
  assert.equal(r.statusCode, 400);
  assert.match(r.body.error, /Unknown plan/);
});

test('POST without a session is 401, and other methods are 405', async () => {
  process.env.PAYSTACK_SECRET_KEY = 'test_secret';
  const unauth = res();
  await initHandler({ method: 'POST', headers: {}, body: { plan: 'studio_yearly' } }, unauth);
  assert.equal(unauth.statusCode, 401);

  const bad = res();
  await initHandler({ method: 'DELETE', headers: {} }, bad);
  assert.equal(bad.statusCode, 405);
  assert.equal(bad.headers.Allow, 'GET, POST');
});

test('webhook verifies the signature before anything else', async () => {
  process.env.PAYSTACK_SECRET_KEY = 'whsec_test';
  const payload = JSON.stringify(event());
  // An unexplained signature is checked against Paystack, and there is no such transaction
  const restore = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 404, json: async () => ({ status: false }) });
  try {
    const bad = res();
    await webhookHandler({ method: 'POST', headers: { 'x-paystack-signature': sign(payload, 'wrong'), 'x-forwarded-for': PAYSTACK_IP }, body: payload }, bad);
    assert.equal(bad.statusCode, 401, 'wrong signature');

    const missing = res();
    await webhookHandler({ method: 'POST', headers: {}, body: payload }, missing);
    assert.equal(missing.statusCode, 401, 'missing signature');
  } finally {
    globalThis.fetch = restore;
  }
});

test('a genuine delivery Vercel re-serialised is accepted via transaction verify', async () => {
  process.env.PAYSTACK_SECRET_KEY = 'whsec_test';
  process.env.SUPABASE_URL = 'http://127.0.0.1:1';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'fake';
  const good = event();
  let asked = null;

  const restore = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    const target = String(url);
    if (!target.includes('/transaction/verify/')) {
      // Supabase shares global fetch; make its read fail so the test stops before applying anything
      return { ok: false, status: 500, json: async () => ({ message: 'stub' }), text: async () => 'stub' };
    }
    asked = { url: target, auth: opts?.headers?.Authorization };
    return { ok: true, status: 200, json: async () => ({ status: true, data: good.data }) };
  };
  try {
    const r = res();
    // The body arrives as an object (Vercel's parsed form) but the signature was made from other
    // bytes, which is exactly the re-serialisation case this fallback exists for.
    await webhookHandler({ method: 'POST', headers: { 'x-paystack-signature': sign(JSON.stringify(good), 'different'), 'x-forwarded-for': PAYSTACK_IP }, body: good }, r);
    assert.equal(r.statusCode, 500, 'authenticated via verify, then reached the (unreachable) database');
  } finally {
    globalThis.fetch = restore;
  }
  assert.match(asked.url, /\/transaction\/verify\/ref_abc123$/);
  assert.equal(asked.auth, 'Bearer whsec_test');
});

test('a webhook that cannot reach Paystack to verify returns 502 so it is retried', async () => {
  process.env.PAYSTACK_SECRET_KEY = 'whsec_test';
  const payload = JSON.stringify(event());
  const restore = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('network down'); };
  try {
    const r = res();
    await webhookHandler({ method: 'POST', headers: { 'x-paystack-signature': 'nope', 'x-forwarded-for': PAYSTACK_IP }, body: payload }, r);
    assert.equal(r.statusCode, 502);
  } finally {
    globalThis.fetch = restore;
  }
});

test('a delivery from outside Paystack\'s published addresses is refused even with a valid signature', async () => {
  process.env.PAYSTACK_SECRET_KEY = 'whsec_test';
  const payload = JSON.stringify(event());
  const r = res();
  await webhookHandler({
    method: 'POST',
    headers: { 'x-paystack-signature': sign(payload, 'whsec_test'), 'x-forwarded-for': '203.0.113.5' },
    body: payload
  }, r);
  assert.equal(r.statusCode, 403, 'a forged delivery from a foreign address never reaches the DB');
});

test('PAYSTACK_WEBHOOK_ALLOWED_IPS extends the allowlist for a Paystack egress change', async () => {
  process.env.PAYSTACK_SECRET_KEY = 'whsec_test';
  process.env.PAYSTACK_WEBHOOK_ALLOWED_IPS = '198.51.100.9';
  const payload = JSON.stringify(event({ amount: 5000 }, {}, 'studio_yearly'));
  try {
    const r = res();
    await webhookHandler({
      method: 'POST',
      headers: { 'x-paystack-signature': sign(payload, 'whsec_test'), 'x-forwarded-for': '198.51.100.9' },
      body: payload
    }, r);
    assert.equal(r.statusCode, 200);
    assert.match(r.body, /Ignored: amount/);
  } finally {
    delete process.env.PAYSTACK_WEBHOOK_ALLOWED_IPS;
  }
});

test('webhook ignores a mismatched amount with 200 and never upgrades', async () => {
  process.env.PAYSTACK_SECRET_KEY = 'whsec_test';
  const payload = JSON.stringify(event({ amount: 5000 }, {}, 'studio_yearly'));
  const r = res();
  await webhookHandler({ method: 'POST', headers: { 'x-paystack-signature': sign(payload, 'whsec_test'), 'x-forwarded-for': PAYSTACK_IP }, body: payload }, r);
  assert.equal(r.statusCode, 200);
  assert.match(r.body, /Ignored: amount/);
});

test('webhook acks unknown plan events without granting anything', async () => {
  process.env.PAYSTACK_SECRET_KEY = 'whsec_test';
  const payload = JSON.stringify(event({}, { plan: 'pro_lifetime' }));
  const r = res();
  await webhookHandler({ method: 'POST', headers: { 'x-paystack-signature': sign(payload, 'whsec_test'), 'x-forwarded-for': PAYSTACK_IP }, body: payload }, r);
  assert.equal(r.statusCode, 200);
  assert.match(r.body, /Ignored: unknown plan/);
});

test('webhook reports 500 when it cannot reach the database, so Paystack retries', async () => {
  process.env.PAYSTACK_SECRET_KEY = 'whsec_test';
  process.env.SUPABASE_URL = 'http://127.0.0.1:1';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'fake';
  const payload = JSON.stringify(event({}, {}, 'student_quarterly'));
  const r = res();
  await webhookHandler({ method: 'POST', headers: { 'x-paystack-signature': sign(payload, 'whsec_test'), 'x-forwarded-for': PAYSTACK_IP }, body: payload }, r);
  assert.equal(r.statusCode, 500);
});

// ------------------------------------------------ granting a verified charge

// Minimal Supabase stand-in for the sequence applyProUpgrade runs: read the row, then either
// insert it (no row yet) or update it with a compare-and-swap on the expiry we read.
function profileDb(initialRow = null) {
  const state = { row: initialRow ? { ...initialRow } : null };
  const table = {
    select() {
      const q = {
        eq() { return q; },
        is() { return q; },
        maybeSingle: async () => ({ data: state.row ? { ...state.row } : null, error: null })
      };
      return q;
    },
    insert(row) {
      if (state.row) {
        return Promise.resolve({ error: { message: 'duplicate key value violates unique constraint "profiles_pkey"' } });
      }
      state.row = { ...row };
      return Promise.resolve({ error: null });
    },
    update(patch) {
      const q = {
        eq() { return q; },
        is() { return q; },
        select: async () => {
          if (!state.row) return { data: [], error: null };
          state.row = { ...state.row, ...patch };
          return { data: [{ pro_expires_at: state.row.pro_expires_at }], error: null };
        }
      };
      return q;
    }
  };
  return { state, from: () => table };
}

const PAID_AT = Date.parse('2026-11-13T10:00:00.000Z');

test('a paid charge creates the profile row a brand-new account does not have yet', async () => {
  const db = profileDb(null);
  const result = await applyProUpgrade(db, {
    userId: 'u_new',
    reference: 'ref_new',
    paidAt: PAID_AT,
    durationDays: 30,
    planId: 'student_monthly',
    customerEmail: 'buyer@example.com'
  });

  assert.equal(result.applied, true);
  assert.equal(db.state.row.id, 'u_new');
  assert.equal(db.state.row.email, 'buyer@example.com');
  assert.equal(db.state.row.tier, 'pro');
  assert.equal(db.state.row.pro_tier, 'student');
  assert.equal(db.state.row.last_payment_reference, 'ref_new');
  assert.equal(db.state.row.summary_credits_remaining, 150, 'the Pro allowance is seeded, not added');
  assert.equal(db.state.row.neural_chars_remaining, 300000);
  assert.equal(db.state.row.pro_expires_at, '2026-12-13T10:00:00.000Z');
  assert.equal(db.state.row.pro_quota_resets_at, '2026-12-13T10:00:00.000Z', 'one month, then refills');
});

test('a purchase upgrades an existing free profile', async () => {
  const db = profileDb({ tier: 'free', pro_expires_at: null, last_payment_reference: null });
  const result = await applyProUpgrade(db, {
    userId: 'u_free',
    reference: 'ref_a',
    paidAt: PAID_AT,
    durationDays: 365,
    planId: 'studio_yearly'
  });

  assert.equal(result.applied, true);
  assert.equal(db.state.row.tier, 'pro');
  assert.equal(db.state.row.pro_tier, 'studio');
  assert.equal(db.state.row.neural_chars_remaining, 300000);
  assert.equal(db.state.row.pro_expires_at, '2027-11-13T10:00:00.000Z');
});

test('a re-sent webhook does not credit the same payment twice', async () => {
  const db = profileDb({
    tier: 'pro',
    pro_tier: 'student',
    pro_expires_at: '2026-12-13T10:00:00.000Z',
    last_payment_reference: 'ref_same',
    summary_credits_remaining: 12,
    neural_chars_remaining: 900
  });

  const result = await applyProUpgrade(db, {
    userId: 'u1',
    reference: 'ref_same',
    paidAt: PAID_AT,
    durationDays: 30,
    planId: 'student_monthly'
  });

  assert.equal(result.applied, true);
  assert.equal(result.alreadyProcessed, true);
  assert.equal(db.state.row.pro_expires_at, '2026-12-13T10:00:00.000Z', 'expiry untouched');
  assert.equal(db.state.row.summary_credits_remaining, 12, 'spent allowance is not topped back up');
});

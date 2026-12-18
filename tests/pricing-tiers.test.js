// tests/pricing-tiers.test.js
//
// Contract checks for the shared two-tier pricing config and the server quota limits.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PRICING, FREE_NEURAL_CHARS, FREE_SUMMARY_CREDITS, PRO_NEURAL_CHARS, PRO_SUMMARY_CREDITS, checkoutUrls } from '../lib/pricing.js';
import { monthlyAllowance } from '../lib/quota-ops.js';
import {
  downgradeExpiredPro, getPlan, planAmount, PRO_PLANS,
  FREE_NEURAL_CHARS as PLAN_FREE_NEURAL, FREE_SUMMARY_CREDITS as PLAN_FREE_SUMMARY
} from '../lib/pro-plan.js';
import initHandler from '../api/paystack-init.js';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

test('shared pricing config carries the two tiers, dual-currency prices and exact limits', () => {
  assert.equal(PRICING.free.name, 'Free Reader');
  assert.equal(PRICING.pro.name, 'Marginalia Pro');
  assert.equal(PRICING.free.price.NGN, 0);
  assert.equal(PRICING.free.price.USD, 0);
  assert.deepEqual(PRICING.pro.prices.NGN, { monthly: 2400, yearly: 19900, yearlySavingsPct: 31 });
  assert.deepEqual(PRICING.pro.prices.USD, { monthly: 6.99, yearly: 49, yearlySavingsPct: 42 });
  assert.equal(FREE_NEURAL_CHARS, 15000);
  assert.equal(FREE_SUMMARY_CREDITS, 3);
  assert.equal(PRO_NEURAL_CHARS, 300000);
  assert.equal(PRO_SUMMARY_CREDITS, 150);
  assert.equal(PRICING.free.features.studioCloudVoices, '15,000 chars trial (~15 mins)');
  assert.equal(PRICING.pro.features.studioCloudVoices, '300,000 chars/month (~5 hours audio)');
  assert.equal(PRICING.free.features.aiSummaries, '3 free summaries total');
  assert.equal(PRICING.pro.features.aiSummaries, 'Unlimited (fair-use cap: 150/mo)');
  assert.equal(PRICING.free.features.byok, 'Supported (free)');
  assert.equal(PRICING.pro.features.byok, 'Supported (free)');
});

test('Paystack plan amounts match the prices shown in the Upgrade modal', () => {
  const monthly = getPlan('student_monthly');
  const yearly = getPlan('student_yearly');
  assert.equal(planAmount(monthly, 'NGN'), PRICING.pro.prices.NGN.monthly * 100);
  assert.equal(planAmount(monthly, 'USD'), PRICING.pro.prices.USD.monthly * 100);
  assert.equal(planAmount(yearly, 'NGN'), PRICING.pro.prices.NGN.yearly * 100);
  assert.equal(planAmount(yearly, 'USD'), PRICING.pro.prices.USD.yearly * 100);
  assert.equal(planAmount(monthly, 'NGN'), 240000);
  assert.equal(planAmount(yearly, 'NGN'), 1990000);
  assert.equal(planAmount(monthly, 'USD'), 699);
  assert.equal(planAmount(yearly, 'USD'), 4900);

  // Every server plan that offers monthly/yearly is priced from the shared config.
  for (const plan of PRO_PLANS) {
    if (plan.id.endsWith('_monthly')) {
      assert.equal(planAmount(plan, 'NGN'), 240000);
      assert.equal(planAmount(plan, 'USD'), 699);
    }
    if (plan.id.endsWith('_yearly')) {
      assert.equal(planAmount(plan, 'NGN'), 1990000);
      assert.equal(planAmount(plan, 'USD'), 4900);
    }
  }

  // The old price environment variables are no longer read: they cannot change a charge.
  const serverPlanSource = readFileSync(fileURLToPath(new URL('../lib/pro-plan.js', import.meta.url)), 'utf8');
  assert.doesNotMatch(serverPlanSource, /PAYSTACK_STUDENT_MONTHLY|PAYSTACK_STUDIO_MONTHLY/);
});

test('quota allowances use the shared Free and Pro limits', () => {
  assert.deepEqual(monthlyAllowance({ tier: 'free' }), { neural: 15000, ops: 3 });
  assert.deepEqual(monthlyAllowance(null), { neural: 15000, ops: 3 });
  assert.deepEqual(monthlyAllowance({ tier: 'pro', pro_tier: 'studio' }), { neural: 300000, ops: 150 });
  assert.deepEqual(monthlyAllowance({ tier: 'pro', pro_tier: 'student' }), { neural: 300000, ops: 150 });
  assert.equal(PLAN_FREE_NEURAL, 15000);
  assert.equal(PLAN_FREE_SUMMARY, 3);
});

test('expired Pro downgrade restores the Free trial limits', async () => {
  let patch = null;
  const db = {
    from() {
      const q = {
        update(p) { patch = p; return q; },
        eq() { return q; },
        lt() { return Promise.resolve({ error: null }); }
      };
      return q;
    }
  };
  assert.equal(await downgradeExpiredPro(db, 'u1'), true);
  assert.equal(patch.neural_chars_remaining, 15000);
  assert.equal(patch.summary_credits_remaining, 3);
});

test('checkout links are placeholders driven by environment variables', async () => {
  const env = {
    PAYSTACK_MONTHLY_NGN_URL: 'https://pay.example/ng-monthly',
    PAYSTACK_YEARLY_NGN_URL: 'https://pay.example/ng-yearly',
    GLOBAL_MONTHLY_USD_URL: 'https://pay.example/us-monthly',
    GLOBAL_YEARLY_USD_URL: 'https://pay.example/us-yearly'
  };
  assert.deepEqual(checkoutUrls(env), {
    NGN: { monthly: 'https://pay.example/ng-monthly', yearly: 'https://pay.example/ng-yearly' },
    USD: { monthly: 'https://pay.example/us-monthly', yearly: 'https://pay.example/us-yearly' }
  });
  assert.deepEqual(checkoutUrls({}), {
    NGN: { monthly: '', yearly: '' },
    USD: { monthly: '', yearly: '' }
  });

  const saved = { ...process.env };
  Object.assign(process.env, env);
  try {
    const res = {
      statusCode: null, body: null,
      status(c) { this.statusCode = c; return this; },
      json(o) { this.body = o; return this; }
    };
    await initHandler({ method: 'GET', headers: {} }, res);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.checkout_urls, checkoutUrls(env));
    assert.equal(res.body.pricing.pro.neuralCharsPerMonth, 300000);
  } finally {
    for (const key of Object.keys(env)) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
});

test('fallback Paystack checkout honors the currency selected in the modal', async () => {
  const saved = {
    url: process.env.SUPABASE_URL,
    key: process.env.SUPABASE_SERVICE_ROLE_KEY,
    paystack: process.env.PAYSTACK_SECRET_KEY,
    fetch: globalThis.fetch
  };
  process.env.SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
  process.env.PAYSTACK_SECRET_KEY = 'test-paystack-secret';

  let paystackBody = null;
  globalThis.fetch = async (url, init) => {
    const target = String(url);
    if (target.includes('/auth/v1/user')) {
      return new Response(JSON.stringify({ id: 'user-1', email: 'buyer@example.com' }), {
        status: 200, headers: { 'content-type': 'application/json' }
      });
    }
    if (target.includes('api.paystack.co/transaction/initialize')) {
      paystackBody = JSON.parse(init.body);
      return new Response(JSON.stringify({
        status: true,
        data: { authorization_url: 'https://checkout.paystack.com/test' }
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    throw new Error(`Unexpected fetch: ${target}`);
  };

  const post = async (geo, body) => {
    const res = {
      statusCode: null, body: null,
      status(c) { this.statusCode = c; return this; },
      json(o) { this.body = o; return this; }
    };
    await initHandler({
      method: 'POST',
      headers: { 'x-vercel-ip-country': geo, authorization: 'Bearer test-token' },
      body
    }, res);
    return res;
  };

  try {
    // A Nigerian visitor switches the modal to USD: Paystack must charge the dollar price.
    paystackBody = null;
    const usd = await post('NG', { plan: 'student_monthly', currency: 'USD' });
    assert.equal(usd.statusCode, 200);
    assert.equal(usd.body.currency, 'USD');
    assert.equal(usd.body.amount, 699);
    assert.equal(paystackBody.currency, 'USD');
    assert.equal(paystackBody.amount, 699);

    // A US visitor switches the modal to NGN: Paystack must charge the naira price.
    paystackBody = null;
    const ngn = await post('US', { plan: 'student_yearly', currency: 'NGN' });
    assert.equal(ngn.statusCode, 200);
    assert.equal(ngn.body.currency, 'NGN');
    assert.equal(ngn.body.amount, 1990000);
    assert.equal(paystackBody.currency, 'NGN');
    assert.equal(paystackBody.amount, 1990000);

    // Refill packs follow the same selected currency.
    paystackBody = null;
    const refill = await post('NG', { pack_id: 'pack_usd_299', currency: 'USD' });
    assert.equal(refill.statusCode, 200);
    assert.equal(refill.body.currency, 'USD');
    assert.equal(paystackBody.currency, 'USD');
    assert.equal(paystackBody.amount, 299);

    const mismatch = await post('NG', { pack_id: 'pack_ng_1000', currency: 'USD' });
    assert.equal(mismatch.statusCode, 400);
    assert.match(mismatch.body.error, /not sold in USD/);

    // Unsupported currencies are refused before auth or Paystack.
    paystackBody = null;
    const bad = await post('NG', { plan: 'student_monthly', currency: 'EUR' });
    assert.equal(bad.statusCode, 400);
    assert.match(bad.body.error, /Unsupported currency/);
    assert.equal(paystackBody, null);

    // GET exposes refill packs for both currencies so the modal can switch them.
    const getRes = {
      statusCode: null, body: null,
      status(c) { this.statusCode = c; return this; },
      json(o) { this.body = o; return this; }
    };
    await initHandler({ method: 'GET', headers: { 'x-vercel-ip-country': 'NG' } }, getRes);
    assert.deepEqual(getRes.body.refill_packs_by_currency.USD.map((p) => p.id), ['pack_usd_299', 'pack_usd_499']);
    assert.deepEqual(getRes.body.refill_packs_by_currency.NGN.map((p) => p.id), ['pack_ng_1000', 'pack_ng_2000']);

    // The client sends the modal's selected currency with both checkout requests.
    const app = readFileSync(fileURLToPath(new URL('../public/app.js', import.meta.url)), 'utf8');
    assert.match(app, /body: JSON\.stringify\(\{ \.\.\.\(planId \? \{ plan: planId \} : \{\}\), currency: getProCurrency\(\) \}\)/);
    assert.match(app, /body: JSON\.stringify\(\{ pack_id: packId, currency: getProCurrency\(\) \}\)/);
  } finally {
    globalThis.fetch = saved.fetch;
    const restore = (name, value) => {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    };
    restore('SUPABASE_URL', saved.url);
    restore('SUPABASE_SERVICE_ROLE_KEY', saved.key);
    restore('PAYSTACK_SECRET_KEY', saved.paystack);
  }
});

test('paywall markup exposes currency and billing toggles plus BYOK copy', () => {
  const html = readFileSync(fileURLToPath(new URL('../public/index.html', import.meta.url)), 'utf8');
  const { window } = new JSDOM(html);
  const doc = window.document;
  const paywall = doc.getElementById('paywallModal');
  const currencies = [...paywall.querySelectorAll('.currency-toggle-btn')].map((b) => b.dataset.currency);
  assert.deepEqual(currencies, ['NGN', 'USD']);
  assert.ok(doc.getElementById('paywallBillingToggle'), 'billing term toggle container exists');
  assert.match(doc.getElementById('paywallByokNote').textContent, /BYOK \(Bring Your Own Key\) is supported and free/);
  assert.match(html, /pricing\.config\.js[\s\S]*app\.js/, 'pricing config loads before app.js');
});

// Minimal browser stand-ins so the real app.js can render the Upgrade modal in jsdom.
function paywallDom() {
  const html = readFileSync(fileURLToPath(new URL('../public/index.html', import.meta.url)), 'utf8');
  const configJs = readFileSync(fileURLToPath(new URL('../public/pricing.config.js', import.meta.url)), 'utf8');
  const appJs = readFileSync(fileURLToPath(new URL('../public/app.js', import.meta.url)), 'utf8');
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://marginalia-rme.vercel.app/' });
  const w = dom.window;
  w.matchMedia = () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} });
  w.speechSynthesis = { getVoices: () => [], speak: () => {}, cancel: () => {}, pause: () => {}, resume: () => {}, addEventListener: () => {} };
  w.SpeechSynthesisUtterance = function (text) { this.text = text; };
  w.Audio = function () { return { play: async () => {}, pause: () => {}, addEventListener: () => {} }; };
  w.indexedDB = { open: () => ({ onupgradeneeded: null, onsuccess: null, onerror: null }) };
  w.supabase = {
    createClient: () => ({
      auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }) },
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) })
    })
  };
  w.eval(configJs);
  w.eval(appJs);
  return dom;
}

test('paywall renders both tiers, terms, prices, savings and exact remaining quota', async () => {
  const dom = paywallDom();
  try {
    const w = dom.window;
    w.localStorage.setItem('marginalia_quota_cache', JSON.stringify({ ai: 2, audio: 11400 }));
    await w.openPaywall();
    const modal = w.document.getElementById('paywallModal');
    const startText = modal.textContent;
    assert.match(startText, /Free Reader/);
    assert.match(startText, /Marginalia Pro/);
    assert.match(startText, /Forever Free/);
    assert.match(startText, /\$6\.99/);
    assert.match(startText, /\$49\/year/);
    assert.match(startText, /Save 42%/);
    assert.match(startText, /15,000 chars trial \(~15 mins\)/);
    assert.match(startText, /3 free summaries total/);
    assert.match(startText, /300,000 chars\/month \(~5 hours audio\)/);
    assert.match(startText, /Unlimited \(fair-use cap: 150\/mo\)/);
    assert.match(startText, /EPUB, PDF, DOCX & TXT Parsing/);
    assert.match(startText, /Synchronized Word Karaoke & Themes/);
    assert.match(startText, /Standard \/ On-Device Voices/);
    assert.match(startText, /Studio Cloud Voices \(OpenAI \/ ElevenLabs\)/);
    assert.match(startText, /AI Chapter & Document Summaries/);
    assert.match(startText, /Custom API Keys \(BYOK\)/);
    assert.match(startText, /Supported \(free\)/);
    assert.match(startText, /2 of 3 free summaries left/);
    assert.match(startText, /11,400 \/ 15,000 trial chars left/);
    assert.doesNotMatch(startText, /Free Free Reader/);

    // Currency toggle to NGN shows naira prices and the 31% yearly saving badge.
    w.document.querySelector('#paywallModal .currency-toggle-btn[data-currency="NGN"]').click();
    await new Promise((r) => setTimeout(r, 20));
    const ngnText = modal.textContent;
    assert.match(ngnText, /₦2,400/);
    assert.match(ngnText, /₦19,900/);
    assert.match(ngnText, /Save 31%/);
    assert.match(ngnText, /Founding Rate/);

    // Yearly billing toggle switches the selected term and shows the billed-yearly badge.
    const yearlyBtn = modal.querySelector('.pro-term-btn[data-term="yearly"]');
    assert.ok(yearlyBtn, 'yearly billing toggle exists');
    yearlyBtn.click();
    await new Promise((r) => setTimeout(r, 10));
    assert.match(modal.textContent, /Billed yearly · Save 31%/);
  } finally {
    dom.window.close();
  }
});

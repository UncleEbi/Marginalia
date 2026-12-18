// lib/pro-plan.js
//
// Single source of truth for Marginalia's paid plans. Imported by the Paystack API handlers and the
// quota-checking endpoints so prices, plan names, durations, allowances and the meaning of "Pro is
// active" can never drift between files again.
//
// PRICING
// Two plans are sold: Free Reader and Marginalia Pro (Founding Rate). The paid prices and
// allowances come straight from public/pricing.config.js via lib/pricing.js so the Paystack charge
// always matches the Upgrade modal:
//
//                  Nigeria (NGN)                    International (USD)
//   Pro monthly    ₦2,400 / month                   $6.99 / month
//   Pro yearly     ₦19,900 / year (save 31%)        $49 / year (save 42%)
//
// The dollar table is its own price, not the naira price converted. Prices are deliberately not
// overridden by environment variables: an old env value must never charge a different amount from
// the one the modal showed. Only PAYSTACK_PRO_USD_RATE (display-only estimate) remains optional.
//
// WHAT PRO GRANTS (per month of the term)
//
//   Pro  150 AI summaries/OCR scans   300,000 Studio Cloud Voice chars
//
// Device voices, parsing, karaoke and BYOK are unlimited/free on both plans. Summaries and OCR
// share one balance (summary_credits_remaining).
//
// Allowances refresh monthly rather than arriving as one lump per term: a purchase seeds one
// month, and the balance is filled back up every PRO_PERIOD_DAYS for as long as the paid period
// lasts (pro_quota_resets_at). A yearly buyer therefore gets twelve monthly allowances instead of
// spending one twelve-month allowance over a whole year. Refills are lazy — applied by the
// endpoints that check Pro — so no scheduled job has to exist for this to work.
//
// Active plans are pro_monthly and pro_yearly. Legacy ids (student_*, studio_*, *_quarterly) are
// resolved as aliases so existing Paystack metadata still validates; they are not listed or sold.

import {
  PRICING,
  FREE_NEURAL_CHARS,
  FREE_SUMMARY_CREDITS,
  PRO_NEURAL_CHARS,
  PRO_SUMMARY_CREDITS
} from './pricing.js';

export { FREE_NEURAL_CHARS, FREE_SUMMARY_CREDITS, PRO_NEURAL_CHARS, PRO_SUMMARY_CREDITS };

// The currencies a plan can be sold in. Amounts are always minor units: kobo for NGN, cents for USD.
export const SUPPORTED_CURRENCIES = [...PRICING.currencies];

// Where there is no usable country (local dev, a privacy proxy, a non-Vercel host) the home market
// wins: showing a Nigerian student dollars costs a sale, showing an international visitor naira
// only costs them the cheaper price.
export const DEFAULT_CURRENCY = 'NGN';

// Server plan prices are derived from the shared pricing config (minor units: kobo / cents).
const PRO_PRICES = PRICING.pro.prices;
const PRO_MONTHLY = {
  NGN: Math.round(PRO_PRICES.NGN.monthly * 100),
  USD: Math.round(PRO_PRICES.USD.monthly * 100)
};
const PRO_YEARLY = {
  NGN: Math.round(PRO_PRICES.NGN.yearly * 100),
  USD: Math.round(PRO_PRICES.USD.yearly * 100)
};

// Naira prices are for Nigeria only; every other country is charged in dollars.
export function currencyForCountry(countryCode) {
  const code = String(countryCode || '').trim().toUpperCase();
  if (!code) return DEFAULT_CURRENCY;
  return code === 'NG' ? 'NGN' : 'USD';
}

// One paid tier: Marginalia Pro. Legacy tier ids (student, studio, pro_ng, pro_intl) still resolve
// to the same Pro allowance so existing profile rows keep working.
export const TIERS = {
  pro: {
    id: 'pro',
    name: PRICING.pro.name,
    monthly: PRO_MONTHLY,
    yearly: PRO_YEARLY,
    summaryCredits: PRO_SUMMARY_CREDITS,
    neuralChars: PRO_NEURAL_CHARS
  }
};

const LEGACY_TIER_IDS = new Set(['student', 'studio', 'pro_ng', 'pro_intl']);

function isKnownTier(tierId) {
  const id = String(tierId || '').trim().toLowerCase();
  return id === 'pro' || LEGACY_TIER_IDS.has(id);
}

// The tier name shown for a plan in one market. Both markets sell the same Marginalia Pro plan.
export function tierLabel(tierId, _currency = DEFAULT_CURRENCY) {
  return isKnownTier(tierId) ? PRICING.pro.name : '';
}

// Monthly and yearly are the only plans offered in the modal. Quarterly and the old student/studio
// ids stay resolvable below so existing Paystack metadata still validates.
const ACTIVE_DURATIONS = [
  { key: 'monthly', label: '1 month', months: 1, days: 30, note: '' },
  { key: 'yearly', label: '12 months', months: 12, days: 365, note: 'save 31% (NGN) / 42% (USD)' }
];

export const PRO_PLANS = ACTIVE_DURATIONS.map((d) => ({
  id: `pro_${d.key}`,
  tier: 'pro',
  label: d.label,
  note: d.note,
  months: d.months,
  days: d.days,
  amounts: d.key === 'yearly' ? { ...PRO_YEARLY } : { ...PRO_MONTHLY },
  summaryCredits: PRO_SUMMARY_CREDITS,
  neuralChars: PRO_NEURAL_CHARS
}));

export const DEFAULT_PLAN_ID = PRO_PLANS[0].id;

// Legacy checkout metadata used student_* and studio_* ids, and a 3-month term. They are aliases,
// not extra rows in PRO_PLANS, so the API lists only the plans the modal actually sells.
const LEGACY_QUARTERLY_PLAN = {
  id: 'pro_quarterly',
  tier: 'pro',
  label: '3 months',
  note: '',
  months: 3,
  days: 90,
  amounts: {
    NGN: PRO_MONTHLY.NGN * 3,
    USD: PRO_MONTHLY.USD * 3
  },
  summaryCredits: PRO_SUMMARY_CREDITS,
  neuralChars: PRO_NEURAL_CHARS
};

const LEGACY_PLAN_ALIASES = {
  student_monthly: 'pro_monthly',
  studio_monthly: 'pro_monthly',
  student_yearly: 'pro_yearly',
  studio_yearly: 'pro_yearly',
  student_quarterly: 'pro_quarterly',
  studio_quarterly: 'pro_quarterly'
};

export function getPlan(planId) {
  const id = String(planId || '');
  const canonicalId = LEGACY_PLAN_ALIASES[id] || id;
  const plan = canonicalId === LEGACY_QUARTERLY_PLAN.id
    ? LEGACY_QUARTERLY_PLAN
    : PRO_PLANS.find((p) => p.id === canonicalId);
  if (!plan) return null;
  if (id === plan.id) return plan;
  // Keep the legacy id and its old pro_tier label on the resolved plan so existing webhook
  // metadata and profile rows stay consistent.
  const legacyTier = id.startsWith('studio_') ? 'studio' : 'student';
  return { ...plan, id, tier: legacyTier };
}

// What a plan costs in one market, in that currency's minor unit. Null when the plan is not sold
// in that currency, so callers can refuse rather than guess a price.
export function planAmount(plan, currency = DEFAULT_CURRENCY) {
  if (!plan || !plan.amounts) return null;
  const amount = plan.amounts[String(currency || '').trim().toUpperCase()];
  return Number.isFinite(amount) ? amount : null;
}

// Both markets sell the same Marginalia Pro plan.
export function planTierLabel(plan, _currency = DEFAULT_CURRENCY) {
  return plan ? PRICING.pro.name : '';
}

// The monthly allowance a tier buys, for anything that needs to label a balance.
export function tierAllowance(tierId, currency = DEFAULT_CURRENCY) {
  const label = tierLabel(tierId, currency);
  return label ? { label, summaryCredits: PRO_SUMMARY_CREDITS, neuralChars: PRO_NEURAL_CHARS } : null;
}

// Limits on how far an expiry may stack, so a stray repeated payment cannot grant years at once
export const MAX_PRO_STACK_DAYS = 400;

// Pro is active only while the account is tier 'pro' AND the expiry is in the future.
// All paid plans use tier 'pro'; pro_tier is legacy metadata and no longer selects an allowance.
// A null or unparseable expiry is deliberately NOT active: with the migration applied every Pro
// row has an expiry, so null can only mean a row the webhook never legitimately set.
export function isProActive(profile, now = Date.now()) {
  if (!profile || profile.tier !== 'pro') return false;
  const exp = profile.pro_expires_at ? Date.parse(profile.pro_expires_at) : NaN;
  return Number.isFinite(exp) && exp > now;
}

// Where a new charge's expiry lands:
//   - first purchase:            paid_at + plan duration
//   - renewal while still pro:   current expiry + plan duration (no free days lost)
//   - delayed/retried webhook:   paid_at + duration again (same input, same output -> idempotent)
export function nextProExpiry(existingExpiresAt, paidAt, durationDays, now = Date.now()) {
  // Accepts both ISO strings (straight from the database) and epoch-ms numbers (from the webhook)
  const toMs = (v) => (typeof v === 'number' && Number.isFinite(v)) ? v : (v ? Date.parse(v) : NaN);
  const existing = toMs(existingExpiresAt);
  const paid = toMs(paidAt);
  const base = Math.max(Number.isFinite(existing) ? existing : 0,
                        Number.isFinite(paid) ? paid : now);
  const days = Number.isFinite(durationDays) && durationDays > 0 ? durationDays : PRO_PLANS[0].days;
  return new Date(base + Math.min(days, MAX_PRO_STACK_DAYS) * 86400000);
}

// Display-only USD estimate for naira prices. Charges can be NGN or USD; this exists so a reader
// looking at the naira table can see a dollar estimate. Anchored to the same rate the naira prices
// were derived from, rounded to cents below $10 and to whole dollars above it (where the extra
// digits would only suggest a precision the exchange rate does not have).
//   PAYSTACK_PRO_USD_RATE   naira per USD used for the estimate. Default 1332.
export const NGN_PER_USD = (() => {
  const n = Number(process.env.PAYSTACK_PRO_USD_RATE);
  return Number.isFinite(n) && n > 0 ? n : 1332;
})();

// "$1.50" for a naira plan's "Approx. ~$1.50 USD" line (only naira prices need the estimate; a
// dollar price already is dollars). Returns '' when there is no amount or no usable rate, so
// callers can hide the estimate instead of showing a bogus number.
export function proUsdEquivalentDisplay(amountKobo, rate = NGN_PER_USD) {
  if (!(Number(amountKobo) > 0) || !(Number(rate) > 0)) return '';
  const usd = (amountKobo / 100) / rate;
  // ₦2,000 is about $1.50; rounding that to "$2.00" would overstate the cheapest plan by a third.
  const digits = usd < 10 ? 2 : 0;
  try {
    return new Intl.NumberFormat('en', {
      style: 'currency',
      currency: 'USD',
      currencyDisplay: 'narrowSymbol',
      minimumFractionDigits: digits,
      maximumFractionDigits: digits
    }).format(usd);
  } catch (e) {
    return `$${usd.toFixed(digits)}`;
  }
}

// "₦2,000" / "$7.99" for price labels. Falls back to a plain "799 USD" if Intl lacks the currency.
// Whole amounts drop their decimals (naira prices are always whole); a price with cents keeps them,
// because "$8" for $7.99 would round the headline price up.
export function proPriceDisplay(amountMinor, currency = DEFAULT_CURRENCY) {
  const major = (Number(amountMinor) || 0) / 100;
  const digits = Number.isInteger(major) ? 0 : 2;
  try {
    return new Intl.NumberFormat('en', {
      style: 'currency',
      currency,
      currencyDisplay: 'narrowSymbol',
      minimumFractionDigits: digits,
      maximumFractionDigits: digits
    }).format(major);
  } catch (e) {
    return `${major.toFixed(digits)} ${currency}`;
  }
}

// Pure decision function for an incoming Paystack webhook payload (the HMAC signature is
// verified separately by the caller). Returns either:
//   { ok: false, reason }   -> nothing is granted
//   { ok: true, userId, reference, paidAt, planId, durationDays } -> a verified successful charge
// Every check is explicit so nothing is granted on a partial or mismatched payload.
export function evaluateChargeEvent(event) {
  const ignore = (reason) => ({ ok: false, reason });

  if (!event || typeof event !== 'object') return ignore('payload is not an object');
  if (event.event !== 'charge.success') return ignore(`event type "${event.event || 'unknown'}"`);

  const data = event.data || {};
  if (data.status && data.status !== 'success') return ignore(`payment status "${data.status}"`);

  const meta = data.metadata || {};
  // The amount is checked against the price of the plan in the (signed) metadata, in the currency
  // the charge actually arrived in, so a charge for one plan can never be replayed as another —
  // including across tiers, and including a dollar charge posing as the cheaper naira plan.
  const plan = getPlan(meta.plan);
  if (!plan) return ignore(`unknown plan "${meta.plan || 'missing'}"`);

  const currency = String(data.currency || '').trim().toUpperCase();
  const expected = planAmount(plan, currency);
  if (expected == null) {
    return ignore(`${plan.id} is not sold in ${currency || 'an unknown currency'}`);
  }
  if (Number(data.amount) !== expected) {
    return ignore(`amount ${data.amount} does not match the ${plan.id} price ${expected} ${currency}`);
  }

  const userId = meta.user_id;
  if (!userId || typeof userId !== 'string') return ignore('metadata.user_id missing');

  const reference = data.reference || (data.id != null ? String(data.id) : '');
  if (!reference) return ignore('payment reference missing');

  const paidAt = data.paid_at ? Date.parse(data.paid_at) : Date.now();
  if (!Number.isFinite(paidAt)) return ignore('paid_at unparseable');

  return { ok: true, userId, reference, paidAt, planId: plan.id, durationDays: plan.days, currency };
}

// Best-effort lazy downgrade used by the endpoints that check Pro status: once a Pro account has
// expired, flip it back to free and restore the free quotas. Conditional on tier='pro' so a
// concurrent renewal is never clobbered; callers treat failure as "row already handled".
export async function downgradeExpiredPro(db, userId) {
  const { error } = await db
    .from('profiles')
    .update({
      tier: 'free',
      pro_tier: null,
      summary_credits_remaining: FREE_SUMMARY_CREDITS,
      neural_chars_remaining: FREE_NEURAL_CHARS,
      pro_quota_resets_at: null
    })
    .eq('id', userId)
    .eq('tier', 'pro')
    .lt('pro_expires_at', new Date().toISOString());
  return !error;
}

// How often a paid allowance refills. Matches the 30 days a monthly plan grants, so a 3-month plan
// refills three times and a yearly plan twelve.
export const PRO_PERIOD_DAYS = 30;
const PERIOD_MS = PRO_PERIOD_DAYS * 86400000;

// Where the next period boundary is, given the current anchor. Steps a whole number of periods, so
// someone who comes back after three months gets exactly one refill rather than three stacked ones
// (balances do not accumulate).
export function nextQuotaReset(anchorAt, now = Date.now()) {
  const anchor = typeof anchorAt === 'number' && Number.isFinite(anchorAt)
    ? anchorAt
    : (anchorAt ? Date.parse(anchorAt) : NaN);
  const base = Number.isFinite(anchor) ? anchor : now;
  if (base > now) return new Date(base);
  const periods = Math.floor((now - base) / PERIOD_MS) + 1;
  return new Date(base + periods * PERIOD_MS);
}

// True when a paid profile's allowance is due for its monthly refill. Rows with no anchor are left
// completely alone (that is a legacy row, not a reason to hand out a free refill).
export function isQuotaResetDue(profile, now = Date.now()) {
  if (!isProActive(profile, now)) return false;
  const due = profile.pro_quota_resets_at ? Date.parse(profile.pro_quota_resets_at) : NaN;
  return Number.isFinite(due) && due <= now;
}

// Applies one refill: reset the balances to the Pro monthly allowance and move the anchor on.
// Returns the updated row, or null when nothing was written. The update is conditional on the
// anchor we read, so two requests racing each other cannot both refill (and neither can clobber
// usage recorded by the other afterwards).
export async function renewProQuota(db, userId, profile, now = Date.now()) {
  if (!isProActive(profile, now)) return null;
  const { data, error } = await db
    .from('profiles')
    .update({
      summary_credits_remaining: PRO_SUMMARY_CREDITS,
      neural_chars_remaining: PRO_NEURAL_CHARS,
      pro_quota_resets_at: nextQuotaReset(profile.pro_quota_resets_at, now).toISOString()
    })
    .eq('id', userId)
    .eq('pro_quota_resets_at', profile.pro_quota_resets_at)
    .select('summary_credits_remaining, neural_chars_remaining, pro_quota_resets_at');
  if (error) return null;
  return data && data.length ? data[0] : null;
}

// What every quota-checking endpoint needs in one call: the profile, with any due refill already
// applied. Returns { profile, error } so callers keep their own "no row yet" handling (the first
// visit still creates a free row).
export async function refreshProQuota(db, userId, now = Date.now()) {
  const { data: profile, error } = await db
    .from('profiles')
    .select('id, tier, pro_tier, pro_expires_at, pro_quota_resets_at, summary_credits_remaining, neural_chars_remaining')
    .eq('id', userId)
    .maybeSingle();
  if (error || !profile) return { profile: profile || null, error };

  if (isQuotaResetDue(profile, now)) {
    const renewed = await renewProQuota(db, userId, profile, now);
    if (renewed) {
      profile.summary_credits_remaining = renewed.summary_credits_remaining;
      profile.neural_chars_remaining = renewed.neural_chars_remaining;
      profile.pro_quota_resets_at = renewed.pro_quota_resets_at;
    }
  }
  return { profile, error: null };
}

// Guard against rate drift: ensure every active plan and the legacy quarterly alias still match
// the shared pricing config and the Pro allowance.
export function guardAgainstRateDrift() {
  const issues = [];
  const expectedFor = (months) => {
    if (months === 12) return PRO_YEARLY;
    if (months === 3) return { NGN: PRO_MONTHLY.NGN * 3, USD: PRO_MONTHLY.USD * 3 };
    return PRO_MONTHLY;
  };
  for (const plan of [...PRO_PLANS, LEGACY_QUARTERLY_PLAN]) {
    const expected = expectedFor(plan.months);
    for (const currency of SUPPORTED_CURRENCIES) {
      if (planAmount(plan, currency) !== expected[currency]) {
        issues.push(`${plan.id} ${currency} amount mismatch (${planAmount(plan, currency)} != ${expected[currency]})`);
      }
    }
    if (plan.summaryCredits !== PRO_SUMMARY_CREDITS) issues.push(`${plan.id} summary allowance mismatch`);
    if (plan.neuralChars !== PRO_NEURAL_CHARS) issues.push(`${plan.id} neural allowance mismatch`);
  }
  if (issues.length > 0) {
    const msg = `Rate drift detected: ${issues.join(', ')}`;
    if (typeof console !== 'undefined' && console.warn) console.warn(msg);
    return false;
  }
  return true;
}

try {
  guardAgainstRateDrift();
} catch (e) {
  if (typeof console !== 'undefined' && console.warn) console.warn('Rate drift guard failed:', e);
}

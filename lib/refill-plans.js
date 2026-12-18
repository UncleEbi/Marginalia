// lib/refill-plans.js
//
// Refill pack catalog and currency-aware pack selection.
//
// Refill packs are non-subscription one-time top-ups. Each pack adds a fixed number of neural TTS
// characters and AI summary/OCR operations that are stored as a non-expiring rollover balance on the
// user's profile. A bought pack lets reading continue after the monthly allowance is exhausted, and it
// is never reset by the monthly refill.
//
// Every pack here owns its own currency. The paywall lists the packs for the currency selected in
// the modal, and checkout sends that same currency; the server rejects a pack that is not sold in
// the requested currency. The webhook checks the charged currency against the pack's own currency.
//
// A REFILL MUST NEVER BE BETTER VALUE THAN A SUBSCRIPTION.
// A top-up buys convenience (no commitment, no expiry), so it has to cost more per unit than
// subscribing, or nobody ever subscribes again — and a pack, unlike a subscription, carries no
// recurring revenue. The test applied to every pack, per currency:
//
//   chars per unit of currency   <  the cheapest chars/unit of any subscription
//   AI ops per unit of currency  <  the cheapest ops/unit of any subscription
//
// Both unit rates must clear both bars, since a pack that wins on characters while losing on ops is
// still a better deal for the reader who mostly listens.
//
// Current Pro is ₦2,400 for 300,000 chars and 150 ops, and $6.99 for the same allowance. The
// refill packs stay far below that subscription value on both units, while the bigger pack still
// beats the smaller one (a ladder, not a cliff).
//
// The naira packs keep enough ops to finish a book after the monthly allowance runs out: one op
// per chapter summary and one per OCR page. The dollar packs carry fewer ops because their price
// is lower, but both currencies still cost more per op and per character than subscribing.

export const REFILL_PACKS = {
  // Nigeria — paid in kobo.
  pack_ng_1000: {
    id: 'pack_ng_1000',
    currency: 'NGN',
    amount_kobo: 100000,
    neural_chars: 6500,
    ai_ops: 9
  },
  pack_ng_2000: {
    id: 'pack_ng_2000',
    currency: 'NGN',
    amount_kobo: 200000,
    neural_chars: 14000,
    ai_ops: 19
  },

  // International — paid in cents.
  pack_usd_299: {
    id: 'pack_usd_299',
    currency: 'USD',
    amount_cents: 299,
    neural_chars: 5500,
    ai_ops: 7
  },
  pack_usd_499: {
    id: 'pack_usd_499',
    currency: 'USD',
    amount_cents: 499,
    neural_chars: 9300,
    ai_ops: 12
  }
};

const NGINumberFormat = new Intl.NumberFormat('en', {
  style: 'currency',
  currency: 'NGN',
  currencyDisplay: 'narrowSymbol',
  maximumFractionDigits: 0
});

const USDNumberFormat = new Intl.NumberFormat('en', {
  style: 'currency',
  currency: 'USD',
  currencyDisplay: 'narrowSymbol',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

export function refillAmountDisplay(pack) {
  if (!pack) return '';
  if (pack.currency === 'USD' && Number.isFinite(pack.amount_cents)) {
    return USDNumberFormat.format(pack.amount_cents / 100);
  }
  if (pack.currency === 'NGN' && Number.isFinite(pack.amount_kobo)) {
    return NGINumberFormat.format(pack.amount_kobo / 100);
  }
  return '';
}

/**
 * Returns the packs for a currency. Unknown currencies yield an empty list.
 */
export function refillPacksFor(currency = 'NGN') {
  const key = String(currency || '').trim().toUpperCase();
  return Object.values(REFILL_PACKS).filter((p) => p.currency.toUpperCase() === key);
}

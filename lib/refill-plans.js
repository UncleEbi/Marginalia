// lib/refill-plans.js
//
// Refill pack catalog and currency-aware pack selection.
//
// Refill packs are non-subscription one-time top-ups. Each pack adds a fixed number of neural TTS
// characters and AI summary/OCR operations that are stored as a non-expiring rollover balance on the
// user's profile. A bought pack lets reading continue after the monthly allowance is exhausted, and it
// is never reset by the monthly refill.
//
// Every pack here owns its own currency. The refill checkout and webhook both resolve the currency
// from the active market, so a Nigerian sees the NGN packs and everyone else sees the USD packs.
// The app only ever lists the packs for the currency the server decided for that request.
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
// Nigeria, per ₦1:  Student Pass 7.50 chars / 0.0250 ops   Pro Studio 20.00 chars / 0.0100 ops
//                   pack ₦1,000  6.50 chars / 0.0090 ops   pack ₦2,000 7.00 chars / 0.0095 ops
// The bar is the best unit price any subscription sells on that unit — 7.50 chars per ₦1 and 0.0100
// ops per ₦1 (Pro Studio is the tighter of the two on operations, Student Pass on characters). Every
// pack sits under both, while the bigger pack still beats the smaller one (a ladder, not a cliff).
// The old ₦1,000 pack gave 15,000 characters — twice the Student Pass rate — and the ₦2,000 pack
// 35,000, which made subscribing the worse deal.
//
// WHY THE OPS ARE NOT CUT HARDER. One AI op costs about ₦2 to serve, so the 6 ops on the ₦1,000 pack
// were ₦12: under 1% of the pack price, and a tenth of what its characters cost. That cut bought no
// margin and stranded the reader a refill exists for — someone whose 50 monthly ops are gone
// mid-book, with chapters still to summarise (one op per chapter, one per OCR page). 9 and 19 ops
// finish the book and remain dearer per op than any subscription: ₦111 and ₦105 an op, against Pro
// Studio's ₦100 and Student Pass's ₦40. That is also the ceiling at these prices — ₦1,000 cannot
// carry 10 ops and ₦2,000 cannot carry 20 without matching a subscription's ops price.
//
// The dollar market, per $1:  Reader 1,877 chars / 6.26 ops   Pro Studio 5,003 chars / 2.50 ops
//                    pack $2.99  1,840 chars / 2.34 ops   pack $4.99 1,864 chars / 2.40 ops
// The same rule holds, and the bars are set by the cheapest per-unit price in that market: the
// Reader on characters ($7.99 for 15,000), Pro Studio on operations ($19.99 for 50). A dollar pack
// can therefore carry far fewer characters than a naira one — the dollar Reader buys the same 15,000
// for $7.99 that the Student Pass buys for ₦2,000 (≈$1.50). The old packs (35,000 and 75,000
// characters, 15 and 30 ops) beat the Reader 6.2× on characters: a reader who wanted narration bought
// two packs for $5.98 and got 110,000 characters instead of subscribing for $7.99 and 15,000.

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

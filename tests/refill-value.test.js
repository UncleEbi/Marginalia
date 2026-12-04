// tests/refill-value.test.js
//
// The rule from lib/refill-plans.js: a one-time refill must never be better value than a
// subscription, on either of the two units it sells, in its own currency — or the subscription stops
// making sense, and a pack carries no recurring revenue. Ops are the axis this test exists for: they
// cost about ₦2 each to serve, so it is tempting to cut them to nothing to protect the price, which
// strands the reader a refill is for.
import test from 'node:test';
import assert from 'node:assert/strict';
import { refillPacksFor } from '../lib/refill-plans.js';
import { TIERS } from '../lib/pro-plan.js';

const CURRENCIES = ['NGN', 'USD'];

const packPrice = (pack) => (pack.currency === 'NGN' ? pack.amount_kobo / 100 : pack.amount_cents / 100);
const monthlyPrice = (tier, currency) => tier.monthly[currency] / 100;

for (const currency of CURRENCIES) {
  test(`every ${currency} pack costs more per character and per op than every subscription`, () => {
    const packs = refillPacksFor(currency);
    assert.ok(packs.length >= 2, `the ${currency} ladder is still there`);

    for (const pack of packs) {
      const price = packPrice(pack);
      for (const tierId of Object.keys(TIERS)) {
        const tier = TIERS[tierId];
        const subPrice = monthlyPrice(tier, currency);

        const packPerChar = price / pack.neural_chars;
        const subPerChar = subPrice / tier.neuralChars;
        assert.ok(
          packPerChar > subPerChar,
          `${pack.id} is ${(packPerChar / subPerChar).toFixed(2)}× ${tierId} on characters`
        );

        const packPerOp = price / pack.ai_ops;
        const subPerOp = subPrice / tier.summaryCredits;
        assert.ok(
          packPerOp > subPerOp,
          `${pack.id} is ${(packPerOp / subPerOp).toFixed(2)}× ${tierId} on AI ops`
        );
      }
    }
  });

  test(`the bigger ${currency} pack is the better pack`, () => {
    const packs = [...refillPacksFor(currency)].sort((a, b) => packPrice(a) - packPrice(b));
    for (let i = 1; i < packs.length; i += 1) {
      const small = packs[i - 1];
      const big = packs[i];
      assert.ok(
        big.neural_chars / packPrice(big) > small.neural_chars / packPrice(small),
        'characters per unit of currency rise with the pack'
      );
      assert.ok(
        big.ai_ops / packPrice(big) > small.ai_ops / packPrice(small),
        'ops per unit of currency rise with the pack'
      );
    }
  });
}

test('a naira pack covers a whole book, not half of one', () => {
  // A refill is bought when the monthly 50 ops are spent and chapters remain: one op per chapter
  // summary, one per OCR page. Anything under nine leaves a reader stranded mid-book, which is the
  // one moment the pack has to work.
  //
  // The dollar packs cannot reach nine: Pro Studio's $19.99 for 50 ops caps a $2.99 pack at seven
  // ops before it sells operations more cheaply than a subscription does.
  for (const pack of refillPacksFor('NGN')) {
    assert.ok(pack.ai_ops >= 9, `${pack.id} offers only ${pack.ai_ops} ops`);
  }
});

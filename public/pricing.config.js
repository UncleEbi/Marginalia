// public/pricing.config.js
//
// Single source of truth for Marginalia's two-tier pricing and usage limits.
// Loaded as a plain <script> before app.js in the browser and imported for its side effect by
// lib/pricing.js on the server, so the Upgrade UI and every quota-checking endpoint read the exact
// same numbers.
//
// Free Reader: Forever Free
// Marginalia Pro: Founding Rate — NGN 2,400/mo or NGN 19,900/yr (save 31%);
//                 USD 6.99/mo or USD 49/yr (save 42%).
(function (root) {
  'use strict';

  var PRICING = {
    currencies: ['NGN', 'USD'],

    free: {
      id: 'free',
      name: 'Free Reader',
      price: { NGN: 0, USD: 0 },
      neuralCharsTrial: 15000,
      summaryTotal: 3,
      features: {
        parsing: 'Unlimited (offline IndexedDB)',
        karaokeThemes: 'Unlimited',
        standardVoices: 'Unlimited',
        studioCloudVoices: '15,000 chars trial (~15 mins)',
        aiSummaries: '3 free summaries total',
        byok: 'Supported (free)'
      }
    },

    pro: {
      id: 'pro',
      name: 'Marginalia Pro',
      foundingRate: true,
      prices: {
        NGN: { monthly: 2400, yearly: 19900, yearlySavingsPct: 31 },
        USD: { monthly: 6.99, yearly: 49, yearlySavingsPct: 42 }
      },
      neuralCharsPerMonth: 300000,
      summariesPerMonth: 150,
      features: {
        parsing: 'Unlimited (offline IndexedDB)',
        karaokeThemes: 'Unlimited',
        standardVoices: 'Unlimited',
        studioCloudVoices: '300,000 chars/month (~5 hours audio)',
        aiSummaries: 'Unlimited (fair-use cap: 150/mo)',
        byok: 'Supported (free)'
      }
    },

    // Checkout links are placeholders driven by environment variables on the server.
    // api/paystack-init.js returns their resolved values to the browser.
    checkoutEnvKeys: {
      NGN: { monthly: 'PAYSTACK_MONTHLY_NGN_URL', yearly: 'PAYSTACK_YEARLY_NGN_URL' },
      USD: { monthly: 'GLOBAL_MONTHLY_USD_URL', yearly: 'GLOBAL_YEARLY_USD_URL' }
    }
  };

  root.MARGINALIA_PRICING = PRICING;
  if (typeof globalThis !== 'undefined' && globalThis !== root) {
    globalThis.MARGINALIA_PRICING = PRICING;
  }
})(typeof window !== 'undefined' ? window : globalThis);

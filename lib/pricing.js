// lib/pricing.js
//
// Server-side view of public/pricing.config.js. Importing the browser config for its side effect
// keeps one data definition for both the UI and the quota checks.
import '../public/pricing.config.js';

export const PRICING = globalThis.MARGINALIA_PRICING;

export const FREE_NEURAL_CHARS = PRICING.free.neuralCharsTrial;
export const FREE_SUMMARY_CREDITS = PRICING.free.summaryTotal;
export const PRO_NEURAL_CHARS = PRICING.pro.neuralCharsPerMonth;
export const PRO_SUMMARY_CREDITS = PRICING.pro.summariesPerMonth;

export const CHECKOUT_URL_ENV = PRICING.checkoutEnvKeys;

// Resolve the four placeholder checkout links from environment variables. Missing values stay
// empty strings so callers can fall back to the existing Paystack initiate flow.
export function checkoutUrls(env = process.env) {
  return {
    NGN: {
      monthly: String(env[CHECKOUT_URL_ENV.NGN.monthly] || '').trim(),
      yearly: String(env[CHECKOUT_URL_ENV.NGN.yearly] || '').trim()
    },
    USD: {
      monthly: String(env[CHECKOUT_URL_ENV.USD.monthly] || '').trim(),
      yearly: String(env[CHECKOUT_URL_ENV.USD.yearly] || '').trim()
    }
  };
}

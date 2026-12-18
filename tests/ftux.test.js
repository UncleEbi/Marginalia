// tests/ftux.test.js
//
// Contract checks for the first-run improvements: sample document on My Shelf, neural voice as
// the default engine, one guest AI summary before sign-in, and the dual-currency Upgrade UI.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const html = readFileSync(fileURLToPath(new URL('../public/index.html', import.meta.url)), 'utf8');
const app = readFileSync(fileURLToPath(new URL('../public/app.js', import.meta.url)), 'utf8');
const summarizeApi = readFileSync(fileURLToPath(new URL('../api/summarize.js', import.meta.url)), 'utf8');
const pricingConfig = readFileSync(fileURLToPath(new URL('../public/pricing.config.js', import.meta.url)), 'utf8');

test('My Shelf offers a one-tap sample read-along and seeds one sample document', () => {
  const { window } = new JSDOM(html);
  const btn = window.document.getElementById('listenSampleNowBtn');
  assert.ok(btn, 'the shelf has a Listen to Sample Now button');
  assert.match(btn.textContent, /Listen to Sample Now/);
  assert.match(app, /const SAMPLE_DOC_TITLE = 'The Lantern on the Night Train'/);
  assert.match(app, /SAMPLE_DOC_PAGES/);
  assert.match(app, /SAMPLE_REMOVED_KEY/);
  assert.match(app, /seedSampleDocumentIfNeeded/);
  assert.match(app, /async function openSampleNow\(/);
  assert.match(app, /playCurrentSentence\(\);/);
  assert.match(app, /metaWrite\(SAMPLE_REMOVED_KEY, true\)/, 'deleting the sample remembers that choice');
});

test('Studio neural voice is the default and Basic Offline stays as fallback', () => {
  const { window } = new JSDOM(html);
  const tabs = [...window.document.querySelectorAll('.engine-tab')].map((el) => el.dataset.engine);
  assert.equal(tabs[0], 'wasm', 'the neural on-device engine is first');
  assert.ok(tabs.includes('browser'), 'the browser voice remains available');
  const wasmTab = window.document.querySelector('.engine-tab[data-engine="wasm"]');
  const browserTab = window.document.querySelector('.engine-tab[data-engine="browser"]');
  assert.match(wasmTab.textContent, /Studio \(On-Device\)/);
  assert.match(wasmTab.textContent, /Best clarity/);
  assert.match(browserTab.textContent, /Basic Offline/);
  assert.match(app, /let activeEngine = 'wasm';/);
  assert.match(app, /function fallbackStudioToBrowser\(/, 'WASM failure falls back to the browser voice');
  assert.match(app, /typeof WebAssembly === 'undefined'/, 'devices without WebAssembly start on Basic Offline');
});

test('guests get a free AI summary allowance tracked in IndexedDB before the sign-in wall', () => {
  assert.match(app, /GUEST_SUMMARY_LIMIT = 1/);
  assert.match(app, /GUEST_SUMMARY_USED_KEY/);
  assert.match(app, /getGuestSummaryState/);
  assert.match(app, /markGuestSummaryUsed/);
  assert.match(app, /1 free AI summary left/);
  assert.match(html, /Sign in to save your reading progress across devices and unlock your remaining free trial summaries/);
  assert.match(app, /guest: true/, 'the guest summary request opts into the guest server path');
  assert.match(summarizeApi, /body\.guest === true/);
});

test('upgrade UI has an NGN/USD toggle with the requested prices and exact quotas', () => {
  const { window } = new JSDOM(html);
  const currencies = [...window.document.querySelectorAll('.currency-toggle-btn')].map((el) => el.dataset.currency);
  assert.ok(currencies.includes('NGN') && currencies.includes('USD'), 'both currencies are selectable');
  assert.match(app, /monthly: 2400, yearly: 19900/);
  assert.match(app, /monthly: 6\.99, yearly: 49/);
  assert.match(pricingConfig, /300,000 chars\/month \(~5 hours audio\)/);
  assert.match(pricingConfig, /15,000 chars trial \(~15 mins\)/);
  assert.match(app, /chars\/month \(~5 hours audio\)/);
  assert.match(html, /BYOK \(Bring Your Own Key\) is supported and free/);
  assert.doesNotMatch(html, /Checking\.\.\./);
  assert.doesNotMatch(html, /Your free trial credits have ended/);
});

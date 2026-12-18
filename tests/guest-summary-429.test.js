// tests/guest-summary-429.test.js
//
// A guest who clears local storage can reach the server's one-summary guest allowance again.
// The server answers 429; the guest flow must open the sign-in wall, not a generic rate-limit
// countdown. This drives the real triggerSummarize() path in jsdom.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const html = readFileSync(fileURLToPath(new URL('../public/index.html', import.meta.url)), 'utf8');
const appJs = readFileSync(fileURLToPath(new URL('../public/app.js', import.meta.url)), 'utf8');

const openDoms = [];
after(() => {
  for (const dom of openDoms) dom.window.close();
});

function setupDom() {
  const dom = new JSDOM(html, {
    runScripts: 'outside-only',
    url: 'https://marginalia-rme.vercel.app/'
  });
  openDoms.push(dom);
  const w = dom.window;
  w.matchMedia = () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} });
  w.speechSynthesis = { getVoices: () => [], speak: () => {}, cancel: () => {}, pause: () => {}, resume: () => {}, addEventListener: () => {} };
  w.SpeechSynthesisUtterance = function (text) { this.text = text; };
  w.Audio = function () { return { play: async () => {}, pause: () => {}, addEventListener: () => {} }; };
  w.indexedDB = { open: () => ({ onupgradeneeded: null, onsuccess: null, onerror: null }) };
  w.navigator.serviceWorker = { register: async () => ({ update: async () => {} }), addEventListener: () => {} };
  w.supabase = {
    createClient: () => ({
      auth: {
        getSession: async () => ({ data: { session: null } }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } })
      },
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) })
    })
  };
  w.JSZip = { loadAsync: async () => ({ files: {} }) };
  w.mammoth = { convertToHtml: async () => ({ value: '' }), images: { imgElement: () => {} } };
  w.eval(appJs);
  return dom;
}

test('a reused guest summary rejected with 429 opens the sign-in wall, not a rate-limit countdown', async () => {
  const dom = setupDom();
  const w = dom.window;
  const calls = { fetch: [], mark: 0, countdown: 0, render: 0, alerts: [] };

  w.fetch = async (url, options) => {
    calls.fetch.push({ url, body: JSON.parse(options.body) });
    return {
      status: 429,
      ok: false,
      json: async () => ({ error: 'RATE_LIMITED', retryAfter: 5 })
    };
  };
  w.getFreshAuthToken = async () => null;
  w.getGuestSummaryState = async () => ({ used: 0, remaining: 1 });
  w.markGuestSummaryUsed = async () => { calls.mark += 1; };
  w.summarySourceText = () => 'The lantern swings above the night train.';
  w.actionBudgetGate = () => ({ ok: true });
  w.stopAudio = () => {};
  w.showReaderCountdown = () => { calls.countdown += 1; };
  w.showToast = () => {};
  w.renderPage = () => { calls.render += 1; };
  w.alert = (message) => { calls.alerts.push(message); };

  await w.triggerSummarize('chapter');

  assert.equal(calls.fetch.length, 1, 'the guest summary request was sent once');
  assert.equal(calls.fetch[0].url, '/api/summarize');
  assert.equal(calls.fetch[0].body.guest, true);
  assert.equal(calls.mark, 1, 'the local guest counter is marked used');
  assert.equal(w.document.getElementById('authModal').style.display, 'flex', 'the sign-in wall opens');
  assert.equal(calls.countdown, 0, 'the generic rate-limit countdown is not shown');
  assert.equal(calls.render, 1, 'the reader page is restored');
  assert.deepEqual(calls.alerts, [], 'no alert is shown');
});

import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import * as textUtils from '../public/lib/text-utils.js';
import * as syncPlan from '../public/lib/sync-plan.js';

const htmlPath = fileURLToPath(new URL('../public/index.html', import.meta.url));
const appPath = fileURLToPath(new URL('../public/app.js', import.meta.url));
const html = readFileSync(htmlPath, 'utf8');
const appJs = readFileSync(appPath, 'utf8');

const openDoms = [];
after(() => { for (const dom of openDoms) dom.window.close(); });

function setupTestDom() {
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://marginalia-rme.vercel.app/' });
  openDoms.push(dom);
  dom.window.MarginaliaText = textUtils;
  dom.window.SyncPlan = syncPlan;
  dom.window.matchMedia = () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} });
  dom.window.speechSynthesis = { getVoices: () => [], speak: () => {}, cancel: () => {}, pause: () => {}, resume: () => {}, addEventListener: () => {} };
  dom.window.SpeechSynthesisUtterance = function (text) { this.text = text; };
  dom.window.Audio = function () { return { play: async () => {}, pause: () => {}, addEventListener: () => {} }; };
  dom.window.indexedDB = { open: () => ({ onupgradeneeded: null, onsuccess: null, onerror: null }) };
  dom.window.navigator.serviceWorker = { register: async () => ({ update: async () => {} }), addEventListener: () => {} };
  dom.window.supabase = { createClient: () => ({ auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }) }, from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }) }) };
  dom.window.JSZip = { loadAsync: async () => ({ files: {} }) };
  dom.window.mammoth = { convertToHtml: async () => ({ value: '' }), images: { imgElement: () => {} } };
  return dom;
}

test('sign-in entry point opens without throwing', () => {
  const dom = setupTestDom();
  dom.window.eval(appJs);
  assert.doesNotThrow(() => {
    if (typeof dom.window.openSignInDialog === 'function') dom.window.openSignInDialog();
  });
  assert.ok(dom.window.document.getElementById('authModal'), 'auth modal exists');
});

test('upload entry point processes a text file without throwing', async () => {
  const dom = setupTestDom();
  dom.window.alert = () => {};
  dom.window.eval(appJs);
  const fileInput = dom.window.document.getElementById('fileInput');
  assert.ok(fileInput, 'fileInput exists');
  const fakeFile = { name: 'chapter1.txt', arrayBuffer: async () => new TextEncoder().encode('Hello world.').buffer };
  Object.defineProperty(fileInput, 'files', { value: [fakeFile], configurable: true });
  assert.doesNotThrow(() => { fileInput.dispatchEvent(new dom.window.Event('change')); });
  await new Promise((r) => setTimeout(r, 200));
});

test('reading entry point exposes renderPage and contentPane', () => {
  const dom = setupTestDom();
  dom.window.eval(appJs);
  assert.ok(dom.window.document.getElementById('contentPane'), 'contentPane exists');
  assert.equal(typeof dom.window.renderPage, 'function', 'renderPage is a function');
});

test('sync entry point triggers without throwing', async () => {
  const dom = setupTestDom();
  dom.window.eval(appJs);
  assert.equal(typeof dom.window.syncAllCloudData, 'function', 'syncAllCloudData is a function');
  await assert.doesNotReject(async () => { await dom.window.syncAllCloudData(); });
});

test('checkout entry point exists', () => {
  const dom = setupTestDom();
  dom.window.eval(appJs);
  assert.equal(typeof dom.window.startPaystackCheckout, 'function', 'startPaystackCheckout is a function');
});
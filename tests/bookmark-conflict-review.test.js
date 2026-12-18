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

test('bookmark conflict copy appears in the review modal', async () => {
  const dom = setupTestDom();
  dom.window.eval(appJs);
  dom.window.getBookmarksFromDB = async () => ([
    { id: 1, bookTitle: 'Dune', page: 2, sentenceIdx: 1, snippet: 'local snippet', conflictOf: null },
    { id: 2, bookTitle: 'Dune', page: 2, sentenceIdx: 1, snippet: 'account snippet', conflictOf: 'Dune\u00002\u00001', conflictFrom: 'account' }
  ]);
  dom.window.getAnnotationsFromDB = async () => [];
  dom.window.getVocabFromDB = async () => [];
  await dom.window.openConflictReviewModal();
  const list = dom.window.document.getElementById('conflictReviewList');
  assert.ok(list, 'conflict review list exists');
  assert.match(list.textContent, /account snippet/, 'conflict copy snippet is shown');
});
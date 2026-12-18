// tests/storage-hardening.test.js
//
// The bookshelf is the only copy of a reader's library, so the storage layer has three jobs the
// tests below pin, pulled straight out of public/app.js:
//   - upgradeBookshelfSchema can run on a fresh shelf, a current shelf and an old one without
//     creating a store twice or losing records,
//   - a full disk is recognised as a quota failure (and only then) so the reader gets told,
//   - the shelf/bookmark labels describe the local-vs-account boundary they actually have.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { JSDOM } from 'jsdom';

import { extractFunction } from './helpers/extract-function.mjs';

const upgradeBookshelfSchema = extractFunction('upgradeBookshelfSchema');
const isQuotaExceededError = extractFunction('isQuotaExceededError');
const describeStorageUsage = extractFunction('describeStorageUsage');
const storageScopeLabels = extractFunction('storageScopeLabels');
const applyStorageScopeLabels = extractFunction('applyStorageScopeLabels');

// formatBytes is a separate top-level helper in app.js; the extracted function reads it as a global.
globalThis.formatBytes = extractFunction('formatBytes');
globalThis.storageScopeLabels = storageScopeLabels;

// A database/tx pair that records every schema change, so a repeated step is visible.
function makeDb({ stores = [], indexes = {} } = {}) {
  const created = [];
  const createdIndexes = [];
  const cursorRequests = [];
  const names = new Set(stores);

  const db = {
    objectStoreNames: { contains: (name) => names.has(name) },
    createObjectStore(name, options) {
      created.push(name);
      names.add(name);
      return {
        indexNames: { contains: (indexName) => (indexes[name] || []).includes(indexName) },
        createIndex(indexName) { createdIndexes.push(name + '.' + indexName); }
      };
    }
  };

  const tx = {
    objectStore(name) {
      const indexNames = indexes[name] || [];
      return {
        indexNames: { contains: (indexName) => indexNames.includes(indexName) },
        createIndex(indexName) { createdIndexes.push(name + '.' + indexName); },
        openCursor() {
          cursorRequests.push(name);
          return {};
        }
      };
    }
  };

  return { db, tx, created, createdIndexes, cursorRequests };
}

// --- schema migrations ---------------------------------------------------------------------

test('a fresh database gets every store exactly once', () => {
  const { db, tx, created, createdIndexes } = makeDb();
  upgradeBookshelfSchema(db, tx, 0);

  assert.deepEqual(created, [
    'books', 'bookmarks', 'annotations', 'vocabulary', 'audio_cache', 'pdf_binaries',
    'search_index', 'summaries'
  ]);
  assert.deepEqual(createdIndexes, ['audio_cache.lastAccessedAt']);
});

test('an up-to-date shelf is left completely alone', () => {
  const { db, tx, created, createdIndexes, cursorRequests } = makeDb({
    stores: ['books', 'bookmarks', 'annotations', 'vocabulary', 'audio_cache', 'pdf_binaries', 'search_index', 'summaries'],
    indexes: { audio_cache: ['lastAccessedAt'] }
  });
  upgradeBookshelfSchema(db, tx, 6);

  assert.deepEqual(created, [], 'no store is created twice');
  assert.deepEqual(createdIndexes, [], 'no index is created twice');
  assert.deepEqual(cursorRequests, [], 'no book sweep on a current shelf');
});

test('a cache store that predates the LRU index has the index repaired', () => {
  const { db, tx, createdIndexes } = makeDb({
    stores: ['books', 'bookmarks', 'annotations', 'vocabulary', 'audio_cache', 'pdf_binaries'],
    indexes: {}
  });
  upgradeBookshelfSchema(db, tx, 5);

  assert.deepEqual(createdIndexes, ['audio_cache.lastAccessedAt']);
});

test('the embedded-PDF sweep runs only for a v3-or-older shelf', () => {
  const stores = ['books', 'bookmarks', 'annotations', 'vocabulary', 'audio_cache', 'pdf_binaries'];
  const indexes = { audio_cache: ['lastAccessedAt'] };

  const oldShelf = makeDb({ stores, indexes });
  upgradeBookshelfSchema(oldShelf.db, oldShelf.tx, 3);
  assert.deepEqual(oldShelf.cursorRequests, ['books'], 'v3 books are swept once');

  const freshShelf = makeDb({ stores, indexes });
  upgradeBookshelfSchema(freshShelf.db, freshShelf.tx, 0);
  assert.deepEqual(freshShelf.cursorRequests, [], 'a fresh install has nothing to sweep');
});

test('a failing index creation does not abort the upgrade', () => {
  const { db, tx } = makeDb({ stores: ['books', 'audio_cache'], indexes: {} });
  const throwingTx = {
    objectStore() {
      return {
        indexNames: { contains: () => false },
        createIndex() { throw new Error('InvalidStateError'); }
      };
    }
  };
  const warn = console.warn;
  console.warn = () => { };
  try {
    assert.doesNotThrow(() => upgradeBookshelfSchema(db, throwingTx, 5));
    assert.doesNotThrow(() => upgradeBookshelfSchema(db, tx, 5));
  } finally {
    console.warn = warn;
  }
});

// --- quota ---------------------------------------------------------------------------------

test('only real quota failures are treated as a full disk', () => {
  assert.equal(isQuotaExceededError({ name: 'QuotaExceededError' }), true);
  assert.equal(isQuotaExceededError({ name: 'NS_ERROR_DOM_QUOTA_REACHED' }), true);
  assert.equal(isQuotaExceededError({ code: 22 }), true);
  assert.equal(isQuotaExceededError({ code: 1014 }), true);

  assert.equal(isQuotaExceededError(null), false);
  assert.equal(isQuotaExceededError(undefined), false);
  assert.equal(isQuotaExceededError({ name: 'AbortError' }), false);
  assert.equal(isQuotaExceededError({ name: 'ConstraintError', code: 0 }), false);
  assert.equal(isQuotaExceededError(new Error('boom')), false);
});

// --- usage line ----------------------------------------------------------------------------

test('the shelf note reports usage, the quota and whether the shelf is protected', () => {
  assert.equal(describeStorageUsage(), '', 'no numbers, no noise');

  const used = describeStorageUsage({ usage: 12 * 1024 * 1024, quota: 2 * 1024 * 1024 * 1024, persisted: true });
  assert.match(used, /12 MB/);
  assert.match(used, /2\.0 GB/);
  assert.match(used, /will not clear the shelf/);
  assert.doesNotMatch(used, /Almost full/);

  const almostFull = describeStorageUsage({ usage: 900 * 1024 * 1024, quota: 1000 * 1024 * 1024, persisted: false });
  assert.match(almostFull, /Almost full/);
  assert.match(almostFull, /may clear this data/);

  const unknownQuota = describeStorageUsage({ usage: 3 * 1024 * 1024, persisted: null });
  assert.match(unknownQuota, /Using 3\.0 MB of device storage\./);
  assert.doesNotMatch(unknownQuota, /clear/);
});

// --- local vs cloud labels -----------------------------------------------------------------

test('signed-in and signed-out labels say different things about the same data', () => {
  const signedOut = storageScopeLabels(false);
  const signedIn = storageScopeLabels(true);

  assert.match(signedOut.shelf, /stays on this device/);
  assert.match(signedOut.shelf, /Sign in/);
  assert.match(signedOut.bookmarks, /device only/i);
  assert.equal(signedOut.bookmarkBadge, 'Device only');

  assert.match(signedIn.shelf, /sync with your account/);
  assert.match(signedIn.bookmarks, /sync with your account/);
  assert.equal(signedIn.bookmarkBadge, 'Synced');

  assert.notEqual(signedOut.shelf, signedIn.shelf);
  assert.notEqual(signedOut.bookmarks, signedIn.bookmarks);
});

test('the shipping markup carries the local-vs-cloud labels on both screens', () => {
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const { window } = new JSDOM(html);
  const previousDocument = globalThis.document;
  globalThis.document = window.document;

  try {
    assert.ok(window.document.getElementById('shelfSyncNote'), 'My Shelf has a scope line');
    assert.ok(window.document.getElementById('bookmarksScopeNote'), 'Bookmarks has a scope line');
    assert.ok(window.document.getElementById('bookmarksScopeBadge'), 'Bookmarks has a scope badge');

    globalThis.activeSyncOwnerId = '';
    applyStorageScopeLabels();
    assert.equal(window.document.getElementById('bookmarksScopeBadge').textContent, 'Device only');
    assert.match(window.document.getElementById('shelfSyncNote').textContent, /stays on this device/);

    globalThis.activeSyncOwnerId = 'user-1';
    applyStorageScopeLabels();
    assert.equal(window.document.getElementById('bookmarksScopeBadge').textContent, 'Synced');
    assert.match(window.document.getElementById('bookmarksScopeNote').textContent, /sync with your account/);
  } finally {
    globalThis.document = previousDocument;
    delete globalThis.activeSyncOwnerId;
  }
});

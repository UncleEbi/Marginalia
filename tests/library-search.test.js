// tests/library-search.test.js
//
// Library search is offline, so the index is the source of truth between imports. These tests pin
// the three properties that keep it honest: every source becomes a searchable entry, results rank
// notes and saved summaries above a matching page of prose, and a changed source invalidates the
// index instead of serving an old book or note.
import test from 'node:test';
import assert from 'node:assert/strict';

import { extractFunction } from './helpers/extract-function.mjs';

const librarySearchTextForItem = extractFunction('librarySearchTextForItem');
const libraryPageText = extractFunction('libraryPageText');
const buildLibrarySearchEntries = extractFunction('buildLibrarySearchEntries');
const librarySearchSignature = extractFunction('librarySearchSignature');
const libraryIndexIsStale = extractFunction('libraryIndexIsStale');
const searchSnippetFor = extractFunction('searchSnippetFor');
const scoreLibrarySearchEntry = extractFunction('scoreLibrarySearchEntry');
const searchLibraryEntries = extractFunction('searchLibraryEntries');
const savedSummaryKey = extractFunction('savedSummaryKey');
const libraryCommandMatches = extractFunction('libraryCommandMatches');

globalThis.librarySearchTextForItem = librarySearchTextForItem;
globalThis.libraryPageText = libraryPageText;
globalThis.searchSnippetFor = searchSnippetFor;
globalThis.scoreLibrarySearchEntry = scoreLibrarySearchEntry;
globalThis.SEARCH_INDEX_META_KEY = '__library_meta__';
globalThis.SEARCH_INDEX_SCHEMA = 1;
globalThis.LIBRARY_SEARCH_MAX_RESULTS = 60;
globalThis.LIBRARY_COMMANDS = [
  { id: 'options', label: 'Open Reading Options', hint: 'Voice, typography, caps and custom keys' },
  { id: 'summary', label: 'Generate a summary', hint: 'Summarize the current section or document' }
];

const books = [
  {
    id: 1,
    title: 'The River',
    updatedAt: 1_000,
    pages: [
      ['A river stone is smooth.', { type: 'image', caption: 'A river delta map' }],
      ['The delta feeds the sea.']
    ]
  },
  {
    id: 2,
    title: 'Mountain Notes',
    updatedAt: 2_000,
    pages: [['Snow holds the ridge.']]
  }
];

const annotations = [
  {
    id: 10,
    bookTitle: 'The River',
    page: 0,
    sentenceIdx: 0,
    quoteText: 'river stone',
    noteText: 'Compare with glacial till',
    updatedAt: 3_000
  }
];

const bookmarks = [
  {
    id: 20,
    bookTitle: 'Mountain Notes',
    page: 0,
    sentenceIdx: 0,
    snippet: 'Snow holds the ridge.',
    createdAt: 1_500
  }
];

const summaries = [
  {
    key: 'The River::key_takeaways',
    bookTitle: 'The River',
    label: 'Key Takeaways',
    text: 'river stone and deltas.',
    updatedAt: 4_000
  }
];

test('typing a command name still finds that command', () => {
  assert.deepEqual(libraryCommandMatches('options').map((command) => command.id), ['options']);
  assert.deepEqual(libraryCommandMatches('> summary').map((command) => command.id), ['summary']);
  assert.equal(libraryCommandMatches('').length, 2, 'an empty query lists every command');
  assert.deepEqual(libraryCommandMatches('no such command'), []);
});

test('saved summaries are keyed per account, so two readers cannot overwrite each other', () => {
  assert.notEqual(
    savedSummaryKey('The River', 'key_takeaways', 'user-a'),
    savedSummaryKey('The River', 'key_takeaways', 'user-b')
  );
  assert.equal(savedSummaryKey('The River', 'chapter', ''), 'local::The River::chapter');
  assert.equal(savedSummaryKey('The River', '', 'user-a'), 'user-a::The River::summary');
});

test('every source becomes a searchable entry with its own type and location', () => {
  const entries = buildLibrarySearchEntries({ books, annotations, bookmarks, summaries });

  assert.equal(entries.filter((entry) => entry.type === 'book').length, 3, 'one entry per non-empty page');
  assert.equal(entries.filter((entry) => entry.type === 'annotation').length, 1);
  assert.equal(entries.filter((entry) => entry.type === 'bookmark').length, 1);
  assert.equal(entries.filter((entry) => entry.type === 'summary').length, 1);

  const annotation = entries.find((entry) => entry.type === 'annotation');
  assert.match(annotation.text, /Compare with glacial till/);
  assert.equal(annotation.page, 0);
  assert.equal(annotation.bookTitle, 'The River');

  const summary = entries.find((entry) => entry.type === 'summary');
  assert.equal(summary.summaryKey, 'The River::key_takeaways');
  assert.match(summary.searchText, /river stone/);

  const imagePage = entries.find((entry) => entry.type === 'book' && entry.page === 0);
  assert.match(imagePage.text, /river delta map/);
});

test('an annotation and a saved summary outrank a page of matching prose', () => {
  const entries = buildLibrarySearchEntries({ books, annotations, bookmarks, summaries });
  const results = searchLibraryEntries(entries, 'river stone', { now: 5_000 });

  assert.equal(results[0].entry.type, 'annotation', 'the note about the same phrase wins');
  assert.ok(results.some((result) => result.entry.type === 'book'), 'the prose page still appears');
  assert.ok(results.some((result) => result.entry.type === 'summary'), 'the summary is searchable');
});

test('all query words must match, and the result carries a usable snippet', () => {
  const entries = buildLibrarySearchEntries({ books, annotations, bookmarks, summaries });

  assert.equal(searchLibraryEntries(entries, 'river glacier').length, 0, 'AND, not OR');

  const [hit] = searchLibraryEntries(entries, 'glacial');
  assert.match(hit.snippet, /glacial till/);
  assert.equal(hit.entry.bookTitle, 'The River');
});

test('the index is stale when its signature or schema changes', () => {
  const signature = librarySearchSignature({ books, annotations, bookmarks, summaries });
  const meta = { key: '__library_meta__', schema: 1, signature };

  assert.equal(libraryIndexIsStale(meta, signature), false);
  assert.equal(libraryIndexIsStale(meta, `${signature}-changed`), true);
  assert.equal(libraryIndexIsStale({ ...meta, schema: 0 }, signature), true);
  assert.equal(libraryIndexIsStale(null, signature), true);

  const edited = books.map((book) => book.id === 1 ? { ...book, updatedAt: 9_999 } : book);
  assert.notEqual(
    librarySearchSignature({ books: edited, annotations, bookmarks, summaries }),
    signature,
    'an edited book rebuilds the index'
  );

  const deleted = annotations.filter((annotation) => annotation.id !== 10);
  assert.notEqual(
    librarySearchSignature({ books, annotations: deleted, bookmarks, summaries }),
    signature,
    'a deleted note rebuilds the index'
  );
});

test('the result limit is respected and malformed rows do not throw', () => {
  const entries = buildLibrarySearchEntries({ books, annotations, bookmarks, summaries });
  assert.equal(searchLibraryEntries(entries, 'river', { limit: 1 }).length, 1);
  assert.deepEqual(searchLibraryEntries(null, 'river'), []);
  assert.deepEqual(searchLibraryEntries(entries, ''), []);
});

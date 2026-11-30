// tests/continue-reading.test.js
//
// The drawer's continue-reading card is driven by two small pieces of public/app.js: lastReadBook()
// decides which book to offer, and renderContinueReading() puts it in (or takes it out of) the
// drawer slot. Both read the shelf from IndexedDB at call time, so the test injects the same names
// the app exposes globally.

import test from 'node:test';
import assert from 'node:assert/strict';
import { extractFunction } from './helpers/extract-function.mjs';

const lastReadBook = extractFunction('lastReadBook');

const bookAt = (title, updatedAt, pages = [['one sentence']]) => ({ title, updatedAt, pages });

test('lastReadBook picks the most recently updated book that has pages', () => {
  const books = [
    bookAt('Oldest', 100),
    bookAt('Newest', 300),
    bookAt('Middle', 200)
  ];
  const order = books.map((book) => book.title);

  assert.equal(lastReadBook(books).title, 'Newest');
  // Sorting a copy: the shelf modal still renders the caller's list in its own order.
  assert.deepEqual(books.map((book) => book.title), order);
});

test('lastReadBook skips books that have no pages to read', () => {
  const books = [
    bookAt('Emptied', 400, []),
    { title: 'No pages field', updatedAt: 350 },
    { title: 'Pages not an array', pages: 'nope', updatedAt: 300 },
    bookAt('Readable', 100)
  ];

  assert.equal(lastReadBook(books).title, 'Readable');
});

test('lastReadBook has nothing to offer on an empty or unreadable shelf', () => {
  assert.equal(lastReadBook([]), null);
  assert.equal(lastReadBook(undefined), null);
  assert.equal(lastReadBook([bookAt('Emptied', 400, [])]), null);
});

// Runs the real renderContinueReading() against a stand-in drawer slot and shelf.
async function renderWith(shelf) {
  const slot = {
    children: [{ staleCard: true }],
    replaceChildren(...nodes) { this.children = nodes; }
  };
  const saved = {
    document: globalThis.document,
    getAllBooksFromShelf: globalThis.getAllBooksFromShelf,
    buildContinueCard: globalThis.buildContinueCard,
    lastReadBook: globalThis.lastReadBook
  };

  globalThis.document = { getElementById: (id) => (id === 'continueReadingSlot' ? slot : null) };
  globalThis.getAllBooksFromShelf = async () => shelf;
  // The card's own markup is not what this test covers; the slot contents are.
  globalThis.buildContinueCard = (book) => ({ card: book.title });
  globalThis.lastReadBook = lastReadBook;

  try {
    await extractFunction('renderContinueReading')();
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete globalThis[name];
      else globalThis[name] = value;
    }
  }
  return slot;
}

test('the continue-reading card disappears when the shelf is empty', async () => {
  const slot = await renderWith([]);

  assert.deepEqual(slot.children, [], 'an empty shelf leaves nothing behind, not a stale card');
});

test('the continue-reading card disappears when no saved book has pages', async () => {
  const slot = await renderWith([bookAt('Emptied', 400, [])]);

  assert.deepEqual(slot.children, []);
});

test('the drawer slot holds exactly the last read book', async () => {
  const slot = await renderWith([
    bookAt('Later', 500),
    bookAt('Earlier', 100)
  ]);

  assert.equal(slot.children.length, 1, 'one card, not one per shelf entry');
  assert.equal(slot.children[0].card, 'Later', 'and it is the most recently read book');
});

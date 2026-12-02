import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import packImageHandler from '../api/pack-image.js';
import { renderPackImage, OG_WIDTH, OG_HEIGHT } from '../api/_lib/pack-image.js';

const TOKEN = 'AbCdEfGh1234';

function pngSize(buffer) {
  assert.equal(buffer.slice(1, 4).toString(), 'PNG', 'output is a PNG');
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

test('a preview card is drawn at the size link previews expect', async () => {
  const png = await renderPackImage('Neuroscience Chapter 4', { origin: 'https://marginalia-rme.vercel.app' });
  const size = pngSize(png);
  assert.equal(size.width, OG_WIDTH);
  assert.equal(size.height, OG_HEIGHT);
  assert.ok(png.length > 2000, `expected a real image, got ${png.length} bytes`);
});

test('the same pack always draws the same card', async () => {
  const a = await renderPackImage('Evidence: Hearsay Exceptions');
  const b = await renderPackImage('Evidence: Hearsay Exceptions');
  assert.deepEqual(a, b, 'no randomness: a cached card stays valid');
});

test('different packs get different cards', async () => {
  const a = await renderPackImage('Evidence: Hearsay Exceptions');
  const b = await renderPackImage('Pharmacology — Anticoagulants');
  assert.notDeepEqual(a, b, 'two packs must not preview identically');
});

test('hostile and awkward titles still render', async () => {
  const titles = [
    '<script>alert(1)</script>',
    'A Comparative Analysis of the Regulatory Frameworks Governing Cross-Border Data Transfers in the West African Monetary Zone (Revised Draft) With An Even Longer Subtitle Appended By The Author',
    'Café — “Smart quotes” and… ellipses',
    '',
    '   ',
    'x'.repeat(400)
  ];

  for (const title of titles) {
    const png = await renderPackImage(title);
    const size = pngSize(png);
    assert.equal(size.width, OG_WIDTH, `failed for title: ${title.slice(0, 40)}`);
  }
});

test('the image route falls back to the brand image instead of failing', async () => {
  let statusCode = 0;
  let location = '';
  const res = {
    setHeader: () => {},
    status(code) { statusCode = code; return this; },
    json: () => {},
    end: () => {},
    redirect(code, url) { statusCode = code; location = url; return this; }
  };

  // A malformed token never reaches rendering.
  await packImageHandler({ method: 'GET', headers: {}, query: { token: 'not a token!' } }, res);
  assert.equal(statusCode, 302);
  assert.match(location, /\/icons\/og-preview\.png$/);

  // No database configured in this environment: the share still previews, with the brand card.
  await packImageHandler({ method: 'GET', headers: {}, query: { token: TOKEN } }, res);
  assert.equal(statusCode, 302);
  assert.match(location, /^https:\/\/marginalia-rme\.vercel\.app\/icons\/og-preview\.png$/);
});

test('the image route is wired and the page points at it', () => {
  const vercel = JSON.parse(fs.readFileSync('vercel.json', 'utf8'));
  const page = fs.readFileSync('api/pack.js', 'utf8');

  const image = (vercel.rewrites || []).find((entry) => entry.source === '/p/:token/og.png');
  assert.ok(image, '/p/:token/og.png is routed to the image handler');
  // Vercel appends the matched :token to the destination as a query string; naming it again in the
  // destination would be a second, redundant way of passing the same value.
  assert.equal(image.destination, '/api/pack-image');

  // It must be matched before /p/:token, or the page route would swallow it.
  const sources = (vercel.rewrites || []).map((entry) => entry.source);
  assert.ok(sources.indexOf('/p/:token/og.png') < sources.indexOf('/p/:token'));

  assert.match(page, /image: `\$\{canonical\}\/og\.png`/, 'the page advertises the per-pack card');
  assert.match(page, /imageAlt: `Shared study pack: \$\{title\}`/);
});

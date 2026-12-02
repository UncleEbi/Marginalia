import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import packHandler, { buildPackPage } from '../api/pack.js';

const ORIGIN = 'https://marginalia-rme.vercel.app';
const TOKEN = 'AbCdEfGh1234';

// Everything a pack carries is written by whoever shared it, and this page is rendered for
// strangers: the escaping is the security boundary, so it is tested against a hostile pack.
const hostilePack = {
  doc_title: 'Neuro <script>alert(1)</script> "Ch. 4"',
  payload: {
    pages: [[
      'Action potentials <img src=x onerror=alert(1)> propagate along the axon.',
      { caption: 'Figure <b>1</b>', src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==' }
    ]],
    annotations: [
      { quoteText: 'quote "q" <i>', noteText: '<script>bad()</script>', color: 'javascript:alert(1)' }
    ],
    vocabulary: [
      { word: 'myelin', partOfSpeech: 'noun', definition: '<iframe src=//evil></iframe>' }
    ]
  }
};

test('shared pack page describes the pack, not the app shell', () => {
  const html = buildPackPage(ORIGIN, TOKEN, hostilePack);

  assert.match(html, /<title>Neuro/, 'document title carries the pack title');
  assert.match(html, /og:title" content="Neuro/, 'og:title carries the pack title');
  assert.match(html, /og:url" content="https:\/\/marginalia-rme\.vercel\.app\/p\/AbCdEfGh1234"/);
  assert.match(html, /rel="canonical" href="https:\/\/marginalia-rme\.vercel\.app\/p\/AbCdEfGh1234"/);
  assert.match(html, /og:description" content="[^"]+margin note[^"]*key term/, 'description counts what is in the pack');
  // The card is drawn for this pack, not the shared brand image.
  assert.match(html, /og:image" content="https:\/\/marginalia-rme\.vercel\.app\/p\/AbCdEfGh1234\/og\.png"/);
  assert.match(html, /twitter:image" content="https:\/\/marginalia-rme\.vercel\.app\/p\/AbCdEfGh1234\/og\.png"/);
  assert.match(html, /og:image:width" content="1200"/);
  assert.match(html, /og:image:height" content="630"/);
  assert.match(html, /twitter:card" content="summary_large_image"/);

  // The old link served the app shell, whose card said exactly this.
  assert.doesNotMatch(html, /Reading made easy with synchronized/);
});

test('shared pack page is readable in the browser with no account', () => {
  const html = buildPackPage(ORIGIN, TOKEN, hostilePack);

  assert.match(html, /<h1>Neuro/, 'pack title is the page heading');
  assert.match(html, /Action potentials/, 'page text is rendered');
  assert.match(html, /class="pack-text"/);
  assert.match(html, /margin notes/i);
  assert.match(html, /key terms/i);
  assert.match(html, /data:image\/png;base64/, 'inline diagrams are kept');
  // Opening it in the app is an offer, not a gate.
  assert.match(html, /href="\/\?pack=AbCdEfGh1234"/);
});

test('shared pack page escapes every user-written field', () => {
  const html = buildPackPage(ORIGIN, TOKEN, hostilePack);

  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  assert.doesNotMatch(html, /<script>bad\(\)<\/script>/);
  assert.doesNotMatch(html, /<img src=x onerror/);
  assert.doesNotMatch(html, /<iframe/);
  assert.doesNotMatch(html, /<b>1<\/b>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /&quot;Ch\. 4&quot;/, 'a quote in the title cannot close the meta attribute');
});

test('shared pack page only accepts the note colours the app offers', () => {
  const html = buildPackPage(ORIGIN, TOKEN, hostilePack);
  assert.match(html, /pack-note pack-note-amber/);
  assert.doesNotMatch(html, /pack-note-javascript/);
});

test('api/pack refuses non-GET requests and malformed tokens before touching the database', async () => {
  let statusCode = 0;
  let payload = null;
  const res = () => ({
    setHeader: () => {},
    status(code) { statusCode = code; return this; },
    json(data) { payload = data; },
    send() {},
    end() {}
  });

  await packHandler({ method: 'POST', headers: {}, query: {} }, res());
  assert.equal(statusCode, 405);

  await packHandler({ method: 'GET', headers: {}, query: { token: 'not a token!' } }, res());
  assert.equal(statusCode, 404, 'a malformed token is a 404 page, not a lookup');
});

test('api/pack degrades to a real page when the database is unreachable', async () => {
  let statusCode = 0;
  let html = '';
  const headers = {};
  const res = {
    setHeader: (name, value) => { headers[name.toLowerCase()] = value; },
    status(code) { statusCode = code; return this; },
    json: () => {},
    send(body) { html = body; },
    end: () => {}
  };

  // No Supabase credentials are configured in the test environment, which is the same failure the
  // deployment sees if its environment is misconfigured: a 503 page, never a thrown handler.
  await packHandler({ method: 'GET', headers: {}, query: { token: TOKEN } }, res);
  assert.equal(statusCode, 503);
  assert.match(html, /Study pack unavailable/);
  assert.match(html, /try the link again shortly/);
  assert.equal(headers['cache-control'], 'no-store', 'an outage must not be cached');
});

test('the pack page is a scrolling document, not a fixed app viewport', () => {
  const css = fs.readFileSync('public/legal.css', 'utf8');
  // style.css pins html/body to 100% height with overflow hidden (the app scrolls inside the reader
  // panel). Without this reset the page stops at the first screen and the notes and terms below are
  // unreachable on a phone.
  assert.match(css, /html,\s*body\.legal-body\s*\{[\s\S]*?height: auto;[\s\S]*?overflow: visible;/);
});

test('the pack CTA out-ranks the legal link colour', () => {
  const css = fs.readFileSync('public/pack.css', 'utf8');
  // ".legal-page a" paints links in the accent colour; a same-specificity ".pack-cta" rule lost to it
  // and rendered white-on-accent as an empty orange pill.
  assert.match(css, /\.pack-page a\.pack-cta\s*\{/);
});

test('share links point at the server-rendered page and the shell cache skips it', () => {
  const studyPack = fs.readFileSync('api/study-pack.js', 'utf8');
  const app = fs.readFileSync('public/app.js', 'utf8');
  const sw = fs.readFileSync('public/sw.js', 'utf8');
  const vercel = JSON.parse(fs.readFileSync('vercel.json', 'utf8'));

  assert.match(studyPack, /shareUrl = `\$\{appOrigin\(req\)\}\/p\/\$\{shareToken\}`/);
  assert.match(app, /window\.location\.origin\}\/p\/\$\{data\.shareToken\}/);

  const rewrite = (vercel.rewrites || []).find((entry) => entry.source === '/p/:token');
  assert.ok(rewrite, '/p/:token is routed to the pack page handler');
  assert.equal(rewrite.destination, '/api/pack', 'the token arrives as an appended query param');

  assert.match(sw, /url\.pathname\.startsWith\('\/p\/'\)/, 'a pack page is never cached as the app shell');
});

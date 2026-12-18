import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync('public/index.html', 'utf8');
const app = readFileSync('public/app.js', 'utf8');

test('upload entry point exists', () => {
  assert.match(html, /id="fileInput"/);
});

test('reading surface exists', () => {
  assert.match(app, /const contentPane = document\.getElementById\('contentPane'\)/);
  assert.match(app, /function renderPage/);
});

test('sync entry points exist', () => {
  assert.match(html, /id="syncRetryBtn"/);
  assert.match(app, /async function syncAllCloudData/);
});

test('checkout entry point exists', () => {
  assert.match(app, /async function startPaystackCheckout/);
});

test('sign-in dialog exists', () => {
  assert.match(html, /id="signInModal"|id="authModal"/);
});
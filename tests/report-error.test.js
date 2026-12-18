import test from 'node:test';
import assert from 'node:assert/strict';
import reportErrorHandler from '../api/report-error.js';

function res(capture) {
  return {
    setHeader: () => {},
    status(code) { capture.code = code; return this; },
    json(body) { capture.body = body; },
    end() { capture.ended = true; }
  };
}

test('report-error rejects non-POST methods', async () => {
  const capture = {};
  await reportErrorHandler({ method: 'GET', headers: {}, body: {} }, res(capture));
  assert.equal(capture.code, 405);
});

test('report-error requires a message', async () => {
  const capture = {};
  await reportErrorHandler({ method: 'POST', headers: {}, body: {} }, res(capture));
  assert.equal(capture.code, 400);
});

test('report-error accepts a minimal payload', async () => {
  const capture = {};
  await reportErrorHandler({ method: 'POST', headers: { 'user-agent': 'test' }, body: { message: 'boom' } }, res(capture));
  assert.equal(capture.code, 204);
});
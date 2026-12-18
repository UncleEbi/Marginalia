import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';

test('dev server serves the app shell', async () => {
  const port = 43197;
  const proc = spawn('node', ['scripts/dev-server.mjs'], {
    env: { ...process.env, PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('dev server did not start')), 5000);
      proc.stdout.on('data', (chunk) => {
        if (String(chunk).includes('Marginalia dev server')) {
          clearTimeout(timer);
          resolve();
        }
      });
      proc.on('exit', (code) => {
        clearTimeout(timer);
        reject(new Error('dev server exited: ' + code));
      });
    });
    const res = await fetch('http://127.0.0.1:' + port + '/');
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /Marginalia/);
    assert.match(html, /id="readingInsightsText"/);
  } finally {
    proc.kill();
  }
});
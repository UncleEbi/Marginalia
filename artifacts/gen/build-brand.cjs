#!/usr/bin/env node
// Every brand image, from the one mark definition, in one command.
//
// artifacts/gen/mark.cjs is the source of truth: the glyph's paths, its ink box and its colours. Every
// icon, favicon, splash screen and the OG card is drawn from it, so no size can be left behind on an
// older drawing. Change the drawing there, then run this:
//
//   node artifacts/gen/build-brand.cjs
//
// It stops at the first failure and names the step, so a half-rebuilt set is never mistaken for a
// finished one.
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const GEN = __dirname;
const ROOT = path.join(GEN, '..', '..');

const STEPS = [
  ['make-icons.cjs', 'app icons and favicons'],
  ['make-splash.cjs', 'iOS splash screens'],
  ['make-og.cjs', 'OG link preview']
];

function fail(lines, code) {
  console.error(lines.join('\n'));
  process.exit(code);
}

try {
  require('sharp');
} catch {
  fail(
    [
      'The generators render with sharp, which is not installed here.',
      '',
      '  npm i --no-save sharp',
      '',
      'Nothing was regenerated.'
    ],
    4
  );
}

const started = Date.now();
for (const [step, what] of STEPS) {
  const result = spawnSync(process.execPath, [path.join(GEN, step)], { stdio: 'inherit' });
  if (result.error) throw result.error;
  const code = result.status === null ? 1 : result.status;
  if (code !== 0) {
    fail(['', `✗ ${step} failed (${what}, exit ${code}) — stopped; later steps did not run.`], code);
  }
}

console.log(`\nEvery brand image is regenerated from artifacts/gen/mark.cjs (${((Date.now() - started) / 1000).toFixed(1)}s).`);
console.log('Icons are served cache-first, so bump VERSION in public/sw.js as well or an installed');
console.log('app keeps the icons it already has.');

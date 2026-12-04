import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const app = fs.readFileSync('public/app.js', 'utf8');
const html = fs.readFileSync('public/index.html', 'utf8');

test('the install entry stays hidden until a document has been opened', () => {
  assert.match(html, /id="navInstallPwa" style="display:none;"/);
  // The reveal is driven by the persisted flag, not by arrival.
  assert.match(app, /item\.style\.display = hasReadADocument\(\) \? 'flex' : 'none';/);
  assert.doesNotMatch(app, /item\.style\.display = 'flex'; \/\/ always visible/);
});

test('every path that loads a document marks it read', () => {
  // A file, an article URL, and a shared pack all reach the same point.
  const marks = app.match(/^\s*markDocumentRead\(\);$/gm) || [];
  assert.ok(marks.length >= 3, `expected markDocumentRead() in each load path, found ${marks.length}`);
  assert.match(app, /function markDocumentRead\(\) \{/);
  assert.match(app, /persistLoadedBook\(signedIn, \{ originalPdf: pdfBuf \}\);\n    markDocumentRead\(\);/);
  assert.match(app, /persistLoadedBook\(signedIn\);\n    markDocumentRead\(\);/);
});

test('the install invitation is offered once and can be dismissed', () => {
  assert.match(app, /const INSTALL_INVITED_KEY = 'marginalia_install_invited';/);
  assert.match(app, /if \(takeOnce\(INSTALL_INVITED_KEY\)\) showInstallInvite\(\);/);
  assert.match(app, /function showInstallInvite\(\) \{/);
  assert.match(app, /dismiss\.addEventListener\('click', close\);/);
  assert.match(app, /id = 'installInvite'/);
  // A reader who already installed it is never asked again.
  assert.match(app, /function markDocumentRead\(\) \{\n  if \(isStandaloneApp\(\)\) return;/);
});

test('the Android share sheet is named in the drawer where it can work', () => {
  assert.match(html, /id="navShareInto" style="display:none;"/);
  assert.match(html, /Share a PDF into Marginalia/);
  assert.match(app, /if \(!isStandaloneApp\(\) \|\| !isAndroidDevice\(\)\) \{ item\.remove\(\); hint\?\.remove\(\); return; \}/);
  // It is also said where files are actually chosen, not only in the drawer.
  assert.match(html, /id="shareIntoHint" style="display:none;/);
  assert.match(html, /long-press a PDF in WhatsApp/);
  assert.match(app, /showStepsModal\('Share a file into Marginalia', \[/);
  // The installed toast is the other moment the feature becomes true.
  assert.match(app, /Marginalia installed 🎉 — share any PDF from WhatsApp straight into it\./);
});

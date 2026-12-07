// tests/helpers/text-utils.mjs
//
// The text helpers were extracted from app.js into public/lib/text-utils.js. App.js keeps thin
// wrappers that delegate to `MarginaliaText`, and the tests that still pull functions out of app.js
// evaluate those wrappers. This installs the real module on globalThis so the wrappers resolve,
// without hand-copying the implementations back into every harness.
import * as textUtils from '../../public/lib/text-utils.js';

export function installTextUtils() {
  globalThis.MarginaliaText = textUtils;
  return textUtils;
}

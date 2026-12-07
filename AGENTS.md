# Project notes

Marginalia — offline-ready PWA reader (vanilla JS frontend in `public/`, Vercel serverless
functions in `api/`, Supabase for auth/db/billing). Tests: `npm test` (424+, node:test).

## Scripts
- `npm run dev` — serves `public/` on `$PORT` with the same headers as deploy (reads `vercel.json`).
  This is the preview command. Serverless `/api/*` routes are NOT served locally (they 404).
- `npm run lint` — ESLint flat config; enforce `no-undef`/`no-dupe-*`, ignore style noise.
- `npm run build` — `node --check` on every shipped script (syntax gate; there is no bundler).
- `npm test` — node:test. CI (`.github/workflows/ci.yml`) runs lint → build → test on Node 24
  (`.nvmrc`, `engines: 24.x`). Do not lower it: jsdom 30 needs ^22.22.2, and on Node 20 jsdom and
  linkedom both throw `ERR_REQUIRE_ESM`, failing six suites.
- Keep `engines#node` in package.json equal to the Vercel project setting. Vercel resolves `engines`
  before Project Settings, so a range like `>=22` silently deploys the newest major (26.x) and shows a
  "Node.js Version Override" notice. Pin the major: `24.x`.

## Security invariants (do not regress)
- Session JWT is never mirrored to `localStorage`; it comes from the live supabase-js session
  (`getFreshAuthToken`). BYOK keys live in IndexedDB store `byok_keys`, mirrored in `byokCache`,
  via `getByokKey`/`hasAnyByokKey`/`saveByokKeys`. Startup clears any legacy copies.
- CDN scripts are pinned + carry SRI. CSP and HSTS live in `vercel.json` headers.
- Modals are `role="dialog" aria-modal` and use the `MutationObserver` focus trap in `app.js`.

## Refactor in progress: splitting `public/app.js` (10k-line classic script)
Pattern for each extracted slice, keep it safe:
1. Put pure logic in an ES module under `public/lib/*.js`, and also expose it on `window`
   (e.g. `window.MarginaliaText = {...}`).
2. Load that module in `index.html` **before** `app.js`; `app.js` is `defer` so order is preserved.
3. Leave thin delegating wrappers in `app.js` (same names) so existing call sites and the browser
   global scope keep working.
4. Import the module directly in tests instead of `extractFunction` string scraping. For jsdom
   harnesses that `eval(app.js)`, set `window.MarginaliaText` in setup; harnesses that extract
   functions can call `installTextUtils()` from `tests/helpers/text-utils.mjs`.

Done: text helpers → `public/lib/text-utils.js` (`splitIntoSentences`, `repairMojibake`,
`cleanMojibake`, `decodeTextRobustly`, `repairSavedPages`).

Done: sync planning → `public/lib/sync-plan.js` (`planSync`, `syncableRows`, `sameSyncFields`,
`rowRemoteTime`, `recordTime`, `hasSameConflictCopy`, `annotationKey`, `annotationFromCloudRow`,
`annotationConflictCopy`, `compareDuplicateAnnotations`, `vocabularyKey`, `vocabularyFromCloudRow`,
`vocabularyCloudRow`) exposed as `window.SyncPlan`. `collapseDuplicateAnnotations` stayed in app.js
because it purges IndexedDB rows; it now calls the wrappers.

Next candidates (still scraped via extractFunction): drill scheduling (`collectDrillCards`,
`rateDrillCard`, `runDrillCard`), WAV/PCM export helpers (`encodeMonoWavBuffer`, `extractWavPcm`,
`computeWordTimeline`), then `pushSyncRows`/`pullAllRows` (need a Supabase seam).

// eslint.config.js
//
// Lint scope is deliberately narrow: catch real defects (undefined names, duplicate keys, dead code,
// accidental globals) rather than restyle a large legacy codebase. Formatting is not enforced here.
import js from '@eslint/js';
import globals from 'globals';

const SHARED_RULES = {
  // app.js is a classic script that intentionally assigns many globals and uses `typeof x` guards,
  // so no-undef and no-redeclare are the rules worth enforcing; the rest favour signal over noise.
  'no-undef': 'error',
  'no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none', varsIgnorePattern: '^_' }],
  'no-dupe-keys': 'error',
  'no-dupe-args': 'error',
  'no-unreachable': 'error',
  'no-fallthrough': 'error',
  'no-self-assign': 'error',
  'no-constant-condition': ['error', { checkLoops: false }],
  // Intentional: the app matches control characters, keeps empty catches, and writes regexes with
  // literal spaces. These are style/aggressive rules that would churn the file without value.
  'no-control-regex': 'off',
  'no-empty': ['error', { allowEmptyCatch: true }],
  'no-regex-spaces': 'off',
  'no-useless-escape': 'off',
  'no-cond-assign': 'warn'
};

export default [
  {
    ignores: ['node_modules/**', 'artifacts/**', 'public/icons/**', '**/*.min.js']
  },
  js.configs.recommended,

  // Browser classic scripts (app.js, sw.js, tts-worker.js).
  {
    files: ['public/**/*.js'],
    ignores: ['public/pdf-extract.js'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'script',
      globals: {
        ...globals.browser,
        ...globals.worker,
        // Declared in public/index.html and handed to app.js / workers.
        pdfjsLib: 'readonly',
        pdfjsReady: 'readonly',
        __pdfjsReady: 'readonly',
        extractPdfTexts: 'readonly',
        renderPdfPages: 'readonly',
        clonePdfData: 'readonly',
        mammoth: 'readonly',
        JSZip: 'readonly',
        supabase: 'readonly',
        turnstile: 'readonly',
        KokoroTTS: 'readonly',
        // Set by public/lib/text-utils.js before app.js runs (see index.html).
        MarginaliaText: 'readonly',
        // Set by public/lib/sync-plan.js before app.js runs.
        SyncPlan: 'readonly'
      }
    },
    rules: SHARED_RULES
  },

  // pdf-extract.js and public/lib/*.js are ES modules imported by the page.
  {
    files: ['public/pdf-extract.js', 'public/lib/**/*.js'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: { ...globals.browser, pdfjsLib: 'readonly' }
    },
    rules: SHARED_RULES
  },

  // Serverless functions and shared server helpers: Node ESM.
  {
    files: ['api/**/*.js', 'lib/**/*.js', 'scripts/**/*.mjs'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: { ...globals.node }
    },
    rules: SHARED_RULES
  },

  // Tests: Node with the built-in test runner. Many tests pull functions out of app.js with
  // extractFunction() and reference them unbound, which is the pattern being exercised.
  {
    files: ['tests/**/*.js', 'tests/**/*.mjs'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: {
        ...globals.node,
        parseEpubArchive: 'readonly',
        cleanMojibake: 'readonly',
        repairMojibake: 'readonly',
        decodeTextRobustly: 'readonly',
        escapeHtml: 'readonly',
        isDenseCodeOrTable: 'readonly'
      }
    },
    rules: SHARED_RULES
  },

  {
    files: ['eslint.config.js'],
    languageOptions: { sourceType: 'module', globals: { ...globals.node } }
  }
];

// --- iPHONE NOTCH / HOME-SCREEN APP ---
// env(safe-area-inset-*) only reports real values when the viewport opts in with viewport-fit=cover.
// Make sure it does, so the header can sit below the notch/status bar when installed to the Home Screen.
(function ensureViewportFitCover() {
  let meta = document.querySelector('meta[name="viewport"]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.name = 'viewport';
    meta.content = 'width=device-width, initial-scale=1';
    document.head.appendChild(meta);
  }
  if (!/viewport-fit\s*=\s*cover/i.test(meta.content)) {
    meta.content = meta.content.replace(/\s*,?\s*$/, '') + ', viewport-fit=cover';
  }
})();

// --- UI ICON SPRITE ---
// Playback controls used to swap Unicode glyphs (▶ ⏸ 🔊 🔇 🌙) by assigning textContent,
// which would erase an inline <svg>. This keeps the sprite reference and optional label.
function setUiIcon(el, name, label) {
  if (!el) return;
  const svg = `<svg class="ui-icon" aria-hidden="true"><use href="icons/ui-sprite.svg#i-${name}"/></svg>`;
  el.innerHTML = label ? `${svg} ${label}` : svg;
}

// --- SUPABASE CONFIGURATION ---
const SUPABASE_PROJECT_URL = "https://nnxphilhkhvwnitxvzdi.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im5ueHBoaWxoa2h2d25pdHh2emRpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTA5NzQzMDYsImV4cCI6MjEwNjU1MDMwNn0.LQetUHa6Os7UJl2NxvAph58vrvWNWbF_kcL9R2l-o3Y";

let supabaseClient = null;
let supabaseLoadPromise = null;

function loadScriptOnce(src, integrity) {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector('script[src="' + src + '"]');
    if (existing) {
      if (existing.dataset.loaded === '1') { resolve(); return; }
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', reject, { once: true });
      return;
    }
    const s = document.createElement('script');
    s.src = src;
    if (integrity) s.integrity = integrity;
    s.crossOrigin = 'anonymous';
    s.onload = () => { s.dataset.loaded = '1'; resolve(); };
    s.onerror = reject;
    document.head.appendChild(s);
  });
}

async function ensureSupabaseClient() {
  if (supabaseClient) return supabaseClient;
  // If Supabase is already present (tests or a cached load), init synchronously so callers see it.
  if (typeof supabase !== 'undefined' && !supabaseLoadPromise) {
    try {
      supabaseClient = supabase.createClient(SUPABASE_PROJECT_URL, SUPABASE_ANON_KEY, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storage: window.localStorage }
      });
      if (supabaseClient && supabaseClient.auth && typeof supabaseClient.auth.onAuthStateChange === 'function') {
        supabaseClient.auth.onAuthStateChange((event, session) => {
          if (event === 'SIGNED_OUT' || !session) {
            localStorage.removeItem('marginalia_auth_token');
            localStorage.removeItem('marginalia_auth_user');
            try { setSyncOwner(''); } catch (e) { }
            try { resetProfileModalPlaceholders(); } catch (e) { }
            try { updateAuthBadge(); } catch (e) { }
            try { renderSyncHealth(); } catch (e) { }
          } else if (session && session.access_token) {
            localStorage.setItem('marginalia_auth_token', session.access_token);
            try { updateAuthBadge(); } catch (e) { }
          }
        });
      }
    } catch (err) {
      console.warn('Supabase init error:', err);
    }
    return supabaseClient;
  }
  if (supabaseLoadPromise) return supabaseLoadPromise;
  if (!SUPABASE_PROJECT_URL || SUPABASE_PROJECT_URL.includes('your-project')) return null;
  supabaseLoadPromise = (async () => {
    try {
      if (typeof supabase === 'undefined') await loadScriptOnce('vendor/supabase.js');
      supabaseClient = supabase.createClient(SUPABASE_PROJECT_URL, SUPABASE_ANON_KEY, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storage: window.localStorage }
      });
      if (supabaseClient && supabaseClient.auth && typeof supabaseClient.auth.onAuthStateChange === 'function') {
        supabaseClient.auth.onAuthStateChange((event, session) => {
          if (event === 'SIGNED_OUT' || !session) {
            localStorage.removeItem('marginalia_auth_token');
            localStorage.removeItem('marginalia_auth_user');
            try { setSyncOwner(''); } catch (e) { }
            try { resetProfileModalPlaceholders(); } catch (e) { }
            try { updateAuthBadge(); } catch (e) { }
            try { renderSyncHealth(); } catch (e) { }
          } else if (session && session.access_token) {
            localStorage.setItem('marginalia_auth_token', session.access_token);
            try { updateAuthBadge(); } catch (e) { }
          }
        });
      }
    } catch (err) {
      console.warn('Supabase init error:', err);
    }
    return supabaseClient;
  })();
  return supabaseLoadPromise;
}

// Supabase loads only when an account or sync action needs it.

// --- VISION IMAGE CAP ---
// Mirrors MAX_IMAGE_BASE64_CHARS in api/_lib/image-payload.js. Checked here first so a rendered page
// or figure that is too big is caught where its page number is known, instead of coming back as a 413
// in the middle of a scan.
const MAX_IMAGE_BASE64_CHARS = 2 * 1024 * 1024;
const FIGURE_TOO_LARGE_MSG = "That figure is too large to analyse. The page you were reading is still open.";

// --- PWA SERVICE WORKER ---
// (The Install App drawer item is set up further down, in setupInstallDrawerItem.)
if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
  const hadController = Boolean(navigator.serviceWorker.controller);
  let reloadedForUpdate = false;

  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js')
      .then((reg) => {
        reg.update().catch(() => { }); // look for a new version on every launch
        // When a new version is found, activate it and reload so old/new bundles never mix.
        reg.addEventListener('updatefound', () => {
          const newWorker = reg.installing;
          if (!newWorker) return;
          newWorker.addEventListener('statechange', () => {
            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
              if (reg.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' });
            }
          });
        });
        if (reg.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' });
      })
      .catch((err) => console.warn('SW registration failed:', err));
  });

  // When a new version takes over, reload once so the phone stops showing stale files
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloadedForUpdate) return;
    reloadedForUpdate = true;
    location.reload();
  });
}

function escapeHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// --- MODAL CONTROLLER ---
function closeModalById(id) {
  const modal = document.getElementById(id);
  if (modal) modal.style.display = 'none';
}

document.querySelectorAll('[data-close]').forEach(btn => {
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    closeModalById(btn.getAttribute('data-close'));
  });
});

document.querySelectorAll('.modal-overlay').forEach(modal => {
  modal.addEventListener('click', (e) => {
    if (e.target === modal) modal.style.display = 'none';
  });
});

// --- CENTRALIZED MODAL / DRAWER STACK + SCROLL LOCK ---
let documentLoadToken = 0;
let profileLoadToken = 0;
let summaryLoadToken = 0;


function visibleModalOverlays() {
  return Array.from(document.querySelectorAll('.modal-overlay')).filter(m => m.style.display === 'flex' || m.style.display === 'block');
}
function syncBodyScrollLock() {
  let drawerOpen = false;
  try { drawerOpen = (typeof isDrawerOpen === 'function') && isDrawerOpen(); } catch { drawerOpen = false; }
  let pdfDrawerOpen = false;
  try { pdfDrawerOpen = (typeof pageViewDrawer !== 'undefined') && pageViewDrawer && pageViewDrawer.style.display !== 'none'; } catch { pdfDrawerOpen = false; }
  let companionOpen = false;
  try { companionOpen = (typeof isCompanionOpen === 'function') && isCompanionOpen(); } catch { companionOpen = false; }
  const locked = visibleModalOverlays().length > 0 || drawerOpen || pdfDrawerOpen || companionOpen;
  document.body.style.overflow = locked ? 'hidden' : '';
}
const _overlayLockObserver = new MutationObserver(syncBodyScrollLock);
document.querySelectorAll('.modal-overlay').forEach(m => _overlayLockObserver.observe(m, { attributes: true }));
const _sideDrawerEl = document.getElementById('sideDrawer');
if (_sideDrawerEl) _overlayLockObserver.observe(_sideDrawerEl, { attributes: true });
const _pageViewDrawerEl = document.getElementById('pageViewDrawer');
if (_pageViewDrawerEl) _overlayLockObserver.observe(_pageViewDrawerEl, { attributes: true });
const _companionDrawerEl = document.getElementById('companionDrawer');
if (_companionDrawerEl) _overlayLockObserver.observe(_companionDrawerEl, { attributes: true });

// Capture phase runs before the per-modal Escape handlers registered later in the file, so the
// topmost overlay always wins and the older handlers become no-ops for already-closed modals.
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  const top = visibleModalOverlays().pop();
  if (top) { top.style.display = 'none'; e.stopImmediatePropagation(); return; }
  if (typeof isDrawerOpen === 'function' && isDrawerOpen()) { closeDrawer(); e.stopImmediatePropagation(); return; }
  if (typeof isCompanionOpen === 'function' && isCompanionOpen()) { closeCompanionDrawer(); e.stopImmediatePropagation(); }
}, true);
syncBodyScrollLock();


// --- MODAL FOCUS CONTAINMENT ---
// Modal overlays are opened from ~18 call sites, each toggling its own display. Instead of threading
// a focus manager through every one, a single observer watches the overlays: when one becomes visible
// it records the trigger, moves focus inside the dialog and keeps Tab within it; when it hides it
// restores focus to the trigger. Escape closes the topmost open dialog. The dialogs already carry
// role="dialog" aria-modal="true" so screen readers treat the rest of the page as inert.
const modalFocusStack = [];
let lastFocusedBeforeModal = null;
const MODAL_FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

function modalFocusables(modal) {
  return Array.from(modal.querySelectorAll(MODAL_FOCUSABLE))
    .filter((el) => el.getClientRects().length > 0 || el.offsetParent !== null);
}

function onModalShown(modal) {
  lastFocusedBeforeModal = document.activeElement;
  const card = modal.querySelector('.modal-card');
  const focusables = modalFocusables(modal);
  // Prefer the first real control over the close (X) button, so a form lands on its first field.
  const target = focusables.find((el) => !el.closest('[data-close]')) || focusables[0] || card;
  if (!target) return;
  if (target === card && !card.hasAttribute('tabindex')) card.setAttribute('tabindex', '-1');
  try { target.focus({ preventScroll: true }); } catch { try { target.focus(); } catch {} }
}

const modalObserver = new MutationObserver((records) => {
  for (const record of records) {
    const modal = record.target;
    const shown = modal.style.display !== 'none' && modal.style.display !== '';
    modal.setAttribute('aria-hidden', shown ? 'false' : 'true');
    const index = modalFocusStack.indexOf(modal);
    if (shown && index === -1) {
      modalFocusStack.push(modal);
      onModalShown(modal);
    } else if (!shown && index !== -1) {
      modalFocusStack.splice(index, 1);
      if (modalFocusStack.length === 0 && lastFocusedBeforeModal && document.contains(lastFocusedBeforeModal)) {
        try { lastFocusedBeforeModal.focus({ preventScroll: true }); } catch {}
      }
    }
  }
});
document.querySelectorAll('.modal-overlay').forEach((modal) => {
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-hidden', 'true');
  const title = modal.querySelector('.modal-title');
  if (title) {
    if (!title.id) title.id = 'modal-title-' + Math.random().toString(36).slice(2);
    modal.setAttribute('aria-labelledby', title.id);
  }
  modalObserver.observe(modal, { attributes: true, attributeFilter: ['style', 'class'] });
});

// Give icon-only buttons an accessible name from their tooltip.
document.querySelectorAll('button').forEach((btn) => {
  if (btn.getAttribute('aria-label')) return;
  if (btn.textContent.trim()) return;
  if (btn.title) btn.setAttribute('aria-label', btn.title);
});

document.addEventListener('keydown', (e) => {
  const topModal = modalFocusStack[modalFocusStack.length - 1];
  if (!topModal) return;
  if (e.key === 'Escape') {
    topModal.style.display = 'none';
    return;
  }
  if (e.key !== 'Tab') return;
  // Keep keyboard focus inside the dialog instead of tabbing into the page behind it.
  const items = modalFocusables(topModal);
  if (items.length === 0) { e.preventDefault(); return; }
  const first = items[0];
  const last = items[items.length - 1];
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
});

// --- VOICE PILL (opens Settings) ---
const controlsToggleBar = document.getElementById('controlsToggleBar');
const activeVoiceBadge = document.getElementById('activeVoiceBadge');

// The old top configuration drawer is gone: the pill is a compact indicator whose tap
// opens the Settings modal, where the engine tabs, voice picker and auto-page now live.
controlsToggleBar.addEventListener('click', () => openOptionsModal());

// --- INDEXEDDB STORAGE ---
const DB_NAME = "MarginaliaBookDB";
const DB_VERSION = 6;
let dbInstance = null;

// Which account owns the notes, bookmarks and words stored in this browser. Empty means "signed
// out": those records stay visible until an account is chosen, and the claim prompt can adopt them.
// Keeping the last owner in localStorage means a signed-in reader's notes still render on the first
// frame, before the session check finishes.
let activeSyncOwnerId = (() => {
  try { return localStorage.getItem('marginalia_sync_owner') || ''; } catch { return ''; }
})();
let syncClaimPrompted = false;

function setSyncOwner(userId) {
  const next = userId || '';
  if (next !== activeSyncOwnerId) syncClaimPrompted = false;
  activeSyncOwnerId = next;
  try {
    if (activeSyncOwnerId) localStorage.setItem('marginalia_sync_owner', activeSyncOwnerId);
    else localStorage.removeItem('marginalia_sync_owner');
  } catch { }
  // The shelf and bookmark labels describe what syncs, so they follow the account, not the page load.
  try { applyStorageScopeLabels(); } catch { }
}

function recordOwnerId(record) {
  return record && record.ownerId ? record.ownerId : '';
}

// --- BYOK KEY STORE ---
// Bring-your-own API keys are user secrets. They are kept in IndexedDB, not localStorage, and mirrored
// in memory for the synchronous call sites that need them (there are ~10). idbGet/idbPut are the
// project's existing read/write helpers.
const byokCache = { openai: null, eleven: null };
const BYOK_STORE = 'byok_keys';

async function readByokRecord(name) {
  const row = await withIdbStore(BYOK_STORE, 'readonly', (store, _tx, resolve) => {
    const req = store.get(name);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => resolve(null);
  }, null);
  return row && typeof row.value === 'string' ? row.value : null;
}

async function loadByokKeys() {
  try {
    byokCache.openai = await readByokRecord('openai');
    byokCache.eleven = await readByokRecord('eleven');
  } catch { /* IndexedDB unavailable: keys simply stay unset for this session */ }
  return byokCache;
}

function getByokKey(which) {
  return byokCache[which] || '';
}

function hasAnyByokKey() {
  return Boolean(byokCache.openai || byokCache.eleven);
}

async function saveByokKeys(openAiKey, elevenKey) {
  byokCache.openai = openAiKey || null;
  byokCache.eleven = elevenKey || null;
  await withIdbStore(BYOK_STORE, 'readwrite', (store, _tx, resolve) => {
    store.put({ name: 'openai', value: openAiKey || '' });
    store.put({ name: 'eleven', value: elevenKey || '' });
    resolve(true);
  }, false);
}


// The schema lives here, not inline in the upgrade callback, so every step can be checked against
// the stores that already exist. A returning reader's shelf is the only copy of their library: an
// upgrade that throws aborts the versionchange transaction and leaves the app with no database at
// all, so each step is written to be safe to run on a database that already has it.
function upgradeBookshelfSchema(db, tx, oldVersion) {
  const hasStore = (name) => db.objectStoreNames.contains(name);
  // Safari has thrown on createIndex for an index that is already there, and a failed index must
  // never be the reason a store (and its records) disappears.
  const ensureLastAccessedIndex = (store) => {
    try {
      if (!store || !store.indexNames || store.indexNames.contains('lastAccessedAt')) return;
      store.createIndex("lastAccessedAt", "lastAccessedAt", { unique: false });
    } catch (err) {
      console.warn('Could not add the lastAccessedAt index:', err);
    }
  };

  if (!hasStore('books')) db.createObjectStore('books', { keyPath: 'id', autoIncrement: true });
  if (!hasStore('bookmarks')) db.createObjectStore('bookmarks', { keyPath: 'id', autoIncrement: true });
  if (!hasStore('annotations')) db.createObjectStore('annotations', { keyPath: 'id', autoIncrement: true });
  if (!hasStore('vocabulary')) db.createObjectStore('vocabulary', { keyPath: 'id', autoIncrement: true });
  if (!hasStore('audio_cache')) {
    ensureLastAccessedIndex(db.createObjectStore("audio_cache", { keyPath: "cacheKey" }));
  } else if (tx) {
    // The store can exist from a build that never created the LRU index; the cache reads by index,
    // so it has to be repaired here instead of throwing on the first playback.
    try {
      ensureLastAccessedIndex(tx.objectStore('audio_cache'));
    } catch (err) {
      console.warn('Could not open the audio cache during upgrade:', err);
    }
  }
  if (!hasStore('pdf_binaries')) db.createObjectStore("pdf_binaries", { keyPath: "title" });
  // The offline library index and saved summaries are derived data, but they live in the same
  // versioned database so a search works with no network and a summary survives a reload. Both
  // are created idempotently like every other store: an interrupted upgrade may already have them.
  if (!hasStore('search_index')) db.createObjectStore('search_index', { keyPath: 'key' });
  if (!hasStore('summaries')) db.createObjectStore('summaries', { keyPath: 'key' });

  // v3 and older kept the raw PDF inside the book record, so opening My Shelf cloned every
  // multi-megabyte file. Move the binaries out once, and only while an old shelf can still hold one:
  // the sweep is skipped for fresh installs and for shelves that were already migrated.
  if (tx && oldVersion > 0 && oldVersion < 4 && hasStore('books') && hasStore('pdf_binaries')) {
    const booksStore = tx.objectStore('books');
    const pdfStore = tx.objectStore('pdf_binaries');
    booksStore.openCursor().onsuccess = (event) => {
      const cursor = event.target.result;
      if (!cursor) return;
      const book = cursor.value;
      if (book && book.originalPdf && typeof book.title === 'string') {
        pdfStore.put({ title: book.title, buffer: book.originalPdf });
        delete book.originalPdf;
        book.hasPdf = true;
        cursor.update(book);
      }
      cursor.continue();
    };
  }
}

function initIndexedDB() {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(null);
    if (dbInstance) return resolve(dbInstance);
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        try {
          upgradeBookshelfSchema(e.target.result, e.target.transaction, Number(e.oldVersion) || 0);
        } catch (err) {
          // Keep the connection alive: the stores that were created before the failure stay usable,
          // and the reader gets a working shelf instead of a dead database.
          console.error('Could not upgrade the local bookshelf:', err);
        }
      };
      req.onsuccess = (e) => {
        const db = e.target.result;
        dbInstance = db;
        // Another tab is upgrading the schema: give up this connection instead of blocking it, so
        // the other tab's upgrade is not stuck open (which is how a shelf gets half-migrated).
        db.onversionchange = () => {
          try { db.close(); } catch { }
          if (dbInstance === db) dbInstance = null;
        };
        db.onclose = () => { if (dbInstance === db) dbInstance = null; };
        resolve(dbInstance);
      };
      req.onerror = () => resolve(null);
      // A second tab is still holding an old connection. Resolve instead of hanging the caller; the
      // next call retries once that tab lets go.
      req.onblocked = () => {
        console.warn('The local bookshelf is open in another tab; retrying after it closes.');
        resolve(null);
      };
    } catch (err) {
      resolve(null);
    }
  });
}

async function withIdbStore(storeName, mode, callback, fallbackValue = null) {
  if (!dbInstance) await initIndexedDB();
  if (!dbInstance || !dbInstance.objectStoreNames.contains(storeName)) return fallbackValue;
  return new Promise((resolve) => {
    try {
      const tx = dbInstance.transaction([storeName], mode);
      // A full disk aborts the transaction after the caller's own success handler is set, so the
      // report has to hang off the transaction too, not just off the individual request.
      if (typeof tx.addEventListener === 'function') {
        tx.addEventListener('abort', () => reportStorageWriteError(tx.error));
        tx.addEventListener('error', (event) => reportStorageWriteError(event && event.target && event.target.error));
      }
      const store = tx.objectStore(storeName);
      callback(store, tx, resolve);
    } catch (err) {
      reportStorageWriteError(err);
      resolve(fallbackValue);
    }
  });
}

// Small on-device settings/preferences database. Kept separate from the bookshelf database so
// first-run flags and the guest-summary counter never change the shelf schema or its backup.
const META_DB_NAME = 'MarginaliaMetaDB';
const META_STORE_NAME = 'meta';
// Shared pricing/limits config (public/pricing.config.js). The fallback mirrors it for test and
// offline environments where the config script has not run.
const PRICING = window.MARGINALIA_PRICING || {
  currency: { default: 'USD', home: 'NGN' },
  currencies: ['NGN', 'USD'],
  free: { id: 'free', name: 'Free Reader', price: { NGN: 0, USD: 0 }, neuralCharsTrial: 15000, summaryTotal: 3 },
  pro: {
    id: 'pro', name: 'Marginalia Pro', foundingRate: true,
    prices: {
      NGN: { monthly: 2400, yearly: 19900, yearlySavingsPct: 31 },
      USD: { monthly: 6.99, yearly: 49, yearlySavingsPct: 42 }
    },
    neuralCharsPerMonth: 300000,
    summariesPerMonth: 150
  },
  checkoutEnvKeys: {
    NGN: { monthly: 'PAYSTACK_MONTHLY_NGN_URL', yearly: 'PAYSTACK_YEARLY_NGN_URL' },
    USD: { monthly: 'GLOBAL_MONTHLY_USD_URL', yearly: 'GLOBAL_YEARLY_USD_URL' }
  }
};
const FREE_NEURAL_CHARS = PRICING.free.neuralCharsTrial;
const FREE_SUMMARY_CREDITS = PRICING.free.summaryTotal;
const PRO_NEURAL_CHARS = PRICING.pro.neuralCharsPerMonth;
const PRO_SUMMARY_CREDITS = PRICING.pro.summariesPerMonth;
const SAMPLE_REMOVED_KEY = 'sample_doc_removed';
const GUEST_SUMMARY_USED_KEY = 'guest_summary_used';
// Guests get one preview summary before the sign-in wall. A signed-in Free Reader account has the
// three free summaries from the shared pricing config.
const GUEST_SUMMARY_LIMIT = 1;

function openMetaDb() {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(null);
    try {
      const req = indexedDB.open(META_DB_NAME, 1);
      req.onupgradeneeded = () => {
        try {
          const db = req.result;
          if (!db.objectStoreNames.contains(META_STORE_NAME)) {
            db.createObjectStore(META_STORE_NAME, { keyPath: 'key' });
          }
        } catch { }
      };
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function metaDbHasStore(db) {
  return Boolean(db && db.objectStoreNames && typeof db.objectStoreNames.contains === 'function' && db.objectStoreNames.contains(META_STORE_NAME));
}

async function metaRead(key) {
  const db = await openMetaDb();
  if (!metaDbHasStore(db)) return { ok: false, value: null };
  return new Promise((resolve) => {
    try {
      const tx = db.transaction([META_STORE_NAME], 'readonly');
      const store = tx.objectStore(META_STORE_NAME);
      if (!store || typeof store.get !== 'function') return resolve({ ok: false, value: null });
      const req = store.get(key);
      req.onsuccess = () => resolve({ ok: true, value: req.result ? req.result.value : null });
      req.onerror = () => resolve({ ok: false, value: null });
    } catch {
      resolve({ ok: false, value: null });
    }
  });
}

async function metaWrite(key, value) {
  const db = await openMetaDb();
  if (!metaDbHasStore(db)) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction([META_STORE_NAME], 'readwrite');
      const store = tx.objectStore(META_STORE_NAME);
      if (!store || typeof store.put !== 'function') return resolve(false);
      store.put({ key, value });
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

async function metaGet(key) {
  const result = await metaRead(key);
  return result.ok ? result.value : null;
}

async function getGuestSummaryState() {
  const result = await metaRead(GUEST_SUMMARY_USED_KEY);
  const used = result.ok ? Math.max(0, Number(result.value) || 0) : 0;
  return { used, remaining: Math.max(0, GUEST_SUMMARY_LIMIT - used) };
}

async function markGuestSummaryUsed() {
  const state = await getGuestSummaryState();
  await metaWrite(GUEST_SUMMARY_USED_KEY, state.used + 1);
}

function encodeMonoWavBuffer(pcmData, sampleRate = 22050) {
  const totalSamples = pcmData.length;
  const buffer = new ArrayBuffer(44 + totalSamples * 2);
  const view = new DataView(buffer);
  const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + totalSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, totalSamples * 2, true);

  for (let i = 0; i < totalSamples; i++) {
    const raw = pcmData[i];
    const s = Number.isFinite(raw) ? Math.max(-1, Math.min(1, raw)) : 0;
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
  }
  return buffer;
}

function extractWavPcm(arrayBuffer) {
  if (!arrayBuffer || arrayBuffer.byteLength < 44) return null;
  const view = new DataView(arrayBuffer);
  const readStr = (off) => String.fromCharCode(
    view.getUint8(off), view.getUint8(off + 1), view.getUint8(off + 2), view.getUint8(off + 3)
  );
  if (readStr(0) !== 'RIFF' || readStr(8) !== 'WAVE') return null;

  const sampleRate = view.getUint32(24, true) || 22050;
  const bitsPerSample = view.getUint16(34, true) || 16;
  let offset = 12;
  while (offset + 8 <= arrayBuffer.byteLength) {
    const id = readStr(offset);
    const size = view.getUint32(offset + 4, true);
    if (id === 'data') {
      const start = offset + 8;
      const byteLen = Math.min(size, arrayBuffer.byteLength - start);
      if (bitsPerSample === 16) {
        const count = Math.floor(byteLen / 2);
        const pcmData = new Float32Array(count);
        for (let i = 0; i < count; i++) {
          pcmData[i] = view.getInt16(start + i * 2, true) / 0x8000;
        }
        return { pcmData, sampleRate };
      }
      return null;
    }
    offset += 8 + size + (size % 2);
  }
  return null;
}

// A cache row remembers which engine and model version wrote it, so a model upgrade can drop clips
// that the new model can never ask for again.
function studioCacheEntryIsStale(entry, engine = wasmCacheEngine()) {
  if (!entry || typeof entry.cacheKey !== 'string') return false;
  const source = typeof entry.engine === 'string' ? entry.engine : '';
  return source.startsWith('wasm_') && source !== engine;
}

async function pruneStaleStudioCache() {
  if (!dbInstance) await initIndexedDB();
  if (!dbInstance || !dbInstance.objectStoreNames.contains('audio_cache')) return 0;
  return new Promise((resolve) => {
    let removed = 0;
    let settled = false;
    const done = () => { if (!settled) { settled = true; resolve(removed); } };
    try {
      const tx = dbInstance.transaction(['audio_cache'], 'readwrite');
      const store = tx.objectStore('audio_cache');
      const cursorReq = store.openCursor();
      cursorReq.onsuccess = (e) => {
        const cursor = e.target.result;
        if (!cursor) return;
        if (studioCacheEntryIsStale(cursor.value)) {
          store.delete(cursor.primaryKey);
          removed += 1;
        }
        cursor.continue();
      };
      cursorReq.onerror = done;
      tx.oncomplete = done;
      tx.onerror = done;
    } catch {
      done();
    }
  });
}

// --- INDEXEDDB AUDIO CACHE (100 MB LRU CAP) ---
const AUDIO_CACHE_MAX_BYTES = 100 * 1024 * 1024; // 100 MB
const AUDIO_CACHE_TARGET_BYTES = 85 * 1024 * 1024; // 85 MB

async function computeAudioCacheKey(engine, voice, speed, text) {
  const normalized = (text || '').trim().replace(/\s+/g, ' ');
  const str = `${engine}:${voice}:${speed}:${normalized}`;
  if (typeof crypto !== 'undefined' && crypto.subtle && typeof crypto.subtle.digest === 'function') {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
    return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = (Math.imul(31, h) + str.charCodeAt(i)) | 0;
  }
  return `fallback_${Math.abs(h).toString(16)}`;
}

async function getAudioFromIdbCache(cacheKey) {
  if (!dbInstance) await initIndexedDB();
  if (!dbInstance || !dbInstance.objectStoreNames.contains('audio_cache')) return null;

  return new Promise((resolve) => {
    try {
      const tx = dbInstance.transaction(['audio_cache'], 'readwrite');
      const store = tx.objectStore('audio_cache');
      const req = store.get(cacheKey);

      req.onsuccess = () => {
        const item = req.result;
        if (!item || !item.blob) return resolve(null);
        item.lastAccessedAt = Date.now();
        store.put(item);
        resolve(item.blob);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function saveAudioToIdbCache(cacheKey, blob, engine = '') {
  if (!blob || !blob.size) return false;
  if (!dbInstance) await initIndexedDB();
  if (!dbInstance || !dbInstance.objectStoreNames.contains('audio_cache')) return false;

  const sizeBytes = blob.size;
  return new Promise((resolve) => {
    try {
      const tx = dbInstance.transaction(['audio_cache'], 'readwrite');
      const store = tx.objectStore('audio_cache');
      // A cache write that fills the disk is dropped quietly: the reader is mid-sentence, and the
      // shelf's own quota warning is the one they can act on. The LRU index may also be missing on
      // a shelf that predates it, in which case the cache simply keeps no accounting.
      const noteQuota = (err) => {
        if (isQuotaExceededError(err)) console.warn('Audio cache write skipped: this device is full.');
      };
      if (typeof tx.addEventListener === 'function') tx.addEventListener('abort', () => noteQuota(tx.error));
      let index = null;
      try { index = store.index('lastAccessedAt'); } catch (err) { index = null; }
      const write = () => {
        try {
          store.put({ cacheKey, engine: engine || '', blob, sizeBytes, lastAccessedAt: Date.now() });
          // The first cached clip is what turns the studio into an offline player, so this is a
          // sensible moment to ask the browser to keep the cache (and the shelf) on the device.
          requestPersistentStorage();
          resolve(true);
        } catch (err) {
          noteQuota(err);
          resolve(false);
        }
      };
      if (!index) {
        write();
        return;
      }

      let totalSize = sizeBytes;
      const entries = [];
      const cursorReq = index.openCursor();

      cursorReq.onsuccess = (e) => {
        const cursor = e.target.result;
        if (cursor) {
          totalSize += cursor.value.sizeBytes || 0;
          entries.push({ key: cursor.primaryKey, size: cursor.value.sizeBytes || 0 });
          cursor.continue();
        } else {
          if (totalSize > AUDIO_CACHE_MAX_BYTES) {
            for (const entry of entries) {
              if (totalSize <= AUDIO_CACHE_TARGET_BYTES) break;
              store.delete(entry.key);
              totalSize -= entry.size;
            }
          }
          write();
        }
      };
      cursorReq.onerror = write;
    } catch (err) {
      noteQuota(err);
      resolve(false);
    }
  });
}

async function saveBookToShelf(title, pages, chapters = [], options = {}) {
  try {
    if (!dbInstance) await initIndexedDB();
    if (!dbInstance) return false;
    // The binary lives in its own store so shelf reads never touch it.
    if (options && options.originalPdf) {
      const pdfOk = await savePdfBinaryToDB(title, options.originalPdf);
      if (!pdfOk) {
        try { await deletePdfBinaryFromDB(title); } catch (e) { }
        return false;
      }
    }
    return await new Promise((resolve) => {
      const tx = dbInstance.transaction(["books"], "readwrite");
      if (typeof tx.addEventListener === 'function') {
        // Quota is only known once the write is attempted. Roll back the orphaned PDF binary on
        // failure so a half-written import never leaves a dead shelf entry behind.
        tx.addEventListener('abort', () => {
          reportStorageWriteError(tx.error);
          try { deletePdfBinaryFromDB(title); } catch (e) { }
          try { deleteBookFromShelfByTitle(title); } catch (e) { }
        });
        tx.addEventListener('error', (event) => {
          const err = event && event.target && event.target.error;
          reportStorageWriteError(err);
          try { deletePdfBinaryFromDB(title); } catch (e) { }
          try { deleteBookFromShelfByTitle(title); } catch (e) { }
        });
      }
      const store = tx.objectStore("books");
      const req = store.getAll();
      req.onsuccess = () => {
        const existing = (req.result || []).find(b => b.title === title);
        if (existing) {
          existing.pages = pages;
          existing.chapters = chapters;
          existing.updatedAt = Date.now();
          delete existing.originalPdf;
          if (options && options.originalPdf) existing.hasPdf = true;
          store.put(existing);
        } else {
          const bookDoc = {
            title,
            pages,
            chapters,
            currentPage: 0,
            currentSentenceIdx: 0,
            updatedAt: Date.now(),
            hasPdf: Boolean(options && options.originalPdf)
          };
          store.add(bookDoc);
        }
      };
      req.onerror = () => resolve(false);
      tx.oncomplete = () => { invalidateLibrarySearchIndex().catch(() => { }); resolve(true); };
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    });
  } catch (err) {
    console.warn("Storage warning:", err);
    reportStorageWriteError(err);
    try { await deletePdfBinaryFromDB(title); } catch (e) { }
    try { await deleteBookFromShelfByTitle(title); } catch (e) { }
    return false;
  }
}

async function savePdfBinaryToDB(title, buffer) {
  if (!title || !buffer) return false;
  return withIdbStore('pdf_binaries', 'readwrite', (store, tx, resolve) => {
    store.put({ title, buffer });
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => resolve(false);
    tx.onabort = () => resolve(false);
  }, false);
}

async function getPdfBinaryFromDB(title) {
  if (!title) return null;
  return withIdbStore('pdf_binaries', 'readonly', (store, _tx, resolve) => {
    const req = store.get(title);
    req.onsuccess = () => resolve((req.result && req.result.buffer) || null);
    req.onerror = () => resolve(null);
  }, null);
}

async function deletePdfBinaryFromDB(title) {
  if (!title) return false;
  return withIdbStore('pdf_binaries', 'readwrite', (store, tx, resolve) => {
    store.delete(title);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => resolve(false);
    tx.onabort = () => resolve(false);
  }, false);
}

// Show teaser access notice (for unauthenticated users)
function showTeaserAccessNotice() {
  const existing = document.getElementById('freemiumTeaserNotice');
  if (existing) existing.remove();

  const notice = document.createElement('div');
  notice.id = 'freemiumTeaserNotice';
  notice.style.cssText = `
    position: fixed;
    top: 4.5rem;
    left: 50%;
    transform: translateX(-50%);
    background: var(--panel-bg);
    border: 1px solid var(--accent);
    padding: 0.65rem 1.1rem;
    border-radius: 8px;
    z-index: 1000;
    max-width: 90vw;
    font-size: 0.85rem;
    color: var(--text-main);
    text-align: center;
    box-shadow: 0 4px 14px rgba(0,0,0,0.35);
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.75rem;
    flex-wrap: wrap;
  `;
  notice.innerHTML = `
    <div style="display: flex; align-items: center; justify-content: center; gap: 0.4rem;">
      <span>📖</span>
      <span>You're reading page 1 for free! Sign in to unlock chapters 2+</span>
    </div>
    <button id="teaserSignInBtn" type="button" style="padding: 0.4rem 0.8rem; background: var(--accent); color: #fff; border: none; border-radius: 6px; font-size: 0.8rem; font-weight: 600; cursor: pointer;">Sign In</button>
  `;
  notice.querySelector('#teaserSignInBtn').addEventListener('click', () => {
    notice.remove();
    openSignInDialog();
  });
  document.body.appendChild(notice);

  // Auto-remove after 6 seconds
  setTimeout(() => { if (notice.parentNode) notice.remove(); }, 6000);
}

// Show full access notice (for authenticated users)
function showFullAccessNotice() {
  showToast('✅ Full document access — all chapters available');
}

// --- BI-DIRECTIONAL SUPABASE CLOUD SYNC ---
async function syncBookmarkToCloud(bookTitle, page, sentenceIdx, snippet) {
  if (typeof ensureSupabaseClient === 'function') await ensureSupabaseClient();
  if (!supabaseClient) return;
  try {
    const { data: { session } } = await supabaseClient.auth.getSession();
    if (!session?.user) return;
    await supabaseClient.from('user_bookmarks').upsert({
      user_id: session.user.id,
      book_title: bookTitle,
      page,
      sentence_idx: sentenceIdx,
      snippet: snippet || '',
      created_at: new Date().toISOString()
    }, { onConflict: 'user_id,book_title,page,sentence_idx' });
  } catch (e) { }
}

// One local note as the row user_annotations stores. The unique key is book, page and sentence;
// the account id always comes from the session, never from the annotation itself.
function annotationCloudRow(ann, userId) {
  const updatedAt = Number(ann.updatedAt) || Date.now();
  return {
    user_id: userId,
    book_title: ann.bookTitle,
    page: Math.max(0, Math.floor(Number(ann.page) || 0)),
    sentence_idx: Math.max(0, Math.floor(Number(ann.sentenceIdx) || 0)),
    text: ann.quoteText || ann.text || '',
    type: ann.noteText ? 'note' : 'highlight',
    color: ann.color || 'amber',
    note_text: ann.noteText || '',
    created_at: typeof ann.createdAt === 'number' ? new Date(ann.createdAt).toISOString() : (ann.createdAt || new Date().toISOString()),
    updated_at: new Date(updatedAt).toISOString(),
    deleted_at: ann.deletedAt ? new Date(ann.deletedAt).toISOString() : null
  };
}

// A note written in the reader goes out on its own, so the common case stays a single request.
async function syncAnnotationToCloud(ann) {
  const result = await pushAnnotationsToCloud(ann ? [ann] : []);
  return result.ok;
}

async function getAllBooksFromShelf() {
  return withIdbStore('books', 'readonly', (store, _tx, resolve) => {
    const req = store.getAll();
    req.onsuccess = () => {
      const list = req.result || [];
      list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      resolve(list);
    };
    req.onerror = () => resolve([]);
  }, []);
}

async function deleteBookFromShelf(bookId, title = null) {
  if (title) deletePdfBinaryFromDB(title);
  return withIdbStore('books', 'readwrite', (store, tx, resolve) => {
    store.delete(bookId);
    tx.oncomplete = () => { invalidateLibrarySearchIndex().catch(() => { }); resolve(true); };
    tx.onerror = () => resolve(false);
    tx.onabort = () => resolve(false);
  }, false);
}

// Remove every shelf entry (and its orphaned PDF binary) for a title. Used to roll back a
// partially imported or failed-to-save document so My Shelf never shows a dead, unopenable book.
async function deleteBookFromShelfByTitle(title) {
  if (!title) return false;
  try { await deletePdfBinaryFromDB(title); } catch (e) { }
  return withIdbStore('books', 'readwrite', (store, tx, resolve) => {
    const req = store.getAll();
    req.onsuccess = () => {
      const books = Array.isArray(req.result) ? req.result : [];
      for (const book of books) {
        if (book && book.title === title) store.delete(book.id);
      }
    };
    tx.oncomplete = () => { invalidateLibrarySearchIndex().catch(() => { }); resolve(true); };
    tx.onerror = () => resolve(false);
    tx.onabort = () => resolve(false);
  }, false);
}

// Alias kept for callers/tests that name the rollback step differently.
const cleanupFailedDocumentImport = deleteBookFromShelfByTitle;
const rollbackPartialBookImport = deleteBookFromShelfByTitle;

// Put the sample on an empty shelf once. Requires the meta store to answer, so a test or browser
// with no working IndexedDB never receives a fake shelf entry.
async function seedSampleDocumentIfNeeded() {
  try {
    const removed = await metaRead(SAMPLE_REMOVED_KEY);
    if (!removed.ok || removed.value) return null;
    const books = await getAllBooksFromShelf();
    const existing = books.find((book) => book && book.title === SAMPLE_DOC_TITLE);
    if (existing) return existing;
    if (books.length > 0) return null;
    const saved = await saveBookToShelf(SAMPLE_DOC_TITLE, SAMPLE_DOC_PAGES, SAMPLE_DOC_CHAPTERS, {});
    if (!saved) return null;
    return {
      title: SAMPLE_DOC_TITLE,
      pages: SAMPLE_DOC_PAGES,
      chapters: SAMPLE_DOC_CHAPTERS,
      currentPage: 0,
      currentSentenceIdx: 0
    };
  } catch {
    return null;
  }
}

// One tap: open the sample and start word-by-word karaoke audio immediately.
async function openSampleNow() {
  const books = await getAllBooksFromShelf();
  let sample = books.find((book) => book && book.title === SAMPLE_DOC_TITLE) || null;
  if (!sample) {
    // An explicit tap may bring the sample back after deletion; it stays dismissed on later loads.
    await metaWrite(SAMPLE_REMOVED_KEY, false);
    await saveBookToShelf(SAMPLE_DOC_TITLE, SAMPLE_DOC_PAGES, SAMPLE_DOC_CHAPTERS, {});
    sample = (await getAllBooksFromShelf()).find((book) => book && book.title === SAMPLE_DOC_TITLE) || null;
  }
  const book = sample || {
    title: SAMPLE_DOC_TITLE,
    pages: SAMPLE_DOC_PAGES,
    chapters: SAMPLE_DOC_CHAPTERS,
    currentPage: 0,
    currentSentenceIdx: 0
  };
  await openShelfBook(book);
  currentPage = 0;
  currentSentenceIdx = 0;
  renderPage(0);
  isPlaying = true;
  if (activeEngine !== 'browser' && typeof unlockAudioForIOS === 'function') unlockAudioForIOS();
  playCurrentSentence();
}

// ==============================
// TWO-WAY PROGRESS SYNC
// ==============================
// user_books keeps the reader's place only: user_id, title, current_page, current_sentence and
// updated_at. Syncing therefore reunites your position in a book on every device that already has
// the file; the book text itself never leaves the device. Every cloud failure here is silent by
// design: reading has to keep working when the network or the session does not.

// Pure: per book title, decides whether this device or the account holds the newer position.
// `adopt` is what to write locally, `upload` is what to push. A title that exists only in the cloud
// is ignored on purpose: without its pages it cannot be opened, and the shelf reads pages.length.
function mergeCloudProgress(localBooks, cloudRows, now = Date.now()) {
  const local = Array.isArray(localBooks) ? localBooks : [];
  const cloud = Array.isArray(cloudRows) ? cloudRows : [];
  const cloudByTitle = new Map();
  for (const row of cloud) {
    if (row && typeof row.title === 'string') cloudByTitle.set(row.title, row);
  }

  const adopt = [];
  const upload = [];
  for (const book of local) {
    if (!book || typeof book.title !== 'string') continue;
    const row = cloudByTitle.get(book.title);
    const localUpdatedAt = Number(book.updatedAt) || 0;
    const cloudUpdatedAt = row ? Date.parse(row.updated_at) : NaN;

    // A page turn this device has not pushed yet is the reader's most recent action here, and its
    // timestamp came from a clock that cannot be compared with the server's. When the cloud still
    // holds the stamp this device last saw for the book, that row predates the save, so the save
    // wins without consulting clocks — otherwise a phone running slow would roll it back. A cloud
    // row written after that stamp is genuinely newer, and the timestamp comparison below decides.
    const unpushedSave = Boolean(book.pendingSync);
    const lastCloudStamp = Number(book.lastCloudStamp) || 0;
    const cloudPredatesOurSave = lastCloudStamp > 0 && Number.isFinite(cloudUpdatedAt) && cloudUpdatedAt <= lastCloudStamp;

    if (row && Number.isFinite(cloudUpdatedAt) && cloudUpdatedAt > localUpdatedAt && !(unpushedSave && cloudPredatesOurSave)) {
      adopt.push({
        title: book.title,
        currentPage: Math.max(0, Math.floor(Number(row.current_page) || 0)),
        currentSentenceIdx: Math.max(0, Math.floor(Number(row.current_sentence) || 0)),
        updatedAt: cloudUpdatedAt
      });
      continue;
    }

    // No cloud row, an unreadable timestamp, or a tie: this device is authoritative. Its own
    // updatedAt travels with the row, so a push never claims to be newer than it really is.
    upload.push({
      title: book.title,
      current_page: Math.max(0, Math.floor(Number(book.currentPage) || 0)),
      current_sentence: Math.max(0, Math.floor(Number(book.currentSentenceIdx) || 0)),
      updated_at: new Date(localUpdatedAt || now).toISOString()
    });
  }
  return { adopt, upload };
}

async function pullCloudProgress(client, userId) {
  if (!client || !userId) return [];
  try {
    const { data, error } = await client
      .from('user_books')
      .select('title, current_page, current_sentence, updated_at')
      .eq('user_id', userId);
    if (error) {
      console.warn('Progress pull failed:', error.message || error);
      return [];
    }
    return Array.isArray(data) ? data : [];
  } catch (err) {
    console.warn('Progress pull failed:', err);
    return [];
  }
}

// Pushes rows and hands back the server's view of them. `stamped` is what the database stored in
// updated_at — which the user_books trigger sets from the server clock, so two devices compare one
// authority instead of their own clocks. Without that migration installed the returned value is
// just the timestamp this client sent, and nothing changes.
async function pushLocalProgressToCloud(client, userId, rows, options) {
  options = options || {};
  if (!client || !userId || !Array.isArray(rows) || rows.length === 0) return { ok: false, stamped: [] };
  try {
    const { data, error } = await client
      .from('user_books')
      .upsert(rows.map((row) => ({ ...row, user_id: userId })), { onConflict: 'user_id,title' })
      .select('title, updated_at');
    if (error) {
      console.warn('Progress push failed:', error.message || error);
      const result = { ok: false, stamped: [] };
      if (options && options.includeError) result.error = error;
      return result;
    }
    return { ok: true, stamped: Array.isArray(data) ? data : [] };
  } catch (err) {
    console.warn('Progress push failed:', err);
    const result = { ok: false, stamped: [] };
    if (options && options.includeError) result.error = err;
    return result;
  }
}

// Removing a book is a local action, but its cloud row has to follow it: otherwise the row outlives
// the file and the next pull treats the deleted book as "read on another device".
async function deleteCloudProgress(client, userId, title) {
  if (!client || !userId || !title) return false;
  try {
    const { error } = await client
      .from('user_books')
      .delete()
      .eq('user_id', userId)
      .eq('title', title);
    if (error) {
      console.warn('Progress delete failed:', error.message || error);
      return false;
    }
    return true;
  } catch (err) {
    return false;
  }
}

// Looks up who is signed in before deleting, so callers never have to await auth themselves.
async function removeCloudProgressForBook(title) {
  if (typeof ensureSupabaseClient === 'function') await ensureSupabaseClient();
  if (!supabaseClient || !title) return false;
  try {
    const user = await getSignedInUser();
    if (!user || !user.id) return false;
    return await deleteCloudProgress(supabaseClient, user.id, title);
  } catch (err) {
    return false;
  }
}

// Applies every adopted position in one transaction and resolves how many books moved.
async function applyCloudProgressToDB(records) {
  if (!Array.isArray(records) || records.length === 0) return 0;
  if (!dbInstance) await initIndexedDB();
  if (!dbInstance) return 0;
  const byTitle = new Map();
  for (const record of records) {
    if (record && typeof record.title === 'string') byTitle.set(record.title, record);
  }
  return new Promise((resolve) => {
    try {
      const tx = dbInstance.transaction(["books"], "readwrite");
      const store = tx.objectStore("books");
      const req = store.getAll();
      req.onsuccess = () => {
        let applied = 0;
        for (const book of req.result || []) {
          const record = byTitle.get(book.title);
          if (!record) continue;
          book.currentPage = record.currentPage;
          book.currentSentenceIdx = record.currentSentenceIdx;
          // Keep the cloud timestamp. Stamping "now" would make this device look newer on every
          // launch and overwrite the other device's real progress.
          book.updatedAt = record.updatedAt;
          // Remember what the cloud holds, so a later local save can prove it is newer.
          book.lastCloudStamp = record.updatedAt;
          // The account's position supersedes whatever this device still owed for the book.
          book.pendingSync = false;
          store.put(book);
          applied += 1;
        }
        resolve(applied);
      };
      req.onerror = () => resolve(0);
    } catch (err) {
      resolve(0);
    }
  });
}

async function restoreProgressFromCloud() {
  if (typeof ensureSupabaseClient === 'function') await ensureSupabaseClient();
  if (!supabaseClient) return { adopted: 0, uploaded: 0 };
  try {
    const user = await getSignedInUser();
    if (!user || !user.id) return { adopted: 0, uploaded: 0 };
    const localBooks = await getAllBooksFromShelf();
    if (!localBooks.length) return { adopted: 0, uploaded: 0 };

    const rows = await pullCloudProgress(supabaseClient, user.id);
    const plan = mergeCloudProgress(localBooks, rows);

    const adopted = await applyCloudProgressToDB(plan.adopt);
    const push = plan.upload.length > 0
      ? await pushLocalProgressToCloud(supabaseClient, user.id, plan.upload, { includeError: true })
      : { ok: true, stamped: [] };

    // Uploads made here are confirmed too, so anything they covered stops being owed.
    if (push.ok) {
      await clearPendingProgress(plan.upload, push.stamped);
      reportProgressSync({ pulled: adopted, pushed: plan.upload.length, pending: 0, error: '' });
    } else {
      const message = String((push.error && push.error.message) || push.error || 'Progress sync failed');
      reportProgressSync({ pulled: adopted, pushed: 0, pending: plan.upload.length, error: message });
      if (/migration|constraint|foreign key/i.test(message)) announceSyncFailure('Progress sync paused (' + message + ').');
    }
    return { adopted, uploaded: push.ok ? plan.upload.length : 0 };
  } catch (err) {
    console.warn('Progress sync skipped:', err);
    reportProgressSync({ pulled: 0, pushed: 0, pending: 0, error: String(err && err.message ? err.message : err) });
    return { adopted: 0, uploaded: 0 };
  }
}

// ==============================
// OFFLINE WRITE QUEUE
// ==============================
// Reading happens offline: on a plane, in the underground, or while the browser has not refreshed
// a session yet. A position written then is owed to the cloud rather than lost. Every local save
// marks the book pendingSync; only a confirmed upsert clears it, so a failure is retried later
// instead of silently dropping the reader's place.

// Pure: the cloud rows this device still owes, with the same clamping the merge applies so a
// corrupt local position can never be pushed as a negative page.
function selectPendingProgress(books) {
  const rows = [];
  for (const book of Array.isArray(books) ? books : []) {
    if (!book || typeof book.title !== 'string' || !book.pendingSync) continue;
    rows.push({
      title: book.title,
      current_page: Math.max(0, Math.floor(Number(book.currentPage) || 0)),
      current_sentence: Math.max(0, Math.floor(Number(book.currentSentenceIdx) || 0)),
      updated_at: new Date(Number(book.updatedAt) || Date.now()).toISOString()
    });
  }
  return rows;
}

// Pure: which pushed rows may have their flag cleared. A save that landed while the push was in
// flight carries a newer updatedAt than the row that was sent, so it still owes the cloud.
function settlePendingRows(pushed, books) {
  const byTitle = new Map();
  for (const book of Array.isArray(books) ? books : []) {
    if (book && typeof book.title === 'string') byTitle.set(book.title, book);
  }
  const settled = [];
  for (const row of Array.isArray(pushed) ? pushed : []) {
    if (!row || typeof row.title !== 'string') continue;
    const book = byTitle.get(row.title);
    if (!book || !book.pendingSync) continue;
    const pushedAt = Date.parse(row.updated_at);
    if (!Number.isFinite(pushedAt)) continue;
    if ((Number(book.updatedAt) || 0) > pushedAt) continue;
    settled.push(row.title);
  }
  return settled;
}

// Clears the flag only for rows the server confirmed and only where no newer save has landed, and
// stores the timestamp the server returned for them. One read and one transaction on purpose: this
// runs on page turns that reach the cloud, so it cannot afford more than the write that precedes it.
async function clearPendingProgress(rows, stamped = []) {
  if (!Array.isArray(rows) || rows.length === 0) return 0;
  if (!dbInstance) await initIndexedDB();
  if (!dbInstance) return 0;
  const serverTimes = new Map();
  for (const row of Array.isArray(stamped) ? stamped : []) {
    if (!row || typeof row.title !== 'string') continue;
    const at = Date.parse(row.updated_at);
    if (Number.isFinite(at)) serverTimes.set(row.title, at);
  }
  return new Promise((resolve) => {
    try {
      const tx = dbInstance.transaction(["books"], "readwrite");
      const store = tx.objectStore("books");
      const req = store.getAll();
      req.onsuccess = () => {
        const books = req.result || [];
        const titles = new Set(settlePendingRows(rows, books));
        let changed = 0;
        for (const book of books) {
          let touched = false;
          // Record the stamp the cloud now holds for this book even when the push settled nothing:
          // that value is what later proves a cloud row predates a newer local save.
          if (serverTimes.has(book.title)) {
            const at = serverTimes.get(book.title);
            if (at !== book.lastCloudStamp) {
              book.lastCloudStamp = at;
              touched = true;
            }
          }
          if (titles.has(book.title) && book.pendingSync) {
            book.pendingSync = false;
            // Only a settled row takes the server's clock. A save that landed while this push was
            // in flight keeps its own newer timestamp until its own push is confirmed.
            if (serverTimes.has(book.title)) book.updatedAt = serverTimes.get(book.title);
            touched = true;
          }
          if (!touched) continue;
          store.put(book);
          changed += 1;
        }
        resolve(changed);
      };
      req.onerror = () => resolve(0);
    } catch (err) {
      resolve(0);
    }
  });
}

// Retries everything this device still owes. Safe to call at any time: signed out or offline it
// leaves the flags alone for the next attempt and never throws into the reader.
async function flushPendingProgress() {
  if (typeof ensureSupabaseClient === 'function') await ensureSupabaseClient();
  if (!supabaseClient) return 0;
  try {
    const user = await getSignedInUser();
    if (!user || !user.id) return 0;
    const rows = selectPendingProgress(await getAllBooksFromShelf());
    if (!rows.length) return 0;
    const push = await pushLocalProgressToCloud(supabaseClient, user.id, rows, { includeError: true });
    if (!push.ok) {
      const message = String((push.error && push.error.message) || push.error || 'Progress sync failed');
      reportProgressSync({ pulled: 0, pushed: 0, pending: rows.length, error: message });
    }
    if (!push.ok) return 0;
    await clearPendingProgress(rows, push.stamped);
    reportProgressSync({ pulled: 0, pushed: rows.length, pending: 0, error: '' });
    return rows.length;
  } catch (err) {
    reportProgressSync({ pulled: 0, pushed: 0, pending: 0, error: String(err && err.message ? err.message : err) });
    return 0;
  }
}

// ==============================
// BOOKMARK SYNC
// ==============================
// Bookmarks used to be device-only, so signing in on a second phone brought reading positions and
// nothing to jump to. Unlike progress there is no queue here: the pull comes first, and the rows it
// returns are the account's own record of the last confirmed push, so only the local bookmarks the
// account does not already hold are sent. That keeps a trigger with nothing new off the network
// without a second queue, and survives a reload or a fresh device that has no local bookkeeping.
// Deletion propagates from the device that deletes; a bookmark deleted elsewhere can come back from
// another device's copy. The snippet — the quoted sentence — is sent too, which the bookmarks modal
// states outright.

// Pure: one user_bookmarks row as the shape the local store uses. Null for anything unreadable.
function bookmarkFromCloudRow(row) {
  if (!row || typeof row.book_title !== 'string') return null;
  const createdAt = Date.parse(row.created_at);
  return {
    bookTitle: row.book_title,
    page: Math.max(0, Math.floor(Number(row.page) || 0)),
    sentenceIdx: Math.max(0, Math.floor(Number(row.sentence_idx) || 0)),
    snippet: String(row.snippet == null ? '' : row.snippet),
    createdAt: Number.isFinite(createdAt) ? createdAt : Date.now()
  };
}

function bookmarksFromCloudRows(rows) {
  const marks = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const mark = bookmarkFromCloudRow(row);
    if (mark) marks.push(mark);
  }
  return marks;
}

// Pure: which pulled bookmarks this device does not have. Identity is the coordinates, the same key
// the table is unique on, so a snippet that differs from the local copy cannot create a duplicate.
function selectMissingBookmarks(local, incoming) {
  const seen = new Set();
  for (const mark of Array.isArray(local) ? local : []) {
    if (mark && typeof mark.bookTitle === 'string') {
      seen.add([mark.bookTitle, Number(mark.page) || 0, Number(mark.sentenceIdx) || 0].join('\u0000'));
    }
  }
  const missing = [];
  for (const mark of Array.isArray(incoming) ? incoming : []) {
    if (!mark || typeof mark.bookTitle !== 'string') continue;
    const key = [mark.bookTitle, Number(mark.page) || 0, Number(mark.sentenceIdx) || 0].join('\u0000');
    if (seen.has(key)) continue;
    seen.add(key);
    missing.push(mark);
  }
  return missing;
}

// Pure: the local bookmarks the account does not hold yet, as cloud rows. `cloudRows` are the marks
// the pull just returned, so this is the diff against the last confirmed push. Identity is the
// coordinates — the same key the table is unique on — so a cloud copy with a different quote is not
// pushed again, and repeated duplicates from a merge collapse to one row.
function selectBookmarksToPush(local, cloudRows) {
  const known = new Set();
  for (const mark of Array.isArray(cloudRows) ? cloudRows : []) {
    if (!mark || typeof mark.bookTitle !== 'string') continue;
    known.add([mark.bookTitle, Number(mark.page) || 0, Number(mark.sentenceIdx) || 0].join('\u0000'));
  }
  const rows = [];
  const queued = new Set();
  for (const mark of Array.isArray(local) ? local : []) {
    if (!mark || typeof mark.bookTitle !== 'string' || mark.conflictOf) continue;
    const page = Math.max(0, Math.floor(Number(mark.page) || 0));
    const sentenceIdx = Math.max(0, Math.floor(Number(mark.sentenceIdx) || 0));
    const key = [mark.bookTitle, page, sentenceIdx].join('\u0000');
    if (known.has(key) || queued.has(key)) continue;
    queued.add(key);
    rows.push({
      book_title: mark.bookTitle,
      page,
      sentence_idx: sentenceIdx,
      snippet: String(mark.snippet == null ? '' : mark.snippet),
      created_at: new Date(Number(mark.createdAt) || Date.now()).toISOString()
    });
  }
  return rows;
}

async function pullCloudBookmarks(client, userId) {
  if (!client || !userId) return [];
  try {
    const { data, error } = await client
      .from('user_bookmarks')
      .select('book_title, page, sentence_idx, snippet, created_at')
      .eq('user_id', userId);
    if (error) {
      console.warn('Bookmark pull failed:', error.message || error);
      return [];
    }
    return Array.isArray(data) ? data : [];
  } catch (err) {
    console.warn('Bookmark pull failed:', err);
    return [];
  }
}

async function pushBookmarksToCloud(client, userId, rows) {
  if (!client || !userId || !Array.isArray(rows) || rows.length === 0) return false;
  try {
    const { error } = await client
      .from('user_bookmarks')
      .upsert(rows.map((row) => ({ ...row, user_id: userId })), {
        onConflict: 'user_id,book_title,page,sentence_idx'
      });
    if (error) {
      console.warn('Bookmark push failed:', error.message || error);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('Bookmark push failed:', err);
    return false;
  }
}

async function deleteCloudBookmark(client, userId, mark) {
  if (!client || !userId || !mark || typeof mark.bookTitle !== 'string') return false;
  try {
    const { error } = await client.from('user_bookmarks').delete().match({
      user_id: userId,
      book_title: mark.bookTitle,
      page: Math.max(0, Math.floor(Number(mark.page) || 0)),
      sentence_idx: Math.max(0, Math.floor(Number(mark.sentenceIdx) || 0))
    });
    if (error) {
      console.warn('Bookmark delete failed:', error.message || error);
      return false;
    }
    return true;
  } catch (err) {
    return false;
  }
}

// Looks up who is signed in before deleting, so the modal never has to await auth itself.
async function removeCloudBookmarkForLocal(mark) {
  if (typeof ensureSupabaseClient === 'function') await ensureSupabaseClient();
  if (!supabaseClient || !mark) return false;
  try {
    const user = await getSignedInUser();
    if (!user || !user.id) return false;
    return await deleteCloudBookmark(supabaseClient, user.id, mark);
  } catch (err) {
    return false;
  }
}

// Pull first, adopt anything this device is missing, then push what the account still lacks. Never
// throws: a missing table, a dead network or a signed-out session all mean "try again later".
async function syncBookmarksFromCloud() {
  if (typeof ensureSupabaseClient === 'function') await ensureSupabaseClient();
  if (!supabaseClient) return { added: 0, pushed: 0 };
  try {
    const user = await getSignedInUser();
    if (!user || !user.id) return { added: 0, pushed: 0 };

    setSyncOwner(user.id);
    const incoming = bookmarksFromCloudRows(await pullCloudBookmarks(supabaseClient, user.id));
    for (const mark of incoming) mark.ownerId = user.id;
    const local = await getBookmarksFromDB();

    // When the same bookmark exists on both sides but the quoted snippet differs, keep the local
    // snippet and store the account's version as a conflict copy so the user can choose.
    for (const cloudMark of incoming) {
      const key = [cloudMark.bookTitle, Number(cloudMark.page) || 0, Number(cloudMark.sentenceIdx) || 0].join('\u0000');
      const localMark = local.find((m) => !m.conflictOf && [m.bookTitle, Number(m.page) || 0, Number(m.sentenceIdx) || 0].join('\u0000') === key);
      if (localMark && String(localMark.snippet || '') !== String(cloudMark.snippet || '')) {
        const already = local.some((m) => m.conflictOf === key && String(m.snippet || '') === String(cloudMark.snippet || ''));
        if (!already) {
          await saveBookmarkConflictToDB(cloudMark.bookTitle, cloudMark.page, cloudMark.sentenceIdx, cloudMark.snippet, key, 'account');
        }
      }
    }

    const missing = selectMissingBookmarks(local, incoming);
    if (missing.length) await writeRecords("bookmarks", missing);

    // Push only what this device has and the account does not, so one device's new bookmarks reach
    // the account on the same pass that brought the other device's in, and a trigger that follows a
    // confirmed push sends nothing. A failed pull leaves the set empty and repeats the upsert, which
    // the unique index makes safe.
    const rows = selectBookmarksToPush(local, incoming);
    const pushed = rows.length > 0 && await pushBookmarksToCloud(supabaseClient, user.id, rows);
    return { added: missing.length, pushed: pushed ? rows.length : 0 };
  } catch (err) {
    console.warn('Bookmark sync skipped:', err);
    return { added: 0, pushed: 0 };
  }
}

// ==============================
// DURABLE STORAGE + BACKUP
// ==============================
// The shelf is the only copy of the reader's library: IndexedDB can be evicted under disk pressure,
// and clearing site data wipes it. Ask for persistent storage, and let people take a real backup.

// Chromium grants this silently for an installed app; Safari may not implement it at all. Either
// way it is best-effort: a refusal only means the browser is still free to evict. Asked once per
// page load, because the browser remembers its own answer.
let storagePersistSettled = false;
// null = not known yet, true = the browser promised to keep the shelf, false = it may evict it.
let storagePersistedState = null;

async function requestPersistentStorage() {
  if (storagePersistSettled) return storagePersistedState === true;
  try {
    if (!navigator.storage || typeof navigator.storage.persist !== 'function') {
      storagePersistSettled = true;
      return false;
    }
    const persisted = Boolean(await navigator.storage.persist());
    storagePersistedState = persisted;
    storagePersistSettled = true;
    return persisted;
  } catch (err) {
    return false;
  }
}

// A full device is the one storage failure a reader can fix, so it always gets a sentence telling
// them how. Everything else stays in the console.
const STORAGE_FULL_MESSAGE = 'This device is full, so Marginalia could not save that. Delete a book from My Shelf or free some space, then try again — nothing already saved was lost.';

function isQuotaExceededError(err) {
  if (!err) return false;
  return err.name === 'QuotaExceededError'
    || err.name === 'NS_ERROR_DOM_QUOTA_REACHED'
    || err.code === 22
    || err.code === 1014;
}

let lastStorageFullNoticeAt = 0;

// Returns true when the failure was a full disk. The toast is throttled so a restore that fails
// across several stores (and the sync that follows it) does not stack four identical messages.
function reportStorageWriteError(err) {
  if (!isQuotaExceededError(err)) return false;
  console.warn('Local storage is full:', err);
  const now = Date.now();
  if (now - lastStorageFullNoticeAt >= 8000) {
    lastStorageFullNoticeAt = now;
    try { showToast(STORAGE_FULL_MESSAGE); } catch { }
    try { reportStorageUsage(); } catch { }
  }
  return true;
}

function formatBytes(bytes) {
  const mb = Number(bytes) / (1024 * 1024);
  if (!Number.isFinite(mb) || mb <= 0) return '0 MB';
  if (mb >= 1024) return (mb / 1024).toFixed(1) + ' GB';
  return (mb >= 10 ? Math.round(mb) : mb.toFixed(1)) + ' MB';
}

// Pure: the one line under My Shelf that says how much room is left and whether the browser has
// promised to keep it. Split out so the wording can be tested without a browser.
function describeStorageUsage(estimate) {
  const { usage, quota, persisted } = estimate || {};
  const parts = [];
  const usedBytes = Number(usage);
  const quotaBytes = Number(quota);
  if (Number.isFinite(usedBytes) && usedBytes > 0) {
    if (Number.isFinite(quotaBytes) && quotaBytes > 0) {
      parts.push('Using ' + formatBytes(usedBytes) + ' of the ' + formatBytes(quotaBytes) + ' this browser allows Marginalia.');
      if (usedBytes / quotaBytes >= 0.8) parts.push('Almost full — delete a book or export a backup.');
    } else {
      parts.push('Using ' + formatBytes(usedBytes) + ' of device storage.');
    }
  }
  if (persisted === true) parts.push('This browser will not clear the shelf on its own.');
  else if (persisted === false) parts.push('The browser may clear this data if the device runs low on space — keep a backup.');
  return parts.join(' ');
}

async function reportStorageUsage() {
  try {
    const note = typeof document !== 'undefined' ? document.getElementById('shelfStorageNote') : null;
    if (!note) return;
    let usage = 0;
    let quota = 0;
    if (navigator.storage && typeof navigator.storage.estimate === 'function') {
      const estimate = (await navigator.storage.estimate()) || {};
      usage = Number(estimate.usage);
      quota = Number(estimate.quota);
    }
    if (storagePersistedState === null && navigator.storage && typeof navigator.storage.persisted === 'function') {
      try { storagePersistedState = Boolean(await navigator.storage.persisted()); } catch { }
    }
    note.textContent = describeStorageUsage({ usage, quota, persisted: storagePersistedState });
  } catch (err) {
    // Reporting is best-effort: a browser without the Storage API simply shows nothing.
  }
}

// What stays on this device and what follows the account, in one place so the shelf and the bookmark
// list can never tell the reader two different stories.
function storageScopeLabels(signedIn) {
  if (signedIn) {
    return {
      shelf: 'Books and files stay on this device. Your reading position, bookmarks and notes sync with your account.',
      bookmarks: 'Bookmarks and their quoted sentences sync with your account, so they follow you to your other devices. Your books stay on this device.',
      bookmarkBadge: 'Synced'
    };
  }
  return {
    shelf: 'Everything in My Shelf stays on this device and never leaves it. Sign in to sync your reading position, bookmarks and notes.',
    bookmarks: 'Bookmarks are saved on this device only. Sign in to sync them with your account.',
    bookmarkBadge: 'Device only'
  };
}

function applyStorageScopeLabels() {
  const labels = storageScopeLabels(Boolean(activeSyncOwnerId));
  const shelfNote = document.getElementById('shelfSyncNote');
  if (shelfNote) shelfNote.textContent = labels.shelf;
  const marksNote = document.getElementById('bookmarksScopeNote');
  if (marksNote) marksNote.textContent = labels.bookmarks;
  const marksBadge = document.getElementById('bookmarksScopeBadge');
  if (marksBadge) marksBadge.textContent = labels.bookmarkBadge;
}

// Pure: the exact file contents. IndexedDB ids are dropped because they are per-device counters;
// books are matched by title and bookmarks by content when the file is restored.
function buildBackupPayload(books, bookmarks, exportedAt, extras) {
  const extraData = extras || {};
  const cleanBooks = (Array.isArray(books) ? books : []).map((book) => ({
    title: String(book && book.title != null ? book.title : ''),
    pages: Array.isArray(book && book.pages) ? book.pages : [],
    chapters: Array.isArray(book && book.chapters) ? book.chapters : [],
    currentPage: Math.max(0, Math.floor(Number(book && book.currentPage) || 0)),
    currentSentenceIdx: Math.max(0, Math.floor(Number(book && book.currentSentenceIdx) || 0)),
    updatedAt: Number(book && book.updatedAt) || 0
  }));
  const cleanBookmarks = (Array.isArray(bookmarks) ? bookmarks : []).map((mark) => ({
    bookTitle: String(mark && mark.bookTitle != null ? mark.bookTitle : ''),
    page: Math.max(0, Math.floor(Number(mark && mark.page) || 0)),
    sentenceIdx: Math.max(0, Math.floor(Number(mark && mark.sentenceIdx) || 0)),
    snippet: String(mark && mark.snippet != null ? mark.snippet : ''),
    createdAt: Number(mark && mark.createdAt) || 0
  }));
  const cleanAnnotations = (Array.isArray(extraData.annotations) ? extraData.annotations : []).map((ann) => ({
    bookTitle: String(ann && ann.bookTitle != null ? ann.bookTitle : ''),
    page: Math.max(0, Math.floor(Number(ann && ann.page) || 0)),
    sentenceIdx: Math.max(0, Math.floor(Number(ann && ann.sentenceIdx) || 0)),
    quoteText: String(ann && ann.quoteText != null ? ann.quoteText : ''),
    noteText: String(ann && ann.noteText != null ? ann.noteText : ''),
    color: String(ann && ann.color != null ? ann.color : 'amber'),
    createdAt: Number(ann && ann.createdAt) || 0,
    updatedAt: Number(ann && ann.updatedAt) || 0
  }));
  const cleanVocabulary = (Array.isArray(extraData.vocabulary) ? extraData.vocabulary : []).map((card) => ({
    word: String(card && card.word != null ? card.word : ''),
    partOfSpeech: String(card && card.partOfSpeech != null ? card.partOfSpeech : ''),
    definition: String(card && card.definition != null ? card.definition : ''),
    bookTitle: String(card && card.bookTitle != null ? card.bookTitle : ''),
    context: String(card && card.context != null ? card.context : ''),
    createdAt: Number(card && card.createdAt) || 0,
    updatedAt: Number(card && card.updatedAt) || 0
  }));
  const cleanReadingInsights = extraData.readingInsights && typeof extraData.readingInsights === 'object'
    ? {
        days: extraData.readingInsights.days && typeof extraData.readingInsights.days === 'object' ? extraData.readingInsights.days : {},
        completed: Number(extraData.readingInsights.completed) || 0,
        completedTitles: Array.isArray(extraData.readingInsights.completedTitles) ? extraData.readingInsights.completedTitles : []
      }
    : null;
  return {
    format: 'marginalia-backup',
    version: 3,
    exportedAt: typeof exportedAt === 'string' ? exportedAt : '',
    books: cleanBooks,
    bookmarks: cleanBookmarks,
    annotations: cleanAnnotations,
    vocabulary: cleanVocabulary,
    readingInsights: cleanReadingInsights,
    readingGoal: Number.isFinite(Number(extraData.readingGoal)) && Number(extraData.readingGoal) > 0 ? Number(extraData.readingGoal) : null
  };
}

// Pure: strict on purpose. A bad file must be refused outright, never half-merged.
function parseBackupPayload(text) {
  if (typeof text !== 'string' || !text.trim()) {
    return { ok: false, error: 'That file is empty.' };
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    return { ok: false, error: 'That file is not a Marginalia backup.' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'That file is not a Marginalia backup.' };
  }
  if (parsed.format !== 'marginalia-backup') {
    return { ok: false, error: 'That file is not a Marginalia backup.' };
  }
  if (parsed.version !== 1 && parsed.version !== 2 && parsed.version !== 3) {
    return { ok: false, error: 'That backup came from a different version of Marginalia.' };
  }
  if (!Array.isArray(parsed.books) || !Array.isArray(parsed.bookmarks)) {
    return { ok: false, error: 'That backup is missing its book list.' };
  }
  // v1 files predate notes and vocabulary, so they restore with both lists empty.
  if ((parsed.version === 2 || parsed.version === 3) && (!Array.isArray(parsed.annotations) || !Array.isArray(parsed.vocabulary))) {
    return { ok: false, error: 'That backup is missing its notes or vocabulary list.' };
  }
  return {
    ok: true,
    payload: {
      ...parsed,
      annotations: Array.isArray(parsed.annotations) ? parsed.annotations : [],
      vocabulary: Array.isArray(parsed.vocabulary) ? parsed.vocabulary : [],
      readingInsights: parsed.readingInsights && typeof parsed.readingInsights === 'object' ? parsed.readingInsights : null,
      readingGoal: Number.isFinite(Number(parsed.readingGoal)) && Number(parsed.readingGoal) > 0 ? Number(parsed.readingGoal) : null
    }
  };
}

// Pure: newest position wins per title, a book only on this device is kept, and a replaced book
// keeps its local id so the write updates that record instead of adding a second copy.
function mergeShelfRecords(existing, incoming) {
  const byTitle = new Map();
  for (const book of Array.isArray(existing) ? existing : []) {
    if (book && typeof book.title === 'string') byTitle.set(book.title, book);
  }
  let added = 0;
  let updated = 0;
  for (const book of Array.isArray(incoming) ? incoming : []) {
    if (!book || typeof book.title !== 'string') continue;
    const current = byTitle.get(book.title);
    if (!current) {
      byTitle.set(book.title, book);
      added += 1;
      continue;
    }
    if ((Number(book.updatedAt) || 0) > (Number(current.updatedAt) || 0)) {
      byTitle.set(book.title, { ...book, id: current.id });
      updated += 1;
    }
  }
  return { books: Array.from(byTitle.values()), added, updated };
}

// Pure: same bookmark in the file and on the device is kept once.
function mergeBookmarks(existing, incoming) {
  const seen = new Set();
  const merged = [];
  const add = (mark) => {
    if (!mark) return;
    const key = [mark.bookTitle, mark.page, mark.sentenceIdx, mark.snippet].join('\u0000');
    if (seen.has(key)) return;
    seen.add(key);
    merged.push(mark);
  };
  for (const mark of Array.isArray(existing) ? existing : []) add(mark);
  for (const mark of Array.isArray(incoming) ? incoming : []) add(mark);
  return merged;
}

// Pure: a note is identified the same way the cloud table is (book, page, sentence), so the same
// highlight restored twice stays one entry and adding note text updates it instead of duplicating it.
// The newer copy wins but keeps the device id.
function mergeAnnotations(existing, incoming) {
  const keyOf = (ann) => [
    String(ann && ann.bookTitle != null ? ann.bookTitle : ''),
    Math.max(0, Math.floor(Number(ann && ann.page) || 0)),
    Math.max(0, Math.floor(Number(ann && ann.sentenceIdx) || 0))
  ].join('\u0000');
  const byKey = new Map();
  for (const ann of Array.isArray(existing) ? existing : []) {
    if (ann && !ann.conflictOf) byKey.set(keyOf(ann), ann);
  }
  for (const ann of Array.isArray(incoming) ? incoming : []) {
    if (!ann || ann.conflictOf) continue;
    const key = keyOf(ann);
    const current = byKey.get(key);
    if (!current) {
      byKey.set(key, ann);
      continue;
    }
    const incomingTime = Number(ann.updatedAt || ann.createdAt) || 0;
    const currentTime = Number(current.updatedAt || current.createdAt) || 0;
    if (incomingTime > currentTime) byKey.set(key, { ...ann, id: current.id });
  }
  return Array.from(byKey.values());
}

// Pure: vocabulary is one card per word, case-insensitively; the newest edit wins.
function mergeVocabulary(existing, incoming) {
  const byWord = new Map();
  for (const card of Array.isArray(existing) ? existing : []) {
    if (card && card.word) byWord.set(String(card.word).toLowerCase(), card);
  }
  for (const card of Array.isArray(incoming) ? incoming : []) {
    if (!card || !card.word) continue;
    const word = String(card.word).toLowerCase();
    const current = byWord.get(word);
    if (!current) {
      byWord.set(word, card);
      continue;
    }
    const incomingTime = Number(card.updatedAt || card.createdAt) || 0;
    const currentTime = Number(current.updatedAt || current.createdAt) || 0;
    if (incomingTime > currentTime) byWord.set(word, { ...card, id: current.id });
  }
  return Array.from(byWord.values());
}

// Pure: reading insights merge by day, taking the larger minute/page count, and union completed titles.
function mergeReadingInsights(existing, incoming) {
  const base = existing && typeof existing === 'object' ? existing : { days: {}, completed: 0, completedTitles: [] };
  const result = {
    days: { ...(base.days || {}) },
    completed: Number(base.completed) || 0,
    completedTitles: Array.isArray(base.completedTitles) ? base.completedTitles.slice() : []
  };
  if (!incoming || typeof incoming !== 'object') return result;
  const inDays = incoming.days && typeof incoming.days === 'object' ? incoming.days : {};
  for (const [key, val] of Object.entries(inDays)) {
    const cur = result.days[key] || { minutes: 0, pages: 0 };
    result.days[key] = {
      minutes: Math.max(Number(cur.minutes) || 0, Number(val && val.minutes) || 0),
      pages: Math.max(Number(cur.pages) || 0, Number(val && val.pages) || 0)
    };
  }
  const inTitles = Array.isArray(incoming.completedTitles) ? incoming.completedTitles : [];
  for (const title of inTitles) {
    if (typeof title === 'string' && !result.completedTitles.includes(title)) result.completedTitles.push(title);
  }
  result.completed = Math.max(result.completed, Number(incoming.completed) || 0, result.completedTitles.length);
  return result;
}

async function writeRecords(storeName, records) {
  if (!dbInstance) await initIndexedDB();
  if (!dbInstance) return false;
  return new Promise((resolve) => {
    try {
      const tx = dbInstance.transaction([storeName], "readwrite");
      if (typeof tx.addEventListener === 'function') {
        // A restore can be bigger than the free space left; the transaction aborts as a whole, so
        // nothing is half-written and the reader is told to free up room instead.
        tx.addEventListener('abort', () => reportStorageWriteError(tx.error));
        tx.addEventListener('error', (event) => reportStorageWriteError(event && event.target && event.target.error));
      }
      const store = tx.objectStore(storeName);
      for (const record of records || []) {
        const copy = { ...record };
        if (copy.id == null) delete copy.id;
        store.put(copy);
      }
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch (err) {
      reportStorageWriteError(err);
      resolve(false);
    }
  });
}

async function exportLibraryBackup() {
  try {
    const books = await getAllBooksFromShelf();
    const bookmarks = await getBookmarksFromDB();
    // Conflict copies are a device-local alternate version; a backup keeps the version that won.
    const annotations = (await getAnnotationsFromDB()).filter((ann) => !ann.conflictOf);
    const vocabulary = await getVocabFromDB();
    if (!books.length && !bookmarks.length && !annotations.length && !vocabulary.length) {
      showToast('There is nothing on your shelf to back up yet.');
      return;
    }
    const payload = buildBackupPayload(books, bookmarks, new Date().toISOString(), { annotations, vocabulary, readingInsights: loadReadingInsights(), readingGoal: getReadingGoal() });
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'marginalia-backup-' + payload.exportedAt.slice(0, 10) + '.json';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    showToast('Backup downloaded: ' + books.length + ' book(s), ' + bookmarks.length + ' bookmark(s), ' + annotations.length + ' note(s), ' + vocabulary.length + ' word(s).');
  } catch (err) {
    console.error('Backup export failed:', err);
    showToast('Could not create the backup file. Please try again.');
  }
}

async function importLibraryBackup(file) {
  if (!file) return;
  try {
    const text = await file.text();
    const parsed = parseBackupPayload(text);
    if (!parsed.ok) {
      showToast(parsed.error);
      return;
    }

    if (!parsed.payload.books.length && !parsed.payload.bookmarks.length
      && !parsed.payload.annotations.length && !parsed.payload.vocabulary.length
      && !parsed.payload.readingInsights) {
      showToast('That backup has no books, bookmarks, notes or words in it.');
      return;
    }

    const merged = mergeShelfRecords(await getAllBooksFromShelf(), parsed.payload.books);
    const existingMarks = await getBookmarksFromDB();
    const mergedMarks = mergeBookmarks(existingMarks, parsed.payload.bookmarks);
    const newMarks = mergedMarks.length - existingMarks.length;
    const existingAnnotations = await getAnnotationsFromDB();
    const mergedAnnotations = mergeAnnotations(existingAnnotations, parsed.payload.annotations);
    const newAnnotations = mergedAnnotations.length - existingAnnotations.length;
    const existingVocabulary = await getVocabFromDB();
    const mergedVocabulary = mergeVocabulary(existingVocabulary, parsed.payload.vocabulary);
    const newWords = mergedVocabulary.length - existingVocabulary.length;
    const mergedInsights = mergeReadingInsights(loadReadingInsights(), parsed.payload.readingInsights);

    const proceed = confirm(
      'Restore ' + merged.added + ' new book(s), ' + newMarks + ' bookmark(s),\n' +
      newAnnotations + ' note(s) and ' + newWords + ' word(s)?\n\n' +
      'Books already on this device keep whichever reading position is newer.'
    );
    if (!proceed) return;

    const booksOk = await writeRecords("books", merged.books);
    await writeRecords("bookmarks", mergedMarks);
    await writeRecords("annotations", mergedAnnotations);
    await writeRecords("vocabulary", mergedVocabulary);
    saveReadingInsights(mergedInsights);
    if (parsed.payload.readingGoal) setReadingGoal(parsed.payload.readingGoal);
    updateReadingInsightsUI();
    if (!booksOk) {
      showToast('Could not write the backup to this device.');
      return;
    }
    showToast('Restored ' + merged.added + ' new book(s), updated ' + merged.updated + ', ' + newAnnotations + ' note(s), ' + newWords + ' word(s).');
    // A restore is exactly the shelf worth protecting from eviction.
    requestPersistentStorage().then(() => reportStorageUsage());
    await showShelfModal('shelf');
  } catch (err) {
    console.error('Backup import failed:', err);
    showToast('Could not read that backup file.');
  }
}

// ==============================
// PAYSTACK CHECKOUT HELPER
// ==============================
async function startPaystackCheckout(planId = null) {
  if (typeof ensureSupabaseClient === 'function') await ensureSupabaseClient();
  try {
    const token = await getFreshAuthToken();
    if (!token) {
      alert('Please sign in first so your Pro upgrade can be linked to your account.');
      return;
    }
    // Send the plan and the currency shown in the modal. The server still owns the price for that
    // currency, so the fallback Paystack charge matches what the reader saw.
    const res = await fetch('/api/paystack-init', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ ...(planId ? { plan: planId } : {}), currency: getProCurrency() })
    });

    const data = await res.json();
    if (data.authorization_url) {
      window.location.href = data.authorization_url; // Redirects to Paystack checkout
    } else {
      alert(data.error || 'Unable to initiate payment.');
    }
  } catch (err) {
    console.error('Checkout error:', err);
    alert('Payment error. Please check your connection and try again.');
  }
}

// Handler triggered by the upgrade buttons (requires a signed-in account so the payment can be linked)
async function initiateProUpgrade(planId = null) {
  if (typeof ensureSupabaseClient === 'function') await ensureSupabaseClient();
  try {
    // Environment-driven placeholder checkout links take priority when configured.
    const directUrl = getProCheckoutUrl(getProCurrency(), proBillingTerm);
    if (directUrl) {
      closeModalById('paywallModal');
      window.location.href = directUrl;
      return;
    }
    if (!supabaseClient) { authModal.style.display = 'flex'; return; }
    const { data: { session } } = await supabaseClient.auth.getSession();
    if (!session?.user) {
      closeModalById('paywallModal');
      showAuthAlert("Please sign in first so your Pro upgrade can be linked to your account.", "info");
      authModal.style.display = 'flex';
      return;
    }
    await startPaystackCheckout(planId);
  } catch (err) {
    console.error('Upgrade initiation error:', err);
    alert('Failed to launch checkout.');
  }
}

// Starts a one-time refill pack checkout. Same shape as the subscription checkout, but the
// server sets metadata.type = 'refill' and metadata.pack_id so Paystack treats it as a one-time
// payment rather than a subscription.
async function startRefillCheckout(packId) {
  try {
    const token = await getFreshAuthToken();
    if (!token) {
      alert('Please sign in first so your refill pack can be linked to your account.');
      return;
    }
    const res = await fetch('/api/paystack-init', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ pack_id: packId, currency: getProCurrency() })
    });

    const data = await res.json();
    if (data.authorization_url) {
      window.location.href = data.authorization_url;
    } else {
      alert(data.error || 'Unable to start refill checkout.');
    }
  } catch (err) {
    console.error('Refill checkout error:', err);
    alert('Payment error. Please check your connection and try again.');
  }
}

// Refill packs for the currency currently selected in the modal, so the displayed price matches
// the currency sent to checkout.
function refillPacksForSelectedCurrency(data) {
  const code = getProCurrency();
  const byCurrency = data && data.refill_packs_by_currency;
  const packs = (byCurrency && Array.isArray(byCurrency[code]))
    ? byCurrency[code]
    : ((data && data.refill_packs) || []);
  return packs.filter((pack) => !pack.currency || pack.currency === code);
}

// When price data cannot be loaded, keep one plain upgrade option and, if refill packs exist for
// this currency, one plain refill option so the user can still top up.
async function renderPaywallFallback(list) {
  const data = await fetchProPlans();
  const packs = refillPacksForSelectedCurrency(data);

  if (!data) {
    const btn = document.createElement('button');
    btn.className = 'pro-plan-option';
    btn.innerHTML = '<span class="pro-plan-label">Upgrade to Pro</span><span class="pro-plan-price">Continue →</span>';
    btn.addEventListener('click', () => initiateProUpgrade(null));
    list.appendChild(btn);
  }

  if (packs.length) {
    const section = document.createElement('div');
    section.className = 'pro-refill-section';
    const sectionTitle = document.createElement('div');
    sectionTitle.className = 'pro-refill-title';
    sectionTitle.innerHTML = '<svg class="ui-icon" aria-hidden="true"><use href="icons/ui-sprite.svg#i-bolt"/></svg> Refill Credits (one-time)';
    section.appendChild(sectionTitle);

    packs.forEach((pack) => {
      const btn = document.createElement('button');
      btn.className = 'pro-plan-option';
      btn.type = 'button';
      btn.innerHTML = `
        <span class="pro-plan-label">
          Refill · +${pack.neural_chars.toLocaleString()} neural chars${pack.ai_ops ? ` +${pack.ai_ops} AI summaries` : ''}
        </span>
        <span class="pro-plan-price-col">
          <span class="pro-plan-price">${escapeHtml(pack.amount_display)}</span>
        </span>
      `;
      btn.addEventListener('click', () => startRefillCheckout(pack.id));
      section.appendChild(btn);
    });

    list.appendChild(section);
  }
}


// Pro is active while the account is tier 'pro' AND the expiry is in the future
// (mirrors isProActive in lib/pro-plan.js so the UI agrees with the server)
function isProActiveClient(profile) {
  if (!profile || profile.tier !== 'pro') return false;
  const exp = profile.pro_expires_at ? Date.parse(profile.pro_expires_at) : NaN;
  return Number.isFinite(exp) && exp > Date.now();
}

// The allowance an account actually has, or null for free and expired accounts. All paid plans
// use the same Marginalia Pro allowance; legacy pro_tier values do not change it.
function planAllowance(profile) {
  if (!isProActiveClient(profile)) return null;
  return { name: PRICING.pro.name, neuralChars: PRO_NEURAL_CHARS, summaries: PRO_SUMMARY_CREDITS };
}

// --- PRO PLANS (every price comes from the server; the UI never invents one) ---
let proPlansCache = null;

async function fetchProPlans() {
  if (proPlansCache) return proPlansCache;
  try {
    const res = await fetch('/api/paystack-init');
    if (!res.ok) return null;
    const data = await res.json();
    if (!data || !Array.isArray(data.plans) || data.plans.length === 0) return null;
    proPlansCache = data;
    return data;
  } catch (e) {
    return null; // offline or non-Vercel host: callers fall back to a generic label
  }
}

// --- DUAL-CURRENCY PRO PRICING ---
// Prices come from the shared pricing config so display and quota checks use the same numbers.
const PRO_PRICING = {
  NGN: {
    code: 'NGN', symbol: '₦',
    monthly: PRICING.pro.prices.NGN.monthly,
    yearly: PRICING.pro.prices.NGN.yearly,
    savingsPct: PRICING.pro.prices.NGN.yearlySavingsPct
  },
  USD: {
    code: 'USD', symbol: '$',
    monthly: PRICING.pro.prices.USD.monthly,
    yearly: PRICING.pro.prices.USD.yearly,
    savingsPct: PRICING.pro.prices.USD.yearlySavingsPct
  }
};
let proBillingTerm = 'monthly';
let currentPlanIsPro = false;

function detectDefaultProCurrency() {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    const lang = String(navigator.language || '') + ' ' + (navigator.languages || []).join(' ');
    if (/Africa\/Lagos/i.test(tz) || /(^|[\s,-])NG([\s,-]|$)/i.test(lang)) return 'NGN';
  } catch (e) { }
  return 'USD';
}

function getProCurrency() {
  try {
    const saved = localStorage.getItem('marginalia_currency');
    if (saved === 'NGN' || saved === 'USD') return saved;
  } catch { }
  return detectDefaultProCurrency();
}

function formatProMoney(code, amount) {
  const digits = Number.isInteger(amount) ? 0 : 2;
  const value = Number(amount).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return `${code === 'NGN' ? '₦' : '$'}${value}`;
}

function syncCurrencyToggleUI(code) {
  document.querySelectorAll('.currency-toggle-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.currency === code);
  });
}

function updateProfileUpgradeAnchor() {
  const code = getProCurrency();
  const price = PRO_PRICING[code];
  syncCurrencyToggleUI(code);
  if (profileUpgradeBtn) {
    profileUpgradeBtn.innerHTML = `<svg class="ui-icon" aria-hidden="true"><use href="icons/ui-sprite.svg#i-star"/></svg> Upgrade to ${PRICING.pro.name} — ${formatProMoney(code, price.monthly)}/mo`;
  }
}

function setProCurrency(code) {
  const next = code === 'USD' ? 'USD' : 'NGN';
  try { localStorage.setItem('marginalia_currency', next); } catch { }
  refreshProPriceLabels();
}

function proCheckoutPlanId() {
  const defaultId = proPlansCache && proPlansCache.default_plan;
  const tier = String(defaultId || 'pro').split('_')[0] || 'pro';
  return `${tier}_${proBillingTerm === 'yearly' ? 'yearly' : 'monthly'}`;
}

// Placeholder checkout links resolved on the server from PAYSTACK_MONTHLY_NGN_URL,
// PAYSTACK_YEARLY_NGN_URL, GLOBAL_MONTHLY_USD_URL and GLOBAL_YEARLY_USD_URL.
function getProCheckoutUrl(code, term) {
  const urls = proPlansCache && proPlansCache.checkout_urls;
  const url = urls && urls[code] && urls[code][term];
  return typeof url === 'string' && url.trim() ? url.trim() : '';
}

function renderRefillPacks(list, data) {
  const refillPacks = refillPacksForSelectedCurrency(data);
  if (!refillPacks.length) return;
  const section = document.createElement('div');
  section.className = 'pro-refill-section';
  const sectionTitle = document.createElement('div');
  sectionTitle.className = 'pro-refill-title';
  sectionTitle.innerHTML = '<svg class="ui-icon" aria-hidden="true"><use href="icons/ui-sprite.svg#i-bolt"/></svg> Refill Credits <span style="font-weight:400; color:var(--text-muted);">one-time · non-expiring</span>';
  section.appendChild(sectionTitle);

  refillPacks.forEach((pack) => {
    const btn = document.createElement('button');
    btn.className = 'pro-plan-option';
    btn.type = 'button';
    btn.innerHTML = `
      <span class="pro-plan-label">
        Refill · +${pack.neural_chars.toLocaleString()} neural chars
        ${pack.ai_ops ? ` +${pack.ai_ops} AI summaries` : ''}
      </span>
      <span class="pro-plan-price-col">
        <span class="pro-plan-price">${escapeHtml(pack.amount_display)}</span>
      </span>
    `;
    btn.addEventListener('click', () => startRefillCheckout(pack.id));
    section.appendChild(btn);
  });
  list.appendChild(section);
}

// Exact remaining quota for the current plan, using the shared limits.
function proQuotaLines(isPro) {
  if (isPro !== currentPlanIsPro) return [];
  const aiLeft = readRememberedQuota('ai');
  const charsLeft = readRememberedQuota('audio');
  const lines = [];
  if (Number.isFinite(aiLeft)) {
    lines.push(isPro
      ? `${Math.max(0, aiLeft).toLocaleString()} of ${PRO_SUMMARY_CREDITS} AI summaries left / mo`
      : `${Math.max(0, aiLeft).toLocaleString()} of ${FREE_SUMMARY_CREDITS} free summaries left`);
  }
  if (Number.isFinite(charsLeft)) {
    lines.push(isPro
      ? `${Math.max(0, charsLeft).toLocaleString()} / ${PRO_NEURAL_CHARS.toLocaleString()} cloud TTS chars left / mo`
      : `${Math.max(0, charsLeft).toLocaleString()} / ${FREE_NEURAL_CHARS.toLocaleString()} trial chars left`);
  }
  return lines;
}

function pricingFeaturesHTML(isPro) {
  const rows = [
    ['EPUB, PDF, DOCX & TXT Parsing', PRICING.free.features?.parsing || 'Unlimited (offline IndexedDB)'],
    ['Synchronized Word Karaoke & Themes', 'Unlimited'],
    ['Standard / On-Device Voices', 'Unlimited'],
    ['Studio Cloud Voices (OpenAI / ElevenLabs)', isPro
      ? `${PRO_NEURAL_CHARS.toLocaleString()} chars/month (~5 hours audio)`
      : `${FREE_NEURAL_CHARS.toLocaleString()} chars trial (~15 mins)`],
    ['AI Chapter & Document Summaries', isPro
      ? `Unlimited (fair-use cap: ${PRO_SUMMARY_CREDITS}/mo)`
      : `${FREE_SUMMARY_CREDITS} free summaries total`],
    ['Custom API Keys (BYOK)', 'Supported (free)']
  ];
  return rows.map(([name, value]) =>
    `<li><span class="pricing-feature-name">${escapeHtml(name)}</span><span class="pricing-feature-value">${escapeHtml(value)}</span></li>`
  ).join('');
}

// Clean Free vs Pro comparison with NGN/USD and Monthly/Yearly toggles and exact quota numbers.
function renderPaywallPricing() {
  const list = document.getElementById('proPlanList');
  const headline = document.getElementById('proPriceHeadline');
  const quota = document.getElementById('paywallQuotaSummary');
  const billingToggle = document.getElementById('paywallBillingToggle');
  if (!list) return;
  const code = getProCurrency();
  const price = PRO_PRICING[code];
  const freeLabel = formatProMoney(code, 0);
  const monthlyLabel = formatProMoney(code, price.monthly);
  const yearlyLabel = formatProMoney(code, price.yearly);
  const selectedPrice = proBillingTerm === 'yearly' ? yearlyLabel : monthlyLabel;
  const termUnit = proBillingTerm === 'yearly' ? 'year' : 'month';
  syncCurrencyToggleUI(code);

  if (quota) {
    const parts = proQuotaLines(currentPlanIsPro);
    quota.textContent = `${parts.length ? `${parts.join(' · ')}. ` : ''}${PRICING.free.name}: ${FREE_SUMMARY_CREDITS} free summaries total, ${FREE_NEURAL_CHARS.toLocaleString()} Studio Cloud Voice trial chars. ${PRICING.pro.name}: ${PRO_NEURAL_CHARS.toLocaleString()} Studio Cloud Voice chars/month and ${PRO_SUMMARY_CREDITS} AI summaries/month (fair use).`;
  }
  if (headline) {
    headline.innerHTML = `
      <span class="pro-price-main">Free ${freeLabel} vs ${escapeHtml(PRICING.pro.name)} ${selectedPrice}/${termUnit}</span>
      <span class="pro-price-detail">${PRICING.pro.foundingRate ? 'Founding Rate · ' : ''}${PRO_NEURAL_CHARS.toLocaleString()} Studio Cloud Voice chars/mo · ${PRO_SUMMARY_CREDITS} AI summaries/mo fair use</span>
    `;
  }

  if (billingToggle) {
    billingToggle.innerHTML = `
      <button type="button" class="pro-term-btn${proBillingTerm === 'monthly' ? ' active' : ''}" data-term="monthly">Monthly · ${monthlyLabel}/month</button>
      <button type="button" class="pro-term-btn${proBillingTerm === 'yearly' ? ' active' : ''}" data-term="yearly">Yearly · ${yearlyLabel}/year <span class="save-badge">Save ${price.savingsPct}%</span></button>
    `;
    billingToggle.querySelectorAll('.pro-term-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        proBillingTerm = btn.dataset.term === 'yearly' ? 'yearly' : 'monthly';
        renderPaywallPricing();
      });
    });
  }

  list.innerHTML = '';
  const cards = document.createElement('div');
  cards.className = 'pricing-cards';

  const freeQuota = proQuotaLines(false);
  const freeCard = document.createElement('div');
  freeCard.className = 'pricing-card';
  freeCard.innerHTML = `
    <div class="pricing-card-head"><span>${escapeHtml(PRICING.free.name)}</span></div>
    <div class="pricing-card-price">${freeLabel}</div>
    <div class="pricing-card-sub">Forever Free</div>
    <ul class="pricing-features">${pricingFeaturesHTML(false)}</ul>
    <div class="pricing-current-quota">${freeQuota.length ? freeQuota.map(escapeHtml).join('<br>') : `${FREE_SUMMARY_CREDITS} free summaries total`}</div>
  `;
  cards.appendChild(freeCard);

  const proQuota = proQuotaLines(true);
  const proCard = document.createElement('div');
  proCard.className = 'pricing-card pro-card';
  proCard.innerHTML = `
    <div class="pricing-card-head"><span>${escapeHtml(PRICING.pro.name)}</span>${PRICING.pro.foundingRate ? '<span class="save-badge">Founding Rate</span>' : ''}</div>
    <div class="pricing-card-price">${selectedPrice}<span class="pricing-card-sub">/${termUnit}</span></div>
    <div class="pricing-card-sub">${proBillingTerm === 'yearly'
      ? `Billed yearly · Save ${price.savingsPct}%`
      : `Or ${yearlyLabel}/year <span class="save-badge">Save ${price.savingsPct}%</span>`}</div>
    <ul class="pricing-features">${pricingFeaturesHTML(true)}</ul>
    <div class="pricing-current-quota">${proQuota.length ? proQuota.map(escapeHtml).join('<br>') : `${PRO_NEURAL_CHARS.toLocaleString()} Studio Cloud Voice chars/month · ${PRO_SUMMARY_CREDITS} AI summaries/month fair use`}</div>
    <button type="button" class="pricing-cta" id="paywallUpgradeBtn">Upgrade to ${escapeHtml(PRICING.pro.name)}</button>
  `;
  proCard.querySelector('#paywallUpgradeBtn').addEventListener('click', () => initiateProUpgrade(proCheckoutPlanId()));
  cards.appendChild(proCard);
  list.appendChild(cards);

  renderRefillPacks(list, proPlansCache);
}

// Updates the profile button anchor and re-renders the paywall when it is open.
async function refreshProPriceLabels() {
  await fetchProPlans();
  updateProfileUpgradeAnchor();
  if (paywallModal && paywallModal.style.display === 'flex') renderPaywallPricing();
}

async function openPaywall() {
  paywallModal.style.display = 'flex';
  const status = document.getElementById('paywallStatus');
  const user = await getSignedInUser();
  if (status) status.textContent = user ? '' : 'Sign in to upgrade and link your Pro plan to your account.';
  renderPaywallPricing(); // immediate and offline-safe, with exact Free vs Pro quotas
  fetchProPlans().then(() => {
    if (paywallModal && paywallModal.style.display === 'flex') renderPaywallPricing();
  }).catch(() => { });
}

async function updateBookProgressInDB(title, page, sentenceIdx) {
  return withIdbStore('books', 'readwrite', (store, tx, resolve) => {
    const req = store.getAll();
    req.onsuccess = () => {
      const book = (req.result || []).find(b => b.title === title);
      if (book) {
        book.currentPage = page;
        book.currentSentenceIdx = sentenceIdx;
        book.updatedAt = Date.now();
        // Owed to the cloud until an upsert is confirmed. See the offline write queue below.
        book.pendingSync = true;
        store.put(book);
      }
      resolve(true);
    };
    req.onerror = () => resolve(false);
  }, false);
}

async function saveBookmarkToDB(title, page, sentenceIdx, snippet) {
  return withIdbStore('bookmarks', 'readwrite', (store, tx, resolve) => {
    const now = Date.now();
    store.add({
      bookTitle: title,
      page,
      sentenceIdx,
      snippet,
      ownerId: activeSyncOwnerId,
      createdAt: now,
      updatedAt: now
    });
    tx.oncomplete = () => { invalidateLibrarySearchIndex().catch(() => { }); resolve(true); };
    tx.onerror = () => resolve(false);
  }, false);
}

async function getBookmarksFromDB(options = {}) {
  const owner = options.owner !== undefined ? options.owner : activeSyncOwnerId;
  return withIdbStore('bookmarks', 'readonly', (store, _tx, resolve) => {
    const req = store.getAll();
    req.onsuccess = () => resolve((req.result || []).filter((mark) => recordOwnerId(mark) === owner));
    req.onerror = () => resolve([]);
  }, []);
}

async function deleteBookmarkFromDB(id) {
  return withIdbStore('bookmarks', 'readwrite', (store, tx, resolve) => {
    store.delete(id);
    tx.oncomplete = () => { invalidateLibrarySearchIndex().catch(() => { }); resolve(true); };
    tx.onerror = () => resolve(false);
    tx.onabort = () => resolve(false);
  }, false);
}

async function saveBookmarkConflictToDB(title, page, sentenceIdx, snippet, conflictOf, conflictFrom) {
  return withIdbStore('bookmarks', 'readwrite', (store, tx, resolve) => {
    const now = Date.now();
    const item = {
      bookTitle: title,
      page: Math.max(0, Math.floor(Number(page) || 0)),
      sentenceIdx: Math.max(0, Math.floor(Number(sentenceIdx) || 0)),
      snippet: snippet || '',
      ownerId: activeSyncOwnerId,
      createdAt: now,
      updatedAt: now,
      conflictOf: String(conflictOf || ''),
      conflictFrom: conflictFrom || 'account',
      conflictAt: now
    };
    const addReq = store.add(item);
    addReq.onsuccess = (e) => resolve({ id: e.target.result, ...item });
    addReq.onerror = () => resolve(null);
    tx.oncomplete = () => { invalidateLibrarySearchIndex().catch(() => { }); };
  }, null);
}

async function saveAnnotationToDB({
  id, bookTitle, page, sentenceIdx, quoteText, noteText, color, createdAt,
  updatedAt, deletedAt, lastSyncedAt, fromCloud = false,
  conflictOf, conflictFrom, conflictAt
}) {
  return withIdbStore('annotations', 'readwrite', (store, _tx, resolve) => {
    const now = Date.now();
    const fields = {
      bookTitle: bookTitle || '',
      page: Number.isFinite(page) ? page : 0,
      sentenceIdx: Number.isFinite(sentenceIdx) ? sentenceIdx : 0,
      quoteText: quoteText || '',
      noteText: noteText || '',
      color: color || 'amber',
      ownerId: activeSyncOwnerId,
      updatedAt: Number(updatedAt) || now,
      deletedAt: Number(deletedAt) || 0,
      lastSyncedAt: Number(lastSyncedAt) || 0
    };
    // A conflict copy is the version of a note that lost a two-device merge. It lives on this device
    // only, so the marker is stored with it and it is never sent to the account.
    if (conflictOf) {
      fields.conflictOf = String(conflictOf);
      fields.conflictFrom = conflictFrom || '';
      fields.conflictAt = Number(conflictAt) || now;
    }
    if (id != null) {
      // Read first so an edit keeps the record's createdAt and any fields the editor did not send.
      const get = store.get(id);
      get.onsuccess = () => {
        const item = { ...(get.result || {}), ...fields, id };
        const req = store.put(item);
        req.onsuccess = () => {
          if (!fromCloud) syncAnnotationToCloud(item).catch(() => {});
          invalidateLibrarySearchIndex().catch(() => { });
          resolve(item);
        };
        req.onerror = () => resolve(null);
      };
      get.onerror = () => resolve(null);
    } else {
      const item = { ...fields, createdAt: Number(createdAt) || now };
      const req = store.add(item);
      req.onsuccess = (e) => {
        const res = { id: e.target.result, ...item };
        if (!fromCloud) syncAnnotationToCloud(res).catch(() => {});
        invalidateLibrarySearchIndex().catch(() => { });
        resolve(res);
      };
      req.onerror = () => resolve(null);
    }
  }, null);
}

async function getAnnotationsFromDB(bookTitle = null, options = {}) {
  const owner = options.owner !== undefined ? options.owner : activeSyncOwnerId;
  const includeDeleted = Boolean(options.includeDeleted);
  return withIdbStore('annotations', 'readonly', (store, _tx, resolve) => {
    const req = store.getAll();
    req.onsuccess = () => {
      let list = (req.result || []).filter((ann) => (
        recordOwnerId(ann) === owner && (includeDeleted || !ann.deletedAt)
      ));
      if (bookTitle) list = list.filter(a => a.bookTitle === bookTitle);
      list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      resolve(list);
    };
    req.onerror = () => resolve([]);
  }, []);
}

// Deleting a note leaves a tombstone so the deletion can travel to the account instead of the note
// returning from another device on the next pull. The reader never sees the tombstone.
async function deleteAnnotationFromDB(id) {
  return withIdbStore('annotations', 'readwrite', (store, _tx, resolve) => {
    const get = store.get(id);
    get.onsuccess = () => {
      const item = get.result;
      if (!item) return resolve(false);
      const now = Date.now();
      item.deletedAt = now;
      item.updatedAt = now;
      item.lastSyncedAt = 0;
      const req = store.put(item);
      req.onsuccess = () => { invalidateLibrarySearchIndex().catch(() => { }); resolve(true); };
      req.onerror = () => resolve(false);
    };
    get.onerror = () => resolve(false);
  }, false);
}

// Applying a remote tombstone is the one case that may remove a row outright: keeping it would leave
// two devices each holding the same deletion forever.
async function purgeAnnotationFromDB(id) {
  if (typeof ensureSupabaseClient === 'function') await ensureSupabaseClient();
  return withIdbStore('annotations', 'readwrite', (store, _tx, resolve) => {
    const req = store.delete(id);
    req.onsuccess = () => { invalidateLibrarySearchIndex().catch(() => { }); resolve(true); };
    req.onerror = () => resolve(false);
  }, false);
}

// --- CLOUD SYNC v2 ---
// Notes and words move in both directions. A record carries the time it was last edited and the time
// it was last reconciled with the account; a deletion is a tombstone with deleted_at set. The newest
// timestamp wins, so an offline edit is not lost just because another device synced first.
//
// Both tables run through one engine: they differ only in their key, their column mapping and
// whether a lost edit is worth keeping. The pull is a full read of the account (these are small
// records), paged only to keep a single response small. Nothing local remembers "how far we got", so
// no stored cursor can skip a row that changed while this device was away.
const SYNC_PAGE_SIZE = 500;
const SYNC_BATCH_SIZE = 400;

const syncHealth = {
  annotations: { pulled: 0, pushed: 0, pending: 0, error: '', conflicts: 0, needsMigration: false },
  vocabulary: { pulled: 0, pushed: 0, pending: 0, error: '' },
  progress: { pulled: 0, pushed: 0, pending: 0, error: '' },
  lastSyncAt: 0
};


// Sync planning lives in lib/sync-plan.js (loaded before app.js); these wrappers keep the existing call
// sites and the browser global scope working.
function rowRemoteTime(row) { return SyncPlan.rowRemoteTime(row); }

// The local clock of a record: an edit and a deletion are both "a change at this time".
function recordTime(entry) { return SyncPlan.recordTime(entry); }

// Same key plus same content means both devices already agree; a tombstone only agrees with another.
function sameSyncFields(a, b, fields) { return SyncPlan.sameSyncFields(a, b, fields); }

// Conflict copies belong to one device; the account already holds the version that won.
function syncableRows(list) { return SyncPlan.syncableRows(list); }

function countDirtyRows(entity, list) {
  return syncableRows(list).filter((row) => (
    !row.lastSyncedAt || recordTime(row) > Number(row.lastSyncedAt)
  )).length;
}

// Pushes any number of records in capped upserts and asks for the server-stamped rows back, so the
// caller can record when each one was reconciled.
async function pushSyncRows(entity, records, userId = null) {
  if (typeof ensureSupabaseClient === 'function') await ensureSupabaseClient();
  const list = syncableRows(records);
  if (!supabaseClient || list.length === 0) return { ok: true, rows: [], error: null };
  try {
    let owner = userId;
    if (!owner) {
      const { data: { session } } = await supabaseClient.auth.getSession();
      owner = session?.user?.id;
    }
    if (!owner) return { ok: false, rows: [], error: new Error('not signed in') };
    const rows = [];
    for (let i = 0; i < list.length; i += SYNC_BATCH_SIZE) {
      const chunk = list.slice(i, i + SYNC_BATCH_SIZE).map((entry) => entity.toRow(entry, owner));
      const { data, error } = await supabaseClient
        .from(entity.table)
        .upsert(chunk, { onConflict: entity.conflictTarget })
        .select(entity.stampedColumns);
      if (error) return { ok: false, rows, error };
      rows.push(...(Array.isArray(data) ? data : []));
    }
    return { ok: true, rows, error: null };
  } catch (err) {
    return { ok: false, rows: [], error: err };
  }
}

// PostgREST answers 42P10 when an upsert's onConflict target has no matching unique constraint. Only
// the annotation table can hit that here: 20261129_annotation_identity.sql changes its key from five
// columns to the location alone, so a database that has not run it rejects this client's writes.
// Name that fix instead of relaying the Postgres text.
function syncPushFailure(kind, error) {
  const message = String((error && error.message) || error || 'Push failed').trim();
  if (kind !== 'annotations') return { message, needsMigration: false };
  const missingTarget = String((error && error.code) || '') === '42P10'
    || /no unique or exclusion constraint matching the ON CONFLICT/i.test(message);
  if (!missingTarget) return { message, needsMigration: false };
  return {
    message: 'Notes are not syncing: the database still uses the old note identity. Apply '
      + 'supabase/migrations/20261129_annotation_identity.sql in Supabase, then sync again. '
      + 'Nothing on this device was lost.',
    needsMigration: true
  };
}

// Automatic sync runs on launch and in the background, so a persistent failure is announced once per
// page load; the status line keeps the full message and its title either way.
let syncFailureAnnounced = false;
function announceSyncFailure(message) {
  if (syncFailureAnnounced) return;
  syncFailureAnnounced = true;
  showToast(message);
}

// Full pull of one account's rows. Paged with range() alone: pagination is a transport detail here,
// not sync state, so an interrupted read simply starts over next time.
async function pullAllRows(table, columns, userId) {
  if (typeof ensureSupabaseClient === 'function') await ensureSupabaseClient();
  const rows = [];
  for (let from = 0; ;) {
    const { data, error } = await supabaseClient
      .from(table)
      .select(columns)
      .eq('user_id', userId)
      .order('updated_at', { ascending: true })
      .order('id', { ascending: true })
      .range(from, from + SYNC_PAGE_SIZE - 1);
    if (error) throw new Error(error.message || 'Could not read ' + table);
    const page = Array.isArray(data) ? data : [];
    rows.push(...page);
    if (page.length < SYNC_PAGE_SIZE) break;
    from += page.length;
  }
  return rows;
}

// Pure: decides which side of each key is newer. Local tombstones travel up, remote tombstones remove
// the local row, and a tie keeps the local copy so a device never silently discards its own edit.
function planSync(entity, localList, remoteRows) { return SyncPlan.planSync(entity, localList, remoteRows); }

// Pure: a sync that failed after the copy was kept sees the same conflict again next time, so one
// copy per lost version is enough.
function hasSameConflictCopy(existingCopies, copy, fields) { return SyncPlan.hasSameConflictCopy(existingCopies, copy, fields); }

function annotationFromCloudRow(row) { return SyncPlan.annotationFromCloudRow(row); }

// A note is identified by where it sits in the book, never by its current content. `type` is derived
// from whether noteText is empty, so keeping it in the key moved a row whenever a highlight gained or
// lost its note: the upsert inserted the new identity and left the old row stranded on the account.
function annotationKey(ann) { return SyncPlan.annotationKey(ann); }

// Pure: both devices edited a note since the last reconciliation, so the newer side wins. The side
// that loses becomes a copy that stays on this device, so an edit is never dropped silently. A losing
// deletion has no text to show and is not copied.
function annotationConflictCopy(local, remote) { return SyncPlan.annotationConflictCopy(local, remote); }
function vocabularyConflictCopy(local, remote) { return SyncPlan.vocabularyConflictCopy(local, remote); }

function vocabularyFromCloudRow(row) { return SyncPlan.vocabularyFromCloudRow(row); }

function vocabularyKey(entry) { return SyncPlan.vocabularyKey(entry); }

function vocabularyCloudRow(entry, userId) { return SyncPlan.vocabularyCloudRow(entry, userId); }

async function saveVocabularyFromCloud(entry) {
  return withIdbStore('vocabulary', 'readwrite', (store, _tx, resolve) => {
    const req = store.getAll();
    req.onsuccess = () => {
      const key = vocabularyKey(entry);
      const isConflictCopy = Boolean(entry && entry.conflictOf);
      let existing = null;
      if (!isConflictCopy) {
        existing = (req.result || []).find((row) => (
          vocabularyKey(row) === key && recordOwnerId(row) === activeSyncOwnerId && !row.conflictOf
        ));
      }
      const item = {
        ...(existing || {}),
        word: key,
        partOfSpeech: entry.partOfSpeech || '',
        definition: entry.definition || '',
        bookTitle: entry.bookTitle || '',
        context: entry.context || '',
        ownerId: activeSyncOwnerId,
        createdAt: Number(entry.createdAt) || Date.now(),
        updatedAt: Number(entry.updatedAt) || Date.now(),
        deletedAt: Number(entry.deletedAt) || 0,
        lastSyncedAt: Number(entry.lastSyncedAt) || 0,
        srsDue: Number(entry.srsDue) || Date.now(),
        srsInterval: Number(entry.srsInterval) || 0,
        srsEase: Number(entry.srsEase) || 2.5,
        srsReps: Number(entry.srsReps) || 0
      };
      if (isConflictCopy) {
        item.conflictOf = String(entry.conflictOf);
        item.conflictFrom = entry.conflictFrom || '';
        item.conflictAt = Number(entry.conflictAt) || Date.now();
      }
      const write = existing ? store.put(item) : store.add(item);
      write.onsuccess = (e) => resolve(existing ? item : { id: e.target.result, ...item });
      write.onerror = () => resolve(null);
    };
    req.onerror = () => resolve(null);
  }, null);
}

async function purgeVocabularyFromDB(id) {
  return withIdbStore('vocabulary', 'readwrite', (store, _tx, resolve) => {
    const req = store.delete(id);
    req.onsuccess = () => resolve(true);
    req.onerror = () => resolve(false);
  }, false);
}

// A device that ran an older build can hold two rows at one location: the highlight and the note that
// replaced it. Identity is the location now, so keep the row that carries the note (live beats
// deleted, then a note with text, then the newest) and drop the other locally. Without this the
// discarded row would stay dirty forever and never be pushed or settled.
function compareDuplicateAnnotations(a, b) { return SyncPlan.compareDuplicateAnnotations(a, b); }

async function collapseDuplicateAnnotations(stored) {
  const groups = new Map();
  for (const row of syncableRows(stored)) {
    const key = annotationKey(row);
    if (!key) continue;
    const list = groups.get(key) || [];
    list.push(row);
    groups.set(key, list);
  }
  const dropped = new Set();
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    list.sort(compareDuplicateAnnotations);
    for (const row of list.slice(1)) {
      if (row.id != null) dropped.add(row.id);
    }
  }
  for (const id of dropped) await purgeAnnotationFromDB(id);
  return (Array.isArray(stored) ? stored : []).filter((row) => !dropped.has(row.id));
}

// The two stores as the engine sees them. Vocabulary deliberately keeps no conflict copies: its list
// is one card per word, so a copy would duplicate the card and the next pull would overwrite it. A
// losing word edit is last-write-wins only.
const SYNC_ENTITIES = {
  annotations: {
    store: 'annotations',
    table: 'user_annotations',
    columns: 'book_title,page,sentence_idx,text,type,color,note_text,created_at,updated_at,deleted_at',
    conflictTarget: 'user_id,book_title,page,sentence_idx',
    stampedColumns: 'book_title,page,sentence_idx,type,updated_at',
    fields: [['quoteText', ''], ['noteText', ''], ['color', 'amber']],
    key: annotationKey,
    fromRow: annotationFromCloudRow,
    toRow: annotationCloudRow,
    read: () => getAnnotationsFromDB(null, { includeDeleted: true }),
    save: (remote, localId) => saveAnnotationToDB({
      ...remote,
      id: localId != null ? localId : undefined,
      fromCloud: true
    }),
    purge: purgeAnnotationFromDB,
    collapseDuplicates: collapseDuplicateAnnotations,
    buildConflictCopy: annotationConflictCopy
  },
  vocabulary: {
    store: 'vocabulary',
    table: 'user_vocabulary',
    columns: 'word,part_of_speech,definition,book_title,context,created_at,updated_at,deleted_at',
    conflictTarget: 'user_id,word',
    stampedColumns: 'word,updated_at',
    fields: [['partOfSpeech', ''], ['definition', ''], ['bookTitle', ''], ['context', '']],
    key: vocabularyKey,
    fromRow: vocabularyFromCloudRow,
    toRow: vocabularyCloudRow,
    read: () => getVocabFromDB(null, { includeDeleted: true }),
    save: (remote) => saveVocabularyFromCloud(remote),
    purge: purgeVocabularyFromDB,
    buildConflictCopy: vocabularyConflictCopy
  }
};

async function keepConflictCopies(entity, conflicts, existingCopies) {
  let kept = 0;
  for (const conflict of Array.isArray(conflicts) ? conflicts : []) {
    const copy = entity.buildConflictCopy(conflict.local, conflict.remote);
    if (hasSameConflictCopy(existingCopies, copy, entity.fields)) continue;
    const saved = await entity.save(copy);
    if (!saved) continue;
    existingCopies.push(saved);
    kept += 1;
  }
  return kept;
}

async function markRowSynced(storeName, id, at) {
  if (typeof ensureSupabaseClient === 'function') await ensureSupabaseClient();
  const stamp = Number(at) || 0;
  if (!stamp) return false;
  return withIdbStore(storeName, 'readwrite', (store, _tx, resolve) => {
    const req = store.get(id);
    req.onsuccess = () => {
      const row = req.result;
      if (!row) return resolve(false);
      if (Number(row.lastSyncedAt) >= stamp) return resolve(true);
      row.lastSyncedAt = stamp;
      const put = store.put(row);
      put.onsuccess = () => resolve(true);
      put.onerror = () => resolve(false);
    };
    req.onerror = () => resolve(false);
  }, false);
}

// Both sides already agree. Record the reconciliation so the row stops counting as pending, and drop
// a local tombstone the account agrees with: keeping it would report "waiting to sync" forever.
async function settleSyncRows(entity, settled) {
  for (const entry of Array.isArray(settled) ? settled : []) {
    if (entry.id == null) continue;
    if (entry.deleted) {
      await entity.purge(entry.id);
      continue;
    }
    await markRowSynced(entity.store, entry.id, entry.at);
  }
}

async function markSyncRowsSynced(entity, localRows, serverRows, sentAt) {
  const times = new Map();
  for (const row of Array.isArray(serverRows) ? serverRows : []) {
    const entry = entity.fromRow(row);
    const key = entity.key(entry);
    if (key) times.set(key, rowRemoteTime(row) || sentAt);
  }
  return withIdbStore(entity.store, 'readwrite', (store, _tx, resolve) => {
    const req = store.getAll();
    req.onsuccess = () => {
      const byId = new Map((req.result || []).map((row) => [row.id, row]));
      for (const row of Array.isArray(localRows) ? localRows : []) {
        const stored = byId.get(row.id);
        if (!stored || recordTime(stored) > sentAt) continue;
        stored.lastSyncedAt = times.get(entity.key(stored)) || sentAt;
        store.put(stored);
      }
      resolve(true);
    };
    req.onerror = () => resolve(false);
  }, false);
}

async function syncEntity(kind) {
  if (typeof ensureSupabaseClient === 'function') await ensureSupabaseClient();
  const entity = SYNC_ENTITIES[kind];
  const empty = { pulled: 0, pushed: 0, pending: 0, conflicts: 0 };
  if (!entity || !supabaseClient) return empty;
  const user = await getSignedInUser();
  if (!user || !user.id) {
    reportSync(kind, { ...empty, error: '' });
    return empty;
  }
  setSyncOwner(user.id);
  let stored = await entity.read();
  if (entity.collapseDuplicates) stored = await entity.collapseDuplicates(stored);
  const local = syncableRows(stored);

  let remoteRows;
  try {
    remoteRows = await pullAllRows(entity.table, entity.columns, user.id);
  } catch (err) {
    const pending = countDirtyRows(entity, local);
    reportSync(kind, { error: String(err.message || err), pending });
    return { ...empty, pending, error: err };
  }

  // Signing out (or into another account) while the pull was in flight would file these rows under
  // the wrong owner. Stop here; the next sync belongs to whichever account is active by then.
  if (activeSyncOwnerId !== user.id) {
    reportSync(kind, { ...empty, error: '' });
    return empty;
  }

  const plan = planSync(entity, local, remoteRows);
  const conflicts = entity.buildConflictCopy
    ? await keepConflictCopies(entity, plan.conflicts, stored.filter((row) => row && row.conflictOf))
    : 0;
  if (conflicts > 0) {
    showToast('Kept ' + conflicts + ' conflicting note version' + (conflicts === 1 ? '' : 's') + ' — open Notes to compare.');
  }

  let pulled = 0;
  for (const action of plan.toLocal) {
    if (action.removeId != null) {
      if (await entity.purge(action.removeId)) pulled += 1;
    } else if (action.remote) {
      if (await entity.save(action.remote, action.localId)) pulled += 1;
    }
  }
  await settleSyncRows(entity, plan.settled);

  let pushed = 0;
  if (plan.toRemote.length) {
    const sentAt = Date.now();
    const result = await pushSyncRows(entity, plan.toRemote, user.id);
    if (!result.ok) {
      const failure = syncPushFailure(kind, result.error);
      const pending = countDirtyRows(entity, await entity.read());
      reportSync(kind, { error: failure.message, pending, needsMigration: failure.needsMigration });
      if (failure.needsMigration) announceSyncFailure(failure.message);
      return { pulled, pushed: 0, pending, conflicts, error: result.error };
    }
    pushed = plan.toRemote.length;
    await markSyncRowsSynced(entity, plan.toRemote, result.rows, sentAt);
  }

  const pending = countDirtyRows(entity, await entity.read());
  reportSync(kind, { pulled, pushed, pending, error: '', conflicts });
  if (pulled > 0 && kind === 'annotations' && currentDocName) {
    await refreshCurrentDocAnnotations();
    renderPage(currentPage);
  }
  return { pulled, pushed, pending, conflicts };
}

function syncAnnotationsFromCloud() {
  return syncEntity('annotations');
}

function syncVocabularyFromCloud() {
  return syncEntity('vocabulary');
}

function pushAnnotationsToCloud(annotations, userId = null) {
  return pushSyncRows(SYNC_ENTITIES.annotations, annotations, userId);
}

function pushVocabularyToCloud(entries, userId = null) {
  return pushSyncRows(SYNC_ENTITIES.vocabulary, entries, userId);
}

function shortSyncError(error) {
  const text = String((error && error.message) || error || '').trim();
  return text.length > 48 ? text.slice(0, 45) + '…' : text;
}

function relativeSyncTime(at) {
  const seconds = Math.max(0, Math.round((Date.now() - Number(at)) / 1000));
  if (seconds < 45) return 'just now';
  if (seconds < 3600) return Math.max(1, Math.round(seconds / 60)) + 'm ago';
  if (seconds < 86400) return Math.round(seconds / 3600) + 'h ago';
  return Math.round(seconds / 86400) + 'd ago';
}

function reportProgressSync(result) {
  if (!syncHealth.progress) return;
  Object.assign(syncHealth.progress, result || {});
  if (!syncHealth.progress.error) syncHealth.lastSyncAt = Date.now();
  renderSyncHealth();
}

function reportSync(kind, result) {
  if (!syncHealth[kind]) return;
  syncHealth[kind].needsMigration = Boolean(result && result.needsMigration);
  Object.assign(syncHealth[kind], result || {});
  if (!syncHealth[kind].error) syncHealth.lastSyncAt = Date.now();
  renderSyncHealth();
}

function renderSyncHealth() {
  const note = document.getElementById('syncHealthNote');
  if (!note) return;
  const pending = syncHealth.annotations.pending + syncHealth.vocabulary.pending + syncHealth.progress.pending;
  const error = syncHealth.annotations.error || syncHealth.vocabulary.error || syncHealth.progress.error;
  let text;
  if (!activeSyncOwnerId) {
    text = 'Notes and words stay on this device.';
  } else if (error) {
    text = pending + ' waiting · ' + (syncHealth.annotations.needsMigration
      ? 'sync paused — database migration needed'
      : 'sync paused (' + shortSyncError(error) + ')');
  } else if (pending > 0) {
    text = pending + ' waiting to sync';
  } else if (syncHealth.lastSyncAt) {
    const kept = syncHealth.annotations.conflicts || 0;
    text = 'Synced ' + relativeSyncTime(syncHealth.lastSyncAt) + (kept ? ' · ' + kept + ' conflict kept' : '');
  } else {
    text = 'Waiting for first sync…';
  }
  note.textContent = text;
  note.title = error ? String(error) : 'Notes and vocabulary sync when you are signed in.';
}

async function claimStoreForAccount(storeName, userId) {
  return withIdbStore(storeName, 'readwrite', (store, _tx, resolve) => {
    const req = store.getAll();
    req.onsuccess = () => {
      for (const record of (req.result || [])) {
        if (!record.ownerId) {
          record.ownerId = userId;
          store.put(record);
        }
      }
      resolve(true);
    };
    req.onerror = () => resolve(false);
  }, false);
}

// A decline belongs to the account that was asked, not to the page: the reader answers once and the
// next launch does not nag again. The unowned rows are left exactly where they are (hidden while an
// account is signed in, visible again when signed out), so removing the key below re-opens the offer.
const CLAIM_DECLINED_PREFIX = 'marginalia_claim_declined_v1_';

function claimDeclinedFor(userId) {
  if (!userId) return false;
  try { return localStorage.getItem(CLAIM_DECLINED_PREFIX + userId) === '1'; } catch { return false; }
}

function rememberClaimDecline(userId) {
  if (!userId) return;
  try { localStorage.setItem(CLAIM_DECLINED_PREFIX + userId, '1'); } catch { }
}

// Records written before sign-in have no owner. Adopt them once, only after the reader agrees: on a
// shared browser another account's notes must not arrive silently.
async function claimUnownedLocalData(userId) {
  if (!userId || syncClaimPrompted) return 0;
  syncClaimPrompted = true;
  // This account already said no on an earlier launch: keep its unowned records untouched and skip
  // the prompt instead of asking again every time the page opens.
  if (claimDeclinedFor(userId)) return 0;
  try {
    const [annotations, bookmarks, vocabulary] = await Promise.all([
      getAnnotationsFromDB(null, { owner: '' }),
      getBookmarksFromDB({ owner: '' }),
      getVocabFromDB(null, { owner: '' })
    ]);
    const total = annotations.length + bookmarks.length + vocabulary.length;
    if (!total) return 0;
    const message = 'This device has ' + annotations.length + ' note(s), '
      + bookmarks.length + ' bookmark(s) and ' + vocabulary.length
      + ' word(s) saved before you signed in. Add them to this account?';
    const accepted = typeof confirm === 'function' && confirm(message);
    if (!accepted) {
      rememberClaimDecline(userId);
      return 0;
    }
    await Promise.all([
      claimStoreForAccount('annotations', userId),
      claimStoreForAccount('bookmarks', userId),
      claimStoreForAccount('vocabulary', userId)
    ]);
    if (currentDocName) {
      await refreshCurrentDocAnnotations();
      renderPage(currentPage);
    }
    return total;
  } catch (err) {
    console.warn('Could not claim local records:', err);
    return 0;
  }
}

async function syncAllCloudData() {
  if (typeof ensureSupabaseClient === 'function') await ensureSupabaseClient();
  const user = await getSignedInUser();
  setSyncOwner(user?.id || '');
  renderSyncHealth();
  if (!user || !user.id) return [];
  await claimUnownedLocalData(user.id);
  const results = await Promise.allSettled([
    syncAnnotationsFromCloud(),
    syncVocabularyFromCloud(),
    syncBookmarksFromCloud()
  ]);
  syncHealth.lastSyncAt = Date.now();
  renderSyncHealth();
  return results;
}

async function saveVocabToDB({ word, partOfSpeech, definition, bookTitle, context }) {
  return withIdbStore('vocabulary', 'readwrite', (store, _tx, resolve) => {
    const req = store.getAll();
    req.onsuccess = () => {
      const normalized = (word || '').toLowerCase();
      const existing = (req.result || []).find((v) => (
        v.word.toLowerCase() === normalized && recordOwnerId(v) === activeSyncOwnerId
      ));
      if (existing) {
        existing.partOfSpeech = partOfSpeech || existing.partOfSpeech;
        existing.definition = definition || existing.definition;
        existing.context = context || existing.context;
        existing.ownerId = activeSyncOwnerId;
        existing.updatedAt = Date.now();
        existing.lastSyncedAt = 0;
        store.put(existing);
        resolve(existing);
      } else {
        const item = {
          word: normalized,
          partOfSpeech: partOfSpeech || '',
          definition: definition || '',
          bookTitle: bookTitle || '',
          context: context || '',
          ownerId: activeSyncOwnerId,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          deletedAt: 0,
          lastSyncedAt: 0,
          srsDue: Date.now(),
          srsInterval: 0,
          srsEase: 2.5,
          srsReps: 0
        };
        const addReq = store.add(item);
        addReq.onsuccess = (e) => resolve({ id: e.target.result, ...item });
        addReq.onerror = () => resolve(null);
      }
    };
    req.onerror = () => resolve(null);
  }, null);
}

async function getVocabFromDB(bookTitle = null, options = {}) {
  const owner = options.owner !== undefined ? options.owner : activeSyncOwnerId;
  const includeDeleted = Boolean(options.includeDeleted);
  return withIdbStore('vocabulary', 'readonly', (store, _tx, resolve) => {
    const req = store.getAll();
    req.onsuccess = () => {
      let list = (req.result || []).filter((v) => (
        recordOwnerId(v) === owner && (includeDeleted || !v.deletedAt)
      ));
      if (bookTitle) list = list.filter(v => !v.bookTitle || v.bookTitle === bookTitle);
      list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      resolve(list);
    };
    req.onerror = () => resolve([]);
  }, []);
}

let currentDocAnnotations = [];

async function refreshCurrentDocAnnotations() {
  try {
    // Conflict copies appear in the notes list, but the page itself keeps the version that won.
    currentDocAnnotations = (await getAnnotationsFromDB(currentDocName))
      .filter((ann) => !ann.conflictOf);
  } catch (e) {
    currentDocAnnotations = [];
  }
}

// --- STATE MANAGEMENT ---
let currentDocName = "Marginalia Quickstart";
let bookPages = [
  [
    "Welcome to Marginalia, your interactive read-along and study companion.",
    "Tap Open in the top bar (or open the Menu for Import New Document) to load EPUB, PDF, DOCX, TXT, Markdown, or HTML files directly on your device—with automatic OCR for scanned image PDFs.",
    "You can also paste any web article link via Import New Document, or send files and URLs straight into Marginalia from your phone's Share menu.",
    "Every book is stored offline in My Shelf with JSON backup and restore, and signing in syncs your reading position and bookmarks across devices."
  ],
  [
    "Tap Play in the bottom dock to listen with synchronized word-by-word karaoke highlighting.",
    "Tap the floating Voice Pill above the page (or open Options) to switch between Basic Offline voices, Studio (On-Device) Kokoro neural voices running in the background, or cloud ElevenLabs and OpenAI Audio with your quota or personal API keys.",
    "Cached neural audio replays with zero extra credits, and the player dock lets you adjust speed (0.8x to 1.6x), jump 15 seconds forward or back, control volume, or set a Sleep Timer by minutes or end of chapter.",
    "Lock your screen or use Bluetooth headphones: single-tap Next or Previous skips sentences, and double-tap Next to drop a bookmark at your exact sentence."
  ],
  [
    "Tap any sentence in the reader to jump playback straight to that line, or tap the magnifying glass to search across the entire document.",
    "Use the chapter pill next to the document title (or tap the elapsed timestamp in the dock) to switch chapters, slide to any page, or export the active chapter as an MP3 for offline listening.",
    "When reading PDFs, Smart PDF Cleanup automatically fixes two-column reading order, removes repeating headers, footers, and page numbers, and repairs line-break hyphenation.",
    "Tap Page View on any PDF to inspect original diagrams, equations, and tables in a synced high-DPI drawer with zoom and auto-follow without pausing audio."
  ],
  [
    "Select any word or passage while reading to reveal quick actions: Speak, Define, Highlight, Note, Ask AI, or Copy.",
    "Tapping Define looks up the definition and saves a vocabulary flashcard for this book, while Highlight and Note let you color-code Amber, Mint, or Rose annotations in the margin.",
    "Tap Summary in the header to generate a concise section overview, document-wide key takeaways, audio export (.mp3), or AI explanations for embedded figures.",
    "Tap Companion (or select text and tap Ask AI) to open the AI Reading Companion drawer with Explain Simply, Socratic Questions, Key Terms, and custom follow-up chat—powered by your AI credits or personal OpenAI key in Options."
  ],
  [
    "Tap Audio Drill in the header to turn your saved vocabulary, margin notes, and bookmarks into a hands-free active recall quiz.",
    "Marginalia reads each prompt, gives you a customizable thinking countdown, speaks the answer, and listens for controls: Next marks a card Known, and Back queues it to review again.",
    "New here without cards yet? Open Audio Drill anyway and tap Try a 2-card sample drill to experience how active recall works.",
    "Open Export Study Kit from the left menu to copy or download your highlights, notes, and vocabulary for Markdown/Obsidian or Anki Flashcards, or share a read-only Study Pack link."
  ],
  [
    "Open Options in the left menu to tailor reading comfort: choose from five color themes (including Warm Parchment, Nord Dark, and OLED), multiple fonts and sizes, Bionic Reading fixation bolding, or the Pacing Focus Ruler.",
    "Fine-tune Word Karaoke timing with the Karaoke Sync Adjustment slider, or switch between word highlighting, sentence focus, or clean reading.",
    "Reading technical papers? Turn on Skip Code & Raw Tables to bypass dense syntax blocks aloud, rely on automatic STEM unit expansion (like Eq., Fig., kWh, MHz, and ohms), and add course acronyms to your custom Pronunciation Dictionary.",
    "Marginalia adapts seamlessly when you rotate your phone between portrait and landscape—tap Open above whenever you are ready to load your first book or article."
  ]
];
let bookChapters = [
  { title: "1. Welcome & Importing", pageIndex: 0 },
  { title: "2. Voices & Lock-Screen Audio", pageIndex: 1 },
  { title: "3. Chapters, Search & PDF View", pageIndex: 2 },
  { title: "4. Notes, Summary & AI Companion", pageIndex: 3 },
  { title: "5. Audio Drill & Study Kit", pageIndex: 4 },
  { title: "6. STEM Rules & Display Options", pageIndex: 5 }
];

// --- FIRST-RUN SAMPLE DOCUMENT ---
// Shown when the shelf is empty so a new reader can hear word-level karaoke in one tap without
// uploading a file. Deleting it sets SAMPLE_REMOVED_KEY in IndexedDB so it never comes back on its own.
const SAMPLE_DOC_TITLE = 'The Lantern on the Night Train';
const SAMPLE_DOC_PAGES = [
  [
    'Rain tapped against the windows of the last train north, and Mira had a whole carriage to herself.',
    'She had boarded with a heavy suitcase, a cold cup of tea, and a question she had been carrying for years.',
    'On the seat across from her lay a small brass lantern, its glass dark and its handle worn smooth.',
    'A folded card beneath it read: "For the traveler who still believes the path will show itself."',
    'The train lurched, the lantern rolled, and Mira caught it before it hit the floor.',
    'As her fingers closed around the handle, a thin line of warm light flickered inside the glass.'
  ],
  [
    'An old conductor paused in the doorway, his cap dripping rain onto the carpet.',
    '"That lantern belonged to my grandfather," he said quietly. "He carried it through every station he ever served."',
    '"He used to say a lantern never argues with the dark, and it never asks the road to be shorter."',
    'Mira looked at the glow. It was not bright, but it was steady, and somehow it made the empty carriage feel less lonely.',
    '"I am trying to decide whether to go back home," she told him.',
    'The conductor nodded as if he had heard the question before.'
  ],
  [
    '"My grandfather left home at seventeen with that lantern and three coins," the conductor said.',
    '"The first winter was hard. He slept in stations, learned to fix clocks, and wrote letters home he never sent."',
    '"When people asked if he regretted leaving, he told them the light was enough for the next step, and the next step was enough for the night."',
    'Mira smiled. She had spent so long searching for a map that she had forgotten how to take one honest step.',
    'The train slowed as the rain eased, and the station lights appeared one by one beyond the glass.'
  ],
  [
    'The conductor opened the door and stepped down into the mist.',
    '"Keep it until you reach the place where you can pass it on," he said. "Then you will know the road was yours."',
    'Mira watched the train pull away and felt the lantern warm against her palm.',
    'She took out her phone, opened the message she had been avoiding, and typed five simple words: "I am coming home tomorrow."',
    'The reply arrived before the train reached the city: "We will leave the light on."',
    'Mira laughed, wiped the rain from the window, and let the steady glow guide her forward.'
  ]
];
const SAMPLE_DOC_CHAPTERS = [
  { title: '1. The Empty Carriage', pageIndex: 0 },
  { title: '2. The Conductor\'s Story', pageIndex: 2 },
  { title: '3. The Next Step', pageIndex: 3 }
];

let originalBookPages = null;
let originalDocName = null;
let originalPage = 0;

let currentPage = 0;
let currentSentenceIdx = 0;
let isPlaying = false;
let activeEngine = 'wasm';
let playbackSpeed = 1.0;
// The top of the ramp stays gentle on purpose. The old 1.5 -> 1.8 -> 2.0 tail made both browser
// voices and the neural ones run together and become hard to follow, so the top preset is 1.6x.
const speedSteps = [0.8, 1.0, 1.2, 1.4, 1.6];

let highlightMode = localStorage.getItem('marginalia_highlight_mode') || 'word';
let learnedCadenceMultiplier = 1.0;
let userManualCalibration = 1.0;
let sentenceSpeechStartTime = 0;
let estimatedSentenceDurationMs = 0;
let wordAnimFrameId = null;
let lastHighlightedWord = -1;

const browserSpeech = window.speechSynthesis;
let currentUtterance = null;
const audioElement = document.getElementById('neuralAudio');
const audioPreloadCache = new Map();

// Bottom-dock volume (0..1): applies to both the browser voice and the neural <audio>
let playbackVolume = (() => {
  const v = parseFloat(localStorage.getItem('marginalia_volume'));
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1;
})();

// Selection elements
const selectionPopover = document.getElementById('selectionPopover');
const btnSelectionSpeak = document.getElementById('btnSelectionSpeak');
const btnSelectionDefine = document.getElementById('btnSelectionDefine');
const btnSelectionHighlight = document.getElementById('btnSelectionHighlight');
const btnSelectionNote = document.getElementById('btnSelectionNote');
const btnSelectionCopy = document.getElementById('btnSelectionCopy');
let currentSelectedText = "";
let currentSelectedSentenceIdx = 0;

// DOM Elements
const contentPane = document.getElementById('contentPane');
const mainPlayToggle = document.getElementById('mainPlayToggle');
const prevPageBtn = document.getElementById('prevPageBtn');
const nextPageBtn = document.getElementById('nextPageBtn');
const pageIndicatorText = document.getElementById('pageIndicatorText');
const chapterIndicatorText = document.getElementById('chapterIndicatorText');
const readerChapterBtn = document.getElementById('readerChapterBtn');
const readerChapterLabel = document.getElementById('readerChapterLabel');
const openJumpModalBtn = document.getElementById('openJumpModalBtn');
const speedCycleBtn = document.getElementById('speedCycleBtn');
const autoFlipCheck = document.getElementById('autoFlipCheck');
const voicePicker = document.getElementById('voicePicker');
const fileInput = document.getElementById('fileInput');
const docTitle = document.getElementById('docTitle');
const preloadStatus = document.getElementById('preloadStatus');
const creditBadge = document.getElementById('creditBadge');
const creditDisplay = document.getElementById('creditDisplay');
const summarizeBtn = document.getElementById('summarizeBtn');
const summaryReturnSpan = document.getElementById('summaryReturnSpan');
const exitSummaryBtn = document.getElementById('exitSummaryBtn');
const addBookmarkBtn = document.getElementById('addBookmarkBtn');

// Drawer Elements
const openDrawerBtn = document.getElementById('openDrawerBtn');
const closeDrawerBtn = document.getElementById('btnDrawerClose');
const sideDrawer = document.getElementById('sideDrawer');
const drawerOverlay = document.getElementById('drawerOverlay');
const navRecentList = document.getElementById('navRecentList');
const navMyShelf = document.getElementById('navMyShelf');
const navChapters = document.getElementById('navChapters');
const navBookmarks = document.getElementById('navBookmarks');
const navAnnotations = document.getElementById('navAnnotations');
const navStudyKit = document.getElementById('navStudyKit');
const navUploadFile = document.getElementById('navUploadFile');
const navProfileItem = document.getElementById('navProfileItem');
const drawerHeaderProfileClick = document.getElementById('drawerHeaderProfileClick');
const drawerUserTitle = document.getElementById('drawerUserTitle');
const drawerUserSubtitle = document.getElementById('drawerUserSubtitle');
const btnDrawerNightToggle = document.getElementById('btnDrawerNightToggle');
const btnDrawerOptions = document.getElementById('btnDrawerOptions');
const btnDrawerAbout = document.getElementById('btnDrawerAbout');

// Modals
const jumpModal = document.getElementById('jumpModal');
const tabChaptersBtn = document.getElementById('tabChaptersBtn');
const tabPagesBtn = document.getElementById('tabPagesBtn');
const chapterListView = document.getElementById('chapterListView');
const pageJumpView = document.getElementById('pageJumpView');
const pageJumpSlider = document.getElementById('pageJumpSlider');
const sliderValueDisplay = document.getElementById('sliderValueDisplay');
const pageDirectInput = document.getElementById('pageDirectInput');
const btnExecuteDirectJump = document.getElementById('btnExecuteDirectJump');

const shelfModal = document.getElementById('shelfModal');
const shelfModalTitle = document.getElementById('shelfModalTitle');
const shelfModalList = document.getElementById('shelfModalList');
const bookmarksModal = document.getElementById('bookmarksModal');
const bookmarksModalList = document.getElementById('bookmarksModalList');

// Note Modal Elements
const noteModal = document.getElementById('noteModal');
const noteModalQuote = document.getElementById('noteModalQuote');
const noteModalText = document.getElementById('noteModalText');
const saveNoteBtn = document.getElementById('saveNoteBtn');
const noteColorPicker = document.getElementById('noteColorPicker');
let activeNoteEditingId = null;
let selectedNoteColor = 'amber';

// Annotations Modal Elements
const annotationsModal = document.getElementById('annotationsModal');
const annotationsModalList = document.getElementById('annotationsModalList');
const annotationsCountSummary = document.getElementById('annotationsCountSummary');
const syncRetryBtn = document.getElementById('syncRetryBtn');
if (syncRetryBtn) {
  syncRetryBtn.addEventListener('click', async () => {
    syncRetryBtn.disabled = true;
    syncRetryBtn.textContent = 'Syncing…';
    try { await syncAllCloudData(); } finally {
      syncRetryBtn.disabled = false;
      syncRetryBtn.textContent = '↻ Retry';
    }
  });
}

const reviewConflictsBtn = document.getElementById('reviewConflictsBtn');
if (reviewConflictsBtn) {
  reviewConflictsBtn.addEventListener('click', () => { openConflictReviewModal(); });
}

const openVocabReviewBtn = document.getElementById('openVocabReviewBtn');
if (openVocabReviewBtn) {
  openVocabReviewBtn.addEventListener('click', () => { openVocabReviewModal(); });
}
const openStudyQuizBtn = document.getElementById('openStudyQuizBtn');
if (openStudyQuizBtn) {
  openStudyQuizBtn.addEventListener('click', () => { openStudyQuizModal(); });
}
const studyQuizNextBtn = document.getElementById('studyQuizNextBtn');
if (studyQuizNextBtn) {
  studyQuizNextBtn.addEventListener('click', () => { studyQuizIndex += 1; showStudyQuizQuestion(); });
}
const vocabReviewPlayBtn = document.getElementById('vocabReviewPlayBtn');
if (vocabReviewPlayBtn) vocabReviewPlayBtn.addEventListener('click', () => {
  const card = vocabReviewDue[vocabReviewIndex];
  if (card) speakReviewText(card.word + '. ' + (card.definition || ''));
});
const vocabReviewShowBtn = document.getElementById('vocabReviewShowBtn');
if (vocabReviewShowBtn) vocabReviewShowBtn.addEventListener('click', revealVocabReviewAnswer);
['Again','Hard','Good','Easy'].forEach((name) => {
  const btn = document.getElementById('vocabReview' + name + 'Btn');
  if (btn) btn.addEventListener('click', () => rateVocabReview(name.toLowerCase()));
});

// Study Kit Modal Elements
const studyKitModal = document.getElementById('studyKitModal');
const tabStudyKitMarkdown = document.getElementById('tabStudyKitMarkdown');
const tabStudyKitAnki = document.getElementById('tabStudyKitAnki');
const studyKitPreview = document.getElementById('studyKitPreview');
const studyKitCountSummary = document.getElementById('studyKitCountSummary');
const btnStudyKitCopy = document.getElementById('btnStudyKitCopy');
const btnStudyKitDownload = document.getElementById('btnStudyKitDownload');
const btnStudyKitShare = document.getElementById('btnStudyKitShare');
const studyPackShareResult = document.getElementById('studyPackShareResult');
const studyPackShareUrl = document.getElementById('studyPackShareUrl');
const btnCopyShareUrl = document.getElementById('btnCopyShareUrl');
const studyPackBanner = document.getElementById('studyPackBanner');
const studyPackBannerMeta = document.getElementById('studyPackBannerMeta');
const studyPackSaveBtn = document.getElementById('studyPackSaveBtn');
let currentStudyKitTab = 'markdown';

// Audio Drill Elements
let isAudioDrillActive = false;
let isAudioDrillPaused = false;
const audioDrillBtn = document.getElementById('audioDrillBtn');
const navAudioDrill = document.getElementById('navAudioDrill');
const navCompanion = document.getElementById('navCompanion');
const audioDrillModal = document.getElementById('audioDrillModal');
const drillSourceSelect = document.getElementById('drillSourceSelect');
const drillPauseSelect = document.getElementById('drillPauseSelect');
const drillShuffleCheck = document.getElementById('drillShuffleCheck');
const drillEmptyGuide = document.getElementById('drillEmptyGuide');
const trySampleDrillBtn = document.getElementById('trySampleDrillBtn');
const drillAvailableCount = document.getElementById('drillAvailableCount');
const startAudioDrillBtn = document.getElementById('startAudioDrillBtn');
const audioDrillHud = document.getElementById('audioDrillHud');
const drillProgressText = document.getElementById('drillProgressText');
const drillPromptText = document.getElementById('drillPromptText');
const drillAnswerText = document.getElementById('drillAnswerText');
const drillAnswerBox = document.getElementById('drillAnswerBox');
const drillReviewBtn = document.getElementById('drillReviewBtn');
const drillPauseToggleBtn = document.getElementById('drillPauseToggleBtn');
const drillKnownBtn = document.getElementById('drillKnownBtn');
const drillStopBtn = document.getElementById('drillStopBtn');
const drillProgressFill = document.getElementById('drillProgressFill');
const drillCardBody = document.getElementById('drillCardBody');
const drillControlRow = document.getElementById('drillControlRow');
const drillSummary = document.getElementById('drillSummary');
const drillSummaryStats = document.getElementById('drillSummaryStats');
const drillAgainBtn = document.getElementById('drillAgainBtn');
const drillDoneBtn = document.getElementById('drillDoneBtn');

// Cognitive Modes
const bionicModeSelect = document.getElementById('bionicModeSelect');
const pacingRulerSelect = document.getElementById('pacingRulerSelect');
const smartPdfCleanupSelect = document.getElementById('smartPdfCleanupSelect');
const skipCodeTablesSelect = document.getElementById('skipCodeTablesSelect');
const dictWordInput = document.getElementById('dictWordInput');
const dictSpokenInput = document.getElementById('dictSpokenInput');
const dictAddBtn = document.getElementById('dictAddBtn');
const dictList = document.getElementById('dictList');
let bionicMode = localStorage.getItem('marginalia_bionic_mode') || 'off';
let pacingRulerMode = localStorage.getItem('marginalia_pacing_ruler') || 'off';
let smartPdfCleanup = localStorage.getItem('marginalia_smart_pdf_cleanup') !== 'off';
const optionsModal = document.getElementById('optionsModal');
const aboutModal = document.getElementById('aboutModal');
const summaryModal = document.getElementById('summaryModal');
const paywallModal = document.getElementById('paywallModal');
const summaryTrialNotice = document.getElementById('summaryTrialNotice');
const summaryPreflight = document.getElementById('summaryPreflight');
const summaryPreflightEstimate = document.getElementById('summaryPreflightEstimate');
const summaryPreflightCap = document.getElementById('summaryPreflightCap');
const sumChapterBtn = document.getElementById('sumChapterBtn');
const sumKeyTakeawaysBtn = document.getElementById('sumKeyTakeawaysBtn');

// Profile Elements
const profileModal = document.getElementById('profileModal');
const profileModalAvatar = document.getElementById('profileModalAvatar');
const profileModalEmail = document.getElementById('profileModalEmail');
const profileModalTier = document.getElementById('profileModalTier');
const profileNeuralCount = document.getElementById('profileNeuralCount');
const profileNeuralProgress = document.getElementById('profileNeuralProgress');
const profileSummaryCount = document.getElementById('profileSummaryCount');
const profileRefillNote = document.getElementById('profileRefillNote');
const profileRefillBalance = document.getElementById('profileRefillBalance');
const profileRefillBalanceTopup = document.getElementById('profileRefillBalanceTopup');
const profileByokStatus = document.getElementById('profileByokStatus');
const profileOpenOptionsBtn = document.getElementById('profileOpenOptionsBtn');
const profileUpgradeBtn = document.getElementById('profileUpgradeBtn');
const profileSignOutBtn = document.getElementById('profileSignOutBtn');
const profileRetryBtn = document.getElementById('profileRetryBtn');
const showProfileRetry = (show) => { if (profileRetryBtn) profileRetryBtn.style.display = show ? '' : 'none'; };

// Auth Elements
const authModal = document.getElementById('authModal');
const authEmail = document.getElementById('authEmail');
const authPass = document.getElementById('authPass');
const authSignInBtn = document.getElementById('authSignInBtn');
const authSignUpBtn = document.getElementById('authSignUpBtn');
const authStatusAlert = document.getElementById('authStatusAlert');
const turnstileWrap = document.getElementById('turnstileWrap');
const turnstileWidgetEl = document.getElementById('turnstileWidget');
const turnstileFallback = document.getElementById('turnstileFallback');
const authLockoutNote = document.getElementById('authLockoutNote');
const authResetBtn = document.getElementById('authResetBtn');

const fontSelect = document.getElementById('fontSelect');
const fontSizeSelect = document.getElementById('fontSizeSelect');
const optionThemeSelect = document.getElementById('optionThemeSelect');
const highlightModeSelect = document.getElementById('highlightModeSelect');
const customOpenAiKeyInput = document.getElementById('customOpenAiKeyInput');
const customElevenKeyInput = document.getElementById('customElevenKeyInput');
const karaokeCalibrationSlider = document.getElementById('karaokeCalibrationSlider');
const syncCalibrationDisplay = document.getElementById('syncCalibrationDisplay');
const karaokeCalibrationContainer = document.getElementById('karaokeCalibrationContainer');
const saveOptionsBtn = document.getElementById('saveOptionsBtn');
const aiActionCapInput = document.getElementById('aiActionCapInput');
const audioCharCapInput = document.getElementById('audioCharCapInput');

// --- iOS AUDIO UNLOCK ---
// iOS only allows <audio>.play() from inside a tap. The neural engines fetch audio over the
// network first, so by the time play() runs the tap has expired. Fix: during the tap, play a
// silent clip on the SAME element; once unlocked, later play() calls on it are allowed.
let audioUnlocked = false;
let silentUnlockUrl = null;

function unlockAudioForIOS() {
  if (audioUnlocked) return;
  try {
    if (!silentUnlockUrl) silentUnlockUrl = makeSilentWavUrl();
    audioElement.src = silentUnlockUrl;
    const p = audioElement.play();
    if (p && typeof p.then === 'function') {
      p.then(() => {
        audioUnlocked = true;
        if (audioElement.src === silentUnlockUrl) audioElement.pause();
      }).catch(() => { });
    }
  } catch (e) { }
}

// Bumped on every stop/skip so late network responses and stale speech callbacks are ignored
let speakToken = 0;

function cancelAllSpeech() {
  stopBrowserSpeechKeepAlive();
  speakToken++;
  browserSpeechToken++; // late browser-speech callbacks from the cancelled chunk are now stale
  stopBrowserSpeechWatchdog();
  if (typeof wasmSessionId !== 'undefined') wasmSessionId++;
  currentUtterance = null;
  audioElement.onended = null;
  audioElement.ontimeupdate = null;
  audioElement.onloadedmetadata = null;
  browserSpeech.cancel();
  try { audioElement.pause(); } catch (e) { }
  if (typeof wasmActiveSourceNodes !== 'undefined' && wasmActiveSourceNodes) {
    wasmActiveSourceNodes.forEach((node) => {
      try { node.onended = null; node.stop(); node.disconnect(); } catch (e) {}
    });
    wasmActiveSourceNodes.clear();
  }
  if (typeof wasmScheduledChunks !== 'undefined') wasmScheduledChunks.clear();
  if (typeof wasmMediaStream !== 'undefined' && wasmMediaStream) {
    try { wasmMediaStream.element.pause(); } catch (e) { }
  }
  if (typeof wasmScheduledEndTime !== 'undefined') wasmScheduledEndTime = 0;
  if (typeof wasmClauseStreams !== 'undefined') {
    // Detach this session's schedulers; the already-received clauses stay for a replay.
    wasmClauseStreams.forEach((stream) => { stream.onChunk = null; stream.nextIndex = 1; });
  }
  if (typeof wasmTtsWorker !== 'undefined' && wasmTtsWorker) {
    try { wasmTtsWorker.postMessage({ type: 'cancel', sessionId: wasmSessionId }); } catch (e) {}
  }
  abortCloudPrefetch();
  cancelWordAnimation();
}

function applyChosenVoice(utter) {
  if (!utter) return;
  let voices = [];
  try {
    voices = (browserSpeech && typeof browserSpeech.getVoices === 'function') ? browserSpeech.getVoices() : [];
  } catch (e) { voices = []; }
  if (!voices || voices.length === 0) return; // keep the engine default
  try {
    const vp = (typeof voicePicker !== 'undefined') ? voicePicker : null;
    const val = vp ? vp.value : '';
    let v = null;
    if (val && val !== 'default') {
      v = voices.find(vx => (vx.voiceURI === val) || (`${vx.name}:::${vx.lang}` === val));
      // Graceful fallback when the saved voiceURI is missing on this device/browser.
      if (!v) v = voices[0];
    }
    if (v) { utter.voice = v; utter.lang = v.lang; }
  } catch (e) {
    // Never throw from voice application; fall back to the engine default.
  }
}

// --- MEDIA SESSION CONTROLLER (Lock Screen Audio) ---
var keepAliveAudio = null;

function makeSilentWavUrl() {
  const buf = encodeMonoWavBuffer(new Float32Array(8000), 8000);
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
}

function updateMediaMetadata() {
  if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
  try {
    const ch = getCurrentChapter();
    const docTitle = currentDocName || 'Marginalia Reader';
    const pageStr = (typeof bookPages !== 'undefined' && bookPages && bookPages.length > 0) ? `Page ${currentPage + 1} of ${bookPages.length}` : `Page ${currentPage + 1}`;
    const chapterStr = (ch && ch.title) ? ` · ${ch.title}` : '';
    navigator.mediaSession.metadata = new MediaMetadata({
      title: `${docTitle} (${pageStr}${chapterStr})`,
      artist: 'Marginalia Reader',
      album: docTitle,
      artwork: [
        { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
        { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' }
      ]
    });
  } catch (e) { console.warn('Media metadata failed:', e); }
}

function startBrowserSpeechKeepAlive() {
  try {
    if (!keepAliveAudio) {
      keepAliveAudio = new Audio(makeSilentWavUrl());
      keepAliveAudio.loop = true;
      keepAliveAudio.volume = 0.001;
    }
    const p = keepAliveAudio.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => { });
    }
  } catch (e) {
    console.warn('Keep-alive audio failed:', e);
  }
}

function stopBrowserSpeechKeepAlive() {
  if (keepAliveAudio) {
    try {
      keepAliveAudio.pause();
      keepAliveAudio.currentTime = 0;
    } catch (e) { }
  }
}

function syncMediaSessionState(playing) {
  if (!('mediaSession' in navigator)) return;
  try {
    navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
    // Studio plays through a standalone AudioContext, which iOS can suspend when the screen locks.
    // A looping silent <audio> element keeps the page's media session alive for it too.
    if (playing && (activeEngine === 'browser' || activeEngine === 'wasm')) {
      startBrowserSpeechKeepAlive();
      if (typeof resumeWasmMediaStreamAudio === 'function') resumeWasmMediaStreamAudio();
    } else {
      stopBrowserSpeechKeepAlive();
    }
  } catch (e) { }
}

function skipSentence(delta) {
  if (!bookPages || bookPages.length === 0) return;
  if (currentPage < 0) currentPage = 0;
  if (currentPage >= bookPages.length) currentPage = bookPages.length - 1;
  const wasPlaying = isPlaying;
  isPlaying = false;
  try { cancelAllSpeech(); } catch (e) {}
  document.querySelectorAll('.word.active-word').forEach(el => el.classList.remove('active-word'));
  if (typeof lastHighlightedWord !== 'undefined') lastHighlightedWord = -1;
  try { cancelWordAnimation(); } catch (e) {}

  const d = Number.isFinite(delta) ? delta : 0;
  let idx = currentSentenceIdx + d;
  const len = () => (bookPages[currentPage] || []).length;
  if (idx < 0) {
    if (currentPage > 0) { currentPage--; renderPage(currentPage); idx = Math.max(0, len() - 1); }
    else idx = 0;
  } else if (len() > 0 && idx >= len()) {
    if (currentPage < bookPages.length - 1) { currentPage++; renderPage(currentPage); idx = 0; }
    else idx = Math.max(0, len() - 1);
  }
  if (len() === 0) idx = 0;
  if (idx < 0) idx = 0;
  if (len() > 0 && idx >= len()) idx = len() - 1;
  currentSentenceIdx = idx;
  highlightActiveSentence();
  if (wasPlaying) { isPlaying = true; playCurrentSentence(); }
}

function playBookmarkChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    const now = ctx.currentTime;
    // Rising chime: D5 (587.33Hz) -> A5 (880.00Hz)
    osc.frequency.setValueAtTime(587.33, now);
    osc.frequency.exponentialRampToValueAtTime(880.00, now + 0.18);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.2, now + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.3);
    setTimeout(() => { try { ctx.close(); } catch (e) { } }, 500);
  } catch (e) {
    console.warn('Chime audio context error:', e);
  }
}

async function triggerHandsfreeBookmark() {
  const activeItem = bookPages[currentPage]?.[currentSentenceIdx];
  const snippet = typeof activeItem === 'string' ? activeItem : (activeItem?.caption || "Diagram");
  await saveBookmarkToDB(currentDocName, currentPage, currentSentenceIdx, snippet);
  syncBookmarksFromCloud();
  playBookmarkChime();
  showToast(`🔖 Bookmark saved: Page ${currentPage + 1}`);
}

let lastNextTrackTime = 0;
let prevBookmarkPage = 0;
let prevBookmarkSentence = 0;

function handleHandsfreeNextTrack() {
  const now = Date.now();
  if (now - lastNextTrackTime < 650) {
    // Rapid double-tap detected!
    lastNextTrackTime = 0;
    currentPage = prevBookmarkPage;
    currentSentenceIdx = prevBookmarkSentence;
    renderPage(currentPage);
    highlightActiveSentence();
    triggerHandsfreeBookmark();
    if (isPlaying) {
      cancelAllSpeech();
      playCurrentSentence();
    }
    return;
  }
  lastNextTrackTime = now;
  prevBookmarkPage = currentPage;
  prevBookmarkSentence = currentSentenceIdx;
  skipSentence(1);
}

(function registerMediaSessionHandlers() {
  if (!('mediaSession' in navigator)) return;
  const set = (action, fn) => { try { navigator.mediaSession.setActionHandler(action, fn); } catch (e) { } };
  set('play', () => {
    if (typeof isAudioDrillActive !== 'undefined' && isAudioDrillActive) {
      resumeAudioDrill();
    } else {
      if (!isPlaying) { if (activeEngine !== 'browser') unlockAudioForIOS(); isPlaying = true; playCurrentSentence(); }
    }
  });
  set('pause', () => {
    if (typeof isAudioDrillActive !== 'undefined' && isAudioDrillActive) {
      pauseAudioDrill();
    } else {
      stopAudio();
    }
  });
  set('stop', () => {
    if (typeof isAudioDrillActive !== 'undefined' && isAudioDrillActive) {
      stopAudioDrill();
    } else {
      stopAudio();
    }
  });
  set('previoustrack', () => {
    if (typeof isAudioDrillActive !== 'undefined' && isAudioDrillActive) {
      rateDrillCard(false);
    } else {
      skipSentence(-1);
    }
  });
  set('nexttrack', () => {
    if (typeof isAudioDrillActive !== 'undefined' && isAudioDrillActive) {
      rateDrillCard(true);
    } else {
      handleHandsfreeNextTrack();
    }
  });
  set('skipad', () => triggerHandsfreeBookmark());
  set('seekbackward', (details) => {
    if (typeof isAudioDrillActive !== 'undefined' && isAudioDrillActive) {
      rateDrillCard(false);
    } else {
      skipSentence(-1);
    }
  });
  set('seekforward', (details) => {
    if (typeof isAudioDrillActive !== 'undefined' && isAudioDrillActive) {
      rateDrillCard(true);
    } else {
      skipSentence(1);
    }
  });
})();

// --- TEXT SELECTION QUICK ACTIONS ---
function handleTextSelection() {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) {
    selectionPopover.style.display = 'none';
    return;
  }

  const text = sel.toString().trim();
  if (!text || text.length < 2) {
    selectionPopover.style.display = 'none';
    return;
  }

  currentSelectedText = text;

  let anchorElem = sel.anchorNode;
  while (anchorElem && (!anchorElem.classList || !anchorElem.classList.contains('sentence')) && anchorElem !== contentPane) {
    anchorElem = anchorElem.parentElement;
  }
  if (anchorElem && anchorElem.id && anchorElem.id.startsWith('sent-')) {
    const sId = parseInt(anchorElem.id.replace('sent-', ''), 10);
    currentSelectedSentenceIdx = isNaN(sId) ? currentSentenceIdx : sId;
  } else {
    currentSelectedSentenceIdx = currentSentenceIdx;
  }

  const range = sel.getRangeAt(0);
  const rect = range.getBoundingClientRect();
  const cardRect = contentPane.getBoundingClientRect();

  const popWidth = selectionPopover.offsetWidth || 220;
  const popHeight = selectionPopover.offsetHeight || 44;
  let left = rect.left + rect.width / 2 - cardRect.left - popWidth / 2;
  let top = rect.top - cardRect.top - popHeight - 8;
  left = Math.max(8, Math.min(left, cardRect.width - popWidth - 8));
  if (top < 8) top = rect.bottom - cardRect.top + 8;
  selectionPopover.style.left = `${left}px`;
  selectionPopover.style.top = `${top}px`;
  selectionPopover.style.display = 'flex';
}

contentPane.addEventListener('mouseup', handleTextSelection);
contentPane.addEventListener('touchend', () => setTimeout(handleTextSelection, 100));

document.addEventListener('selectionchange', () => {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed) {
    selectionPopover.style.display = 'none';
  }
});

// iOS silences/kills the system (browser) voice when the screen locks or the app is backgrounded,
// and can't be prevented from a web page. Neural voices play through an <audio> element, which
// iOS keeps alive on the lock screen. So: for the system voice, recover cleanly on return.
let hiddenAt = 0;
let lockHintShown = false;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    hiddenAt = (isPlaying && activeEngine === 'browser') ? Date.now() : 0;
    return;
  }
  // Mobile browsers throttle or suspend timers while backgrounded, so a minute sleep timer
  // may have elapsed without its interval firing. Re-check against the real wall clock now.
  if (sleepTimerMode !== 'off') {
    if (sleepTimerExpired()) fireSleepTimerEnd();
    else updateSleepTimerUI();
  }
  if (isPlaying && activeEngine === 'browser') {
    syncMediaSessionState(true);
    if (hiddenAt && Date.now() - hiddenAt > 1000) {
      // speech was likely cut off while hidden: restart the current sentence
      cancelAllSpeech();
      playCurrentSentence();
      if (!lockHintShown) {
        lockHintShown = true;
        showToast("The system voice pauses when the screen locks. Pick a neural voice for lock-screen listening.");
      }
    }
  } else if (isPlaying && activeEngine === 'wasm' && wasmAudioCtx && wasmAudioCtx.state === 'suspended') {
    // Returning from the lock screen: resume the context the scheduled clips belong to.
    wasmAudioCtx.resume().catch(() => { });
  }
  hiddenAt = 0;
});

btnSelectionSpeak.addEventListener('click', (e) => {
  e.stopPropagation();
  selectionPopover.style.display = 'none';
  if (!currentSelectedText) return;

  const wasBusy = browserSpeech.speaking || browserSpeech.pending;
  stopAudio();

  if (activeEngine === 'browser') {
    const utter = new SpeechSynthesisUtterance(currentSelectedText);
    utter.rate = playbackSpeed;
    utter.volume = playbackVolume;
    applyChosenVoice(utter);
    // iOS drops a speak() issued right after cancel(); give it a beat
    if (wasBusy) setTimeout(() => browserSpeech.speak(utter), 80);
    else browserSpeech.speak(utter);
  } else {
    unlockAudioForIOS();
    speakServerless(currentSelectedText, { standalone: true });
  }
});

btnSelectionDefine.addEventListener('click', async (e) => {
  e.stopPropagation();
  selectionPopover.style.display = 'none';
  const cleanWord = currentSelectedText.split(/\s+/)[0].replace(/[^a-zA-Z]/g, '').toLowerCase();
  if (!cleanWord) return;

  try {
    const res = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${cleanWord}`);
    if (!res.ok) throw new Error("No definition found.");
    const data = await res.json();
    const def = data[0]?.meanings[0]?.definitions[0]?.definition || "Definition not found.";
    const part = data[0]?.meanings[0]?.partOfSpeech || "";
    await saveVocabToDB({
      word: cleanWord,
      partOfSpeech: part,
      definition: def,
      bookTitle: currentDocName,
      context: currentSelectedText
    });
    alert(`📖 "${cleanWord}" (${part}):\n\n${def}\n\n✓ Saved to Study Kit vocabulary!`);
  } catch (err) {
    alert(`Could not find a dictionary entry for "${cleanWord}".`);
  }
});

if (btnSelectionHighlight) {
  btnSelectionHighlight.addEventListener('click', async (e) => {
    e.stopPropagation();
    selectionPopover.style.display = 'none';
    if (!currentSelectedText) return;

    await saveAnnotationToDB({
      bookTitle: currentDocName,
      page: currentPage,
      sentenceIdx: currentSelectedSentenceIdx,
      quoteText: currentSelectedText,
      noteText: '',
      color: 'amber'
    });
    await refreshCurrentDocAnnotations();
    renderPage(currentPage);
    showToast('Highlighted in Amber 🎨');
  });
}

function updateColorDotSelection(color) {
  if (!noteColorPicker) return;
  noteColorPicker.querySelectorAll('.color-dot-btn').forEach(btn => {
    const isMatch = btn.getAttribute('data-color') === color;
    btn.classList.toggle('active', isMatch);
    btn.style.border = isMatch ? '2px solid var(--text-main)' : '2px solid transparent';
  });
}

function openNoteModalForEdit(noteObj) {
  if (!noteObj || !noteModal) return;
  activeNoteEditingId = noteObj.id;
  selectedNoteColor = noteObj.color || 'amber';
  if (noteModalQuote) noteModalQuote.textContent = `"${noteObj.quoteText}"`;
  if (noteModalText) noteModalText.value = noteObj.noteText || '';
  updateColorDotSelection(selectedNoteColor);
  noteModal.style.display = 'flex';
  if (noteModalText) noteModalText.focus();
}

if (btnSelectionNote) {
  btnSelectionNote.addEventListener('click', (e) => {
    e.stopPropagation();
    selectionPopover.style.display = 'none';
    if (!currentSelectedText || !noteModal) return;

    activeNoteEditingId = null;
    selectedNoteColor = 'amber';
    if (noteModalQuote) noteModalQuote.textContent = `"${currentSelectedText}"`;
    if (noteModalText) noteModalText.value = '';
    updateColorDotSelection('amber');
    noteModal.style.display = 'flex';
    if (noteModalText) noteModalText.focus();
  });
}

if (noteColorPicker) {
  noteColorPicker.querySelectorAll('.color-dot-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      selectedNoteColor = btn.getAttribute('data-color') || 'amber';
      updateColorDotSelection(selectedNoteColor);
    });
  });
}

if (saveNoteBtn) {
  saveNoteBtn.addEventListener('click', async () => {
    const noteText = noteModalText ? noteModalText.value.trim() : '';
    if (!noteText) {
      showToast('Please type a note before saving.');
      return;
    }

    const fallbackQuote = (bookPages[currentPage] && typeof bookPages[currentPage][currentSelectedSentenceIdx] === 'string')
      ? bookPages[currentPage][currentSelectedSentenceIdx]
      : '';

    await saveAnnotationToDB({
      id: activeNoteEditingId,
      bookTitle: currentDocName,
      page: currentPage,
      sentenceIdx: currentSelectedSentenceIdx,
      quoteText: currentSelectedText || fallbackQuote,
      noteText,
      color: selectedNoteColor
    });

    closeModalById('noteModal');
    await refreshCurrentDocAnnotations();
    renderPage(currentPage);
    showToast(activeNoteEditingId ? 'Note updated 📝' : 'Note saved in margin 📝');
    activeNoteEditingId = null;
  });
}

btnSelectionCopy.addEventListener('click', (e) => {
  e.stopPropagation();
  selectionPopover.style.display = 'none';
  navigator.clipboard.writeText(currentSelectedText);
  alert("Text copied to clipboard!");
});

// --- ORIGINAL PDF PAGE VIEW CANVAS DRAWER ---
const pageViewToggleBtn = document.getElementById('pageViewToggleBtn');
const pageViewDrawer = document.getElementById('pageViewDrawer');
const pageViewCanvas = document.getElementById('pageViewCanvas');
const pageViewCloseBtn = document.getElementById('pageViewCloseBtn');
const pageViewPrevBtn = document.getElementById('pageViewPrevBtn');
const pageViewNextBtn = document.getElementById('pageViewNextBtn');
const pageViewZoomInBtn = document.getElementById('pageViewZoomInBtn');
const pageViewZoomOutBtn = document.getElementById('pageViewZoomOutBtn');
const pageViewZoomLevel = document.getElementById('pageViewZoomLevel');
const pageViewAutoFollow = document.getElementById('pageViewAutoFollow');
const pageViewIndicator = document.getElementById('pageViewIndicator');
const pageViewLoading = document.getElementById('pageViewLoading');

let currentPdfBinary = null;
let pageViewPdfDoc = null;
let pageViewRenderTask = null;
let pageViewCurrentPdfPage = 1;
let pageViewZoomScale = 1.0;

function mapBookPageToPdfPage(pageIdx) {
  if (!bookChapters || bookChapters.length === 0) return (pageIdx || 0) + 1;
  const currentCh = getCurrentChapter();
  const match = currentCh?.title?.match(/PDF Page (\d+)/i);
  if (match) return parseInt(match[1], 10);
  return (pageIdx || 0) + 1;
}

async function renderOriginalPdfPage(pageNum) {
  if (!pageViewPdfDoc) {
    if (!currentPdfBinary) return;
    try {
      const lib = await getPdfJs();
      if (!lib) return;
      pageViewPdfDoc = await lib.getDocument({ data: clonePdfData(currentPdfBinary) }).promise;
    } catch (err) {
      console.warn('Failed to load PDF document for Page View:', err);
      return;
    }
  }

  if (pageNum < 1) pageNum = 1;
  if (pageNum > pageViewPdfDoc.numPages) pageNum = pageViewPdfDoc.numPages;
  pageViewCurrentPdfPage = pageNum;

  // Cancel in-flight render task before starting a new one (memory & CPU optimization)
  if (pageViewRenderTask) {
    try { pageViewRenderTask.cancel(); } catch { }
    pageViewRenderTask = null;
  }

  if (pageViewLoading) pageViewLoading.style.display = 'block';
  if (pageViewIndicator) pageViewIndicator.textContent = `Page ${pageNum} of ${pageViewPdfDoc.numPages}`;
  if (pageViewZoomLevel) pageViewZoomLevel.textContent = `${Math.round(pageViewZoomScale * 100)}%`;

  try {
    const page = await pageViewPdfDoc.getPage(pageNum);
    if (!pageViewCanvas) return;
    const ctx = pageViewCanvas.getContext('2d');
    if (!ctx) return;

    const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    const container = document.getElementById('pageViewCanvasContainer');
    const containerWidth = (container && container.clientWidth ? container.clientWidth : 450) - 24;

    const unscaledViewport = page.getViewport({ scale: 1.0 });
    const fitScale = (containerWidth > 100 ? containerWidth / unscaledViewport.width : 1.0) * pageViewZoomScale;
    const viewport = page.getViewport({ scale: fitScale });

    pageViewCanvas.width = Math.floor(viewport.width * dpr);
    pageViewCanvas.height = Math.floor(viewport.height * dpr);
    pageViewCanvas.style.width = `${Math.floor(viewport.width)}px`;
    pageViewCanvas.style.height = `${Math.floor(viewport.height)}px`;

    ctx.save();
    ctx.scale(dpr, dpr);

    const task = page.render({
      canvasContext: ctx,
      viewport: viewport
    });
    pageViewRenderTask = task;

    await task.promise;
    pageViewRenderTask = null;
  } catch (err) {
    if (err?.name !== 'RenderingCancelledException') {
      console.warn('PDF original page render error:', err);
    }
  } finally {
    if (pageViewLoading) pageViewLoading.style.display = 'none';
  }
}

function openPageViewDrawer() {
  if (!currentPdfBinary) return;
  if (pageViewDrawer) pageViewDrawer.style.display = 'flex';
  const targetPage = mapBookPageToPdfPage(currentPage);
  renderOriginalPdfPage(targetPage);
}

function closePageViewDrawer() {
  if (pageViewRenderTask) {
    try { pageViewRenderTask.cancel(); } catch { }
    pageViewRenderTask = null;
  }
  if (pageViewDrawer) pageViewDrawer.style.display = 'none';

  // Release canvas dimensions to free mobile memory
  if (pageViewCanvas) {
    pageViewCanvas.width = 0;
    pageViewCanvas.height = 0;
    pageViewCanvas.style.width = '0px';
    pageViewCanvas.style.height = '0px';
  }
}

if (pageViewToggleBtn) {
  pageViewToggleBtn.addEventListener('click', () => {
    if (!pageViewDrawer || pageViewDrawer.style.display === 'none') {
      openPageViewDrawer();
    } else {
      closePageViewDrawer();
    }
  });
}

if (pageViewCloseBtn) {
  pageViewCloseBtn.addEventListener('click', () => closePageViewDrawer());
}

if (pageViewPrevBtn) {
  pageViewPrevBtn.addEventListener('click', () => {
    renderOriginalPdfPage(pageViewCurrentPdfPage - 1);
  });
}

if (pageViewNextBtn) {
  pageViewNextBtn.addEventListener('click', () => {
    renderOriginalPdfPage(pageViewCurrentPdfPage + 1);
  });
}

if (pageViewZoomInBtn) {
  pageViewZoomInBtn.addEventListener('click', () => {
    pageViewZoomScale = Math.min(3.0, pageViewZoomScale + 0.25);
    renderOriginalPdfPage(pageViewCurrentPdfPage);
  });
}

if (pageViewZoomOutBtn) {
  pageViewZoomOutBtn.addEventListener('click', () => {
    pageViewZoomScale = Math.max(0.5, pageViewZoomScale - 0.25);
    renderOriginalPdfPage(pageViewCurrentPdfPage);
  });
}

// --- IN-SITU AI READING COMPANION DRAWER (RIGHT) ---
const companionDrawer = document.getElementById('companionDrawer');
const companionOverlay = document.getElementById('companionOverlay');
const openCompanionBtn = document.getElementById('openCompanionBtn');
const closeCompanionBtn = document.getElementById('closeCompanionBtn');
const companionHeaderSub = document.getElementById('companionHeaderSub');
const companionContextText = document.getElementById('companionContextText');
const companionResponses = document.getElementById('companionResponses');
const companionInput = document.getElementById('companionInput');
const companionSendBtn = document.getElementById('companionSendBtn');
const btnSelectionCompanion = document.getElementById('btnSelectionCompanion');

if (btnSelectionCompanion) {
  btnSelectionCompanion.addEventListener('click', (e) => {
    e.stopPropagation();
    if (selectionPopover) selectionPopover.style.display = 'none';
    openCompanionDrawer(currentSelectedText);
  });
}

function isCompanionOpen() {
  return companionDrawer && companionDrawer.classList.contains('open');
}

function openCompanionDrawer(customText = null) {
  if (isDrawerOpen()) closeDrawer();
  const rawItem = customText || bookPages[currentPage]?.[currentSentenceIdx];
  const text = typeof rawItem === 'string' ? rawItem : (rawItem?.caption || "Current Section");

  if (companionContextText) {
    companionContextText.textContent = text ? `"${text}"` : 'No active passage selected.';
  }
  if (companionHeaderSub) {
    companionHeaderSub.textContent = `Page ${currentPage + 1} · In-situ reading context`;
  }
  if (companionDrawer) companionDrawer.classList.add('open');
  if (companionOverlay) companionOverlay.classList.add('active');
  if (companionInput) companionInput.focus();
}

function closeCompanionDrawer() {
  if (companionDrawer) companionDrawer.classList.remove('open');
  if (companionOverlay) companionOverlay.classList.remove('active');
}

async function askCompanion(mode = 'simplify', customQuestion = '') {
  const passage = companionContextText?.textContent?.replace(/^"|"$/g, '').trim() || '';
  if (!passage || passage === 'No active passage selected.') {
    showToast('Please open a document or select text to ask the reading companion.');
    return;
  }

  let userQuery = customQuestion;
  if (!userQuery) {
    if (mode === 'simplify') userQuery = 'Explain this passage in simple terms';
    else if (mode === 'socratic') userQuery = 'Give me Socratic questions to test comprehension';
    else if (mode === 'explain_terms') userQuery = 'Explain the key terms and concepts';
  }

  if (companionResponses) {
    const userBubble = document.createElement('div');
    userBubble.className = 'companion-bubble companion-bubble-user';
    userBubble.textContent = userQuery;
    companionResponses.appendChild(userBubble);

    const aiBubble = document.createElement('div');
    aiBubble.className = 'companion-bubble companion-bubble-ai';
    aiBubble.innerHTML = '<span style="color:var(--text-muted); font-style:italic;">Thinking…</span>';
    companionResponses.appendChild(aiBubble);
    companionResponses.scrollTop = companionResponses.scrollHeight;

    const customOpenAi = localStorage.getItem('marginalia_byok_openai') || '';
    const companionBudget = actionBudgetGate('ai', estimateAiAction(passage.length), { funded: !customOpenAi });
    if (!companionBudget.ok) {
      aiBubble.innerHTML = `<span style="color:#ef4444;">⚠️ ${escapeHtml(companionBudget.message)}</span>`;
      if (companionBudget.reason === 'low-balance') openPaywall();
      return;
    }

    try {
      const customOpenAi = getByokKey('openai');
      const token = await getFreshAuthToken();

      const headers = { 'Content-Type': 'application/json' };
      if (token) headers['Authorization'] = `Bearer ${token}`;
      if (customOpenAi) headers['x-custom-openai-key'] = customOpenAi;
      if (SUPABASE_PROJECT_URL && !SUPABASE_PROJECT_URL.includes("your-project")) {
        headers['x-supabase-url'] = SUPABASE_PROJECT_URL;
        headers['x-supabase-key'] = SUPABASE_ANON_KEY;
      }

      const res = await fetch('/api/summarize', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          text: passage,
          mode,
          question: customQuestion
        })
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        aiBubble.innerHTML = `<span style="color:#ef4444;">⚠️ ${escapeHtml(data.error || 'Could not complete request.')}</span>`;
        return;
      }

      const reply = data.summary || 'No response generated.';
      const paragraphs = reply.split('\n\n').filter(Boolean);
      aiBubble.innerHTML = paragraphs.map(p => `<p style="margin:0 0 0.5rem 0;">${escapeHtml(p)}</p>`).join('');
      recordActionUsage('ai', 1);

      if (data.summaries_remaining !== null && data.summaries_remaining !== undefined) {
        rememberQuota('ai', data.summaries_remaining);
        if (creditDisplay) creditDisplay.textContent = `${data.summaries_remaining} AI credits`;
      }
    } catch (err) {
      aiBubble.innerHTML = `<span style="color:#ef4444;">⚠️ ${escapeHtml(err.message || 'Network error.')}</span>`;
    } finally {
      companionResponses.scrollTop = companionResponses.scrollHeight;
    }
  }
}

if (openCompanionBtn) openCompanionBtn.addEventListener('click', () => openCompanionDrawer());
if (closeCompanionBtn) closeCompanionBtn.addEventListener('click', closeCompanionDrawer);
if (companionOverlay) companionOverlay.addEventListener('click', closeCompanionDrawer);

document.querySelectorAll('.companion-chip').forEach(chip => {
  chip.addEventListener('click', () => {
    const action = chip.dataset.action;
    askCompanion(action);
  });
});

if (companionSendBtn && companionInput) {
  const send = () => {
    const q = companionInput.value.trim();
    if (!q) return;
    companionInput.value = '';
    askCompanion('ask', q);
  };
  companionSendBtn.addEventListener('click', send);
  companionInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      send();
    }
  });
}

// --- DRAWER CONTROLLER ---
function isDrawerOpen() {
  return sideDrawer.classList.contains('open');
}

function setDrawerOpen(open) {
  if (open) {
    if ('inert' in sideDrawer) sideDrawer.inert = false;
    sideDrawer.setAttribute('aria-hidden', 'false');
    sideDrawer.classList.add('open');
    drawerOverlay.classList.add('active');
  } else {
    sideDrawer.classList.remove('open');
    drawerOverlay.classList.remove('active');
    sideDrawer.setAttribute('aria-hidden', 'true');
    // a closed drawer can't be tapped or focused, even while it slides away
    if ('inert' in sideDrawer) sideDrawer.inert = true;
  }
}
function openDrawer() {
  setDrawerOpen(true);
  renderContinueReading();
}
function closeDrawer() { setDrawerOpen(false); }
setDrawerOpen(false); // start closed

openDrawerBtn.addEventListener('click', openDrawer);
closeDrawerBtn.addEventListener('click', closeDrawer);
drawerOverlay.addEventListener('click', closeDrawer); // tap outside the drawer

// Safety net: choosing ANY item in the drawer closes it, so a menu entry can never leave the user behind an
// open drawer (even one added later or whose own handler fails). Only the theme toggle stays open on purpose.
sideDrawer.addEventListener('click', (e) => {
  const item = e.target.closest('.drawer-nav-item, .drawer-quick-btn, .drawer-header');
  if (!item || item.id === 'btnDrawerNightToggle') return;
  closeDrawer();
});

// Swipe left on the drawer or on the dimmed area to close it
(function setupDrawerSwipe() {
  let start = null;
  const begin = (e) => { const t = e.touches[0]; start = { x: t.clientX, y: t.clientY }; };
  const end = (e) => {
    if (!start) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - start.x, dy = t.clientY - start.y;
    start = null;
    if (dx < -60 && Math.abs(dx) > Math.abs(dy) * 1.5) closeDrawer();
  };
  [sideDrawer, drawerOverlay].forEach((el) => {
    el.addEventListener('touchstart', begin, { passive: true });
    el.addEventListener('touchend', end, { passive: true });
    el.addEventListener('touchcancel', () => { start = null; }, { passive: true });
  });
})();

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && isDrawerOpen() && !modalFocusStack.length) closeDrawer();
});
function handleViewportOrientationChange() {
  if (isDrawerOpen()) closeDrawer();
  if (typeof pageViewDrawer !== 'undefined' && pageViewDrawer && pageViewDrawer.style.display !== 'none' && typeof currentPdfBinary !== 'undefined' && currentPdfBinary) {
    setTimeout(() => {
      if (typeof renderOriginalPdfPage === 'function') renderOriginalPdfPage(pageViewCurrentPdfPage);
    }, 150);
  }
}
window.addEventListener('orientationchange', handleViewportOrientationChange);
if (typeof screen !== 'undefined' && screen.orientation && typeof screen.orientation.addEventListener === 'function') {
  screen.orientation.addEventListener('change', handleViewportOrientationChange);
}

// --- INSTALL AS APP ---
//
// Installing is offered only after a reader has opened a document. Earlier than that it asks them to
// put an app they have never used on their home screen, and it competes with the one thing the page
// is for. Afterwards it is the natural next step: offline reading, audio that keeps playing, and the
// Android share sheet.
let deferredInstallPrompt = null;
const isStandaloneApp = () =>
  window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
const isIOSDevice = () =>
  /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isAndroidDevice = () => /android/i.test(navigator.userAgent || '');

const READ_A_DOC_KEY = 'marginalia_read_a_document';
const INSTALL_INVITED_KEY = 'marginalia_install_invited';

function hasReadADocument() {
  try { return localStorage.getItem(READ_A_DOC_KEY) === '1'; } catch { return false; }
}

/** True the first time it is called for a key; the one-shot marker for "we already offered this". */
function takeOnce(key) {
  try {
    if (localStorage.getItem(key) === '1') return false;
    localStorage.setItem(key, '1');
    return true;
  } catch { return false; }
}

// Android / desktop Chrome hand us a prompt we can trigger from our own button
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
});

function showStepsModal(title, steps) {
  const overlay = document.createElement('div');
  overlay.style.cssText = 'position:fixed; inset:0; z-index:10000; background:rgba(0,0,0,0.6); display:flex; align-items:center; justify-content:center; padding:calc(1rem + var(--safe-top)) 1rem calc(1rem + var(--safe-bottom));';
  const card = document.createElement('div');
  card.style.cssText = 'background:var(--panel-bg); color:var(--text-main); border:1px solid var(--border); border-radius:14px; padding:1.1rem 1.2rem; max-width:340px; width:100%; box-shadow:0 10px 30px rgba(0,0,0,0.45);';
  const h = document.createElement('div');
  h.textContent = title;
  h.style.cssText = 'font-weight:700; font-size:1.05rem; margin-bottom:0.7rem;';
  const ol = document.createElement('ol');
  ol.style.cssText = 'margin:0 0 1rem 1.2rem; padding:0; font-size:0.92rem; line-height:1.6;';
  steps.forEach(t => { const li = document.createElement('li'); li.textContent = t; ol.appendChild(li); });
  const ok = document.createElement('button');
  ok.textContent = 'Got it';
  ok.style.cssText = 'width:100%; padding:0.7rem; border:none; border-radius:10px; background:var(--accent, #38bdf8); color:#fff; font-weight:600; font-size:0.95rem; cursor:pointer;';
  const close = () => overlay.remove();
  ok.addEventListener('click', close);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
  card.append(h, ol, ok);
  overlay.appendChild(card);
  document.body.appendChild(overlay);
}

let installDrawerItem = null;

function revealInstallEntry() {
  if (installDrawerItem && !isStandaloneApp()) installDrawerItem.style.display = 'flex';
}

/**
 * Called from every path that loads a document into the reader: a file, an article URL, a shared
 * pack. That first document is the moment installing can mean something, so it is also the moment
 * the offer appears — once, and never again on this device.
 */
function markDocumentRead() {
  if (isStandaloneApp()) return;
  try { localStorage.setItem(READ_A_DOC_KEY, '1'); } catch { }
  revealInstallEntry();
  if (takeOnce(INSTALL_INVITED_KEY)) showInstallInvite();
}

/** A single, dismissible offer that sits above the reader dock rather than over the page. */
function showInstallInvite() {
  if (document.getElementById('installInvite')) return;

  const card = document.createElement('div');
  card.id = 'installInvite';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-label', 'Install Marginalia');
  card.style.cssText = [
    'position:fixed', 'left:50%', 'transform:translateX(-50%)',
    // 124px clears the floating player dock (the reader reserves 120px + the safe area for it), so
    // the offer never covers the play button.
    'bottom:calc(124px + var(--safe-bottom))', 'z-index:9999',
    'width:min(430px, calc(100vw - 1.6rem))',
    'display:flex', 'align-items:center', 'gap:0.7rem',
    'padding:0.8rem 0.85rem',
    'background:var(--panel-bg)', 'color:var(--text-main)',
    'border:1px solid var(--border)', 'border-radius:14px',
    'box-shadow:0 12px 30px rgba(0,0,0,0.35)'
  ].join(';');

  const copy = document.createElement('div');
  copy.style.cssText = 'flex:1; min-width:0;';
  const heading = document.createElement('div');
  heading.textContent = 'Keep Marginalia on your phone';
  heading.style.cssText = 'font-weight:700; font-size:0.92rem; margin-bottom:0.15rem;';
  const sub = document.createElement('div');
  sub.textContent = 'Read offline, keep audio playing, and share PDFs straight into the app.';
  sub.style.cssText = 'font-size:0.8rem; line-height:1.45; color:var(--text-muted);';
  copy.append(heading, sub);

  const install = document.createElement('button');
  install.type = 'button';
  install.textContent = 'Install';
  install.style.cssText = 'flex-shrink:0; padding:0.55rem 0.85rem; border:none; border-radius:10px; background:var(--accent-fill); color:#fff; font-weight:600; font-size:0.85rem; cursor:pointer;';

  const dismiss = document.createElement('button');
  dismiss.type = 'button';
  dismiss.setAttribute('aria-label', 'Dismiss');
  dismiss.textContent = '×';
  dismiss.style.cssText = 'flex-shrink:0; width:1.9rem; height:1.9rem; border:none; background:transparent; color:var(--text-muted); font-size:1.2rem; line-height:1; cursor:pointer;';

  const close = () => card.remove();
  dismiss.addEventListener('click', close);
  // One implementation of "offer the prompt, or explain the browser's route": the drawer entry.
  install.addEventListener('click', () => { close(); installDrawerItem?.click(); });

  card.append(copy, install, dismiss);
  document.body.appendChild(card);
}

(function setupInstallDrawerItem() {
  // The page already has an (initially hidden) #navInstallPwa drawer item: use it, don't add a second one
  const existing = document.getElementById('navInstallPwa');
  if (isStandaloneApp()) { if (existing) existing.remove(); return; } // already installed

  let item = existing;
  if (!item) {
    const body = sideDrawer && sideDrawer.querySelector('.drawer-body');
    if (!body) return;
    item = document.createElement('div');
    item.className = 'drawer-nav-item';
    item.id = 'navInstallPwa';
    item.innerHTML = '<span aria-hidden="true"><svg class="ui-icon" aria-hidden="true"><use href="icons/ui-sprite.svg#i-install"/></svg></span><span>Install App</span>';
    body.appendChild(item);
  }
  installDrawerItem = item;
  // Hidden until a document has been opened; iPhone never fires the install event, so the entry (and
  // its instructions) is the only route there.
  item.style.display = hasReadADocument() ? 'flex' : 'none';

  item.addEventListener('click', async () => {
    closeDrawer();
    if (deferredInstallPrompt) {
      const promptEvent = deferredInstallPrompt;
      deferredInstallPrompt = null; // a prompt can only be used once
      try {
        promptEvent.prompt();
        await promptEvent.userChoice;
      } catch (e) { }
      return;
    }
    if (isIOSDevice()) {
      showStepsModal('Install Marginalia', [
        'Tap the Share button (the square with an arrow) in your browser.',
        'Scroll down and tap "Add to Home Screen".',
        'Tap "Add". Marginalia will open like a normal app.'
      ]);
    } else {
      showStepsModal('Install Marginalia', [
        'Open your browser menu (the ⋮ or ⋯ button).',
        'Tap "Install app" or "Add to Home screen".',
        'Confirm. Marginalia will open like a normal app.'
      ]);
    }
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    installDrawerItem = null;
    item.remove();
    showToast('Marginalia installed 🎉 — share any PDF from WhatsApp straight into it.');
  });
})();

// --- REFERRALS ---
//
// A share link carries ?ref=CODE. The code is parked until the reader is signed in, because credit
// can only be granted to an account, and it is stripped from the address bar straight away so it is
// not passed on to whoever they later share the page with.
const REFERRAL_PENDING_KEY = 'marginalia_pending_referral';
const referralModal = document.getElementById('referralModal');
const referralLinkInput = document.getElementById('referralLinkInput');
const referralStatus = document.getElementById('referralStatus');
const referralCodeInput = document.getElementById('referralCodeInput');
const referralRedeemStatus = document.getElementById('referralRedeemStatus');
const btnCopyReferralLink = document.getElementById('btnCopyReferralLink');
const btnRedeemReferral = document.getElementById('btnRedeemReferral');

function captureReferralCode() {
  try {
    const params = new URLSearchParams(window.location.search);
    const code = (params.get('ref') || '').trim();
    if (!code) return;
    localStorage.setItem(REFERRAL_PENDING_KEY, code.toUpperCase());
    params.delete('ref');
    const rest = params.toString();
    window.history.replaceState({}, '', window.location.pathname + (rest ? `?${rest}` : '') + window.location.hash);
  } catch (e) { /* private mode: the code is simply not remembered */ }
}

function forgetPendingReferral() {
  try { localStorage.removeItem(REFERRAL_PENDING_KEY); } catch (e) { }
}

/** Redeem one code for the signed-in account. The server owns every rule; this only reports. */
async function redeemReferralCode(code) {
  const token = await getFreshAuthToken();
  if (!token) return { ok: false, error: 'Sign in to use an invite code.' };

  let data = {};
  try {
    const res = await fetch('/api/referral', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ code })
    });
    data = await res.json().catch(() => ({}));
    if (!res.ok) {
      // A code that will never work for this account (already used one, bad code, cap reached) is
      // forgotten rather than retried on every launch.
      if (res.status === 400 || res.status === 404 || res.status === 409) forgetPendingReferral();
      return { ok: false, error: data.error || 'Could not redeem that code.' };
    }
  } catch (err) {
    return { ok: false, error: 'Could not reach the server. Please try again.' };
  }

  forgetPendingReferral();
  return { ok: true, chars: Number(data.chars) || 5000 };
}

/** Apply a parked invite once the reader is signed in (after a sign-up, or on a later visit). */
async function redeemPendingReferral() {
  let code = '';
  try { code = localStorage.getItem(REFERRAL_PENDING_KEY) || ''; } catch (e) { }
  if (!code) return;
  if (!(await isUserSignedIn())) return; // stays parked until there is an account to credit
  const result = await redeemReferralCode(code).catch(() => ({ ok: false }));
  if (result.ok) showToast(`✓ Invite applied — +${result.chars.toLocaleString()} characters added.`);
}

async function loadReferralPanel() {
  referralStatus.textContent = 'Loading your invite link…';
  try {
    const token = await getFreshAuthToken();
    const res = await fetch('/api/referral', { headers: { Authorization: `Bearer ${token}` } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Could not load your invite link.');
    referralLinkInput.value = data.link || '';
    const earned = (Number(data.credited) || 0) * (Number(data.chars) || 0);
    referralStatus.textContent = data.credited
      ? `${data.credited} of ${data.cap} friends joined · ${earned.toLocaleString()} characters earned`
      : `No friends yet — up to ${data.cap} can credit you ${Number(data.chars).toLocaleString()} each`;
  } catch (err) {
    referralLinkInput.value = '';
    referralStatus.textContent = err.message;
  }
}

async function openReferralModal() {
  closeDrawer();
  if (!(await isUserSignedIn())) { openSignInDialog(); return; }
  if (!referralModal) return;
  referralModal.style.display = 'flex';
  if (referralRedeemStatus) referralRedeemStatus.style.display = 'none';
  loadReferralPanel();
}

if (document.getElementById('navReferral')) {
  document.getElementById('navReferral').addEventListener('click', openReferralModal);
}

if (btnCopyReferralLink) {
  btnCopyReferralLink.addEventListener('click', async () => {
    const link = referralLinkInput.value;
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      showToast('✓ Invite link copied.');
    } catch (e) {
      // Clipboard access needs a secure context; the input is already selected for a manual copy.
      referralLinkInput.select();
      showToast('Press Ctrl/Cmd + C to copy your link.');
    }
  });
}

if (btnRedeemReferral) {
  btnRedeemReferral.addEventListener('click', async () => {
    const code = (referralCodeInput.value || '').trim().toUpperCase();
    if (!code) return;
    btnRedeemReferral.disabled = true;
    referralRedeemStatus.style.display = '';
    referralRedeemStatus.textContent = 'Checking…';
    try {
      const result = await redeemReferralCode(code);
      referralRedeemStatus.textContent = result.ok
        ? `✓ Added ${result.chars.toLocaleString()} characters to your account.`
        : result.error;
      if (result.ok) {
        referralCodeInput.value = '';
        showToast(`✓ Invite applied — +${result.chars.toLocaleString()} characters added.`);
        loadReferralPanel();
      }
    } finally {
      btnRedeemReferral.disabled = false;
    }
  });
}

const FIRST_RUN_TOUR_KEY = 'marginalia_first_run_tour_seen';
const firstRunTourModal = document.getElementById('firstRunTourModal');
const closeFirstRunTourBtn = document.getElementById('closeFirstRunTourBtn');

function showFirstRunTour() {
  if (!firstRunTourModal) return;
  try { if (localStorage.getItem(FIRST_RUN_TOUR_KEY) === '1') return; } catch (e) { }
  firstRunTourModal.style.display = 'flex';
}

function hideFirstRunTour() {
  if (firstRunTourModal) firstRunTourModal.style.display = 'none';
  try { localStorage.setItem(FIRST_RUN_TOUR_KEY, '1'); } catch (e) { }
}

if (closeFirstRunTourBtn) closeFirstRunTourBtn.addEventListener('click', hideFirstRunTour);
if (firstRunTourModal) firstRunTourModal.addEventListener('click', (e) => {
  if (e.target === firstRunTourModal) hideFirstRunTour();
});

// Show the tour once on a fresh device. Defer so the first paint is not blocked.
setTimeout(showFirstRunTour, 800);

// Privacy-safe, opt-in error reporting: only a minimal, non-identifying record is sent, and only

// --- READING INSIGHTS ---
const READING_INSIGHTS_KEY = 'marginalia_reading_insights';
function loadReadingInsights() {
  try {
    const raw = localStorage.getItem(READING_INSIGHTS_KEY);
    if (!raw) return { days: {}, completed: 0, completedTitles: [] };
    const parsed = JSON.parse(raw);
    return {
      days: parsed && parsed.days ? parsed.days : {},
      completed: Number(parsed && parsed.completed) || 0,
      completedTitles: Array.isArray(parsed && parsed.completedTitles) ? parsed.completedTitles : []
    };
  } catch (e) {
    return { days: {}, completed: 0, completedTitles: [] };
  }
}
function saveReadingInsights(data) {
  try { localStorage.setItem(READING_INSIGHTS_KEY, JSON.stringify(data)); } catch (e) { }
}
function readingInsightsToday() {
  const key = new Date().toISOString().slice(0, 10);
  const data = loadReadingInsights();
  return data.days[key] || { minutes: 0, pages: 0 };
}
function recordReadingMinute() {
  if (!bookPages || !bookPages.length) return;
  const data = loadReadingInsights();
  const key = new Date().toISOString().slice(0, 10);
  data.days[key] = data.days[key] || { minutes: 0, pages: 0 };
  data.days[key].minutes += 1;
  saveReadingInsights(data);
}
function recordReadingPage() {
  if (!bookPages || !bookPages.length) return;
  const data = loadReadingInsights();
  const key = new Date().toISOString().slice(0, 10);
  data.days[key] = data.days[key] || { minutes: 0, pages: 0 };
  data.days[key].pages += 1;
  if (currentPage === bookPages.length - 1 && currentDocName) {
    data.completedTitles = data.completedTitles || [];
    if (!data.completedTitles.includes(currentDocName)) {
      data.completedTitles.push(currentDocName);
      data.completed = (data.completed || 0) + 1;
    }
  }
  saveReadingInsights(data);
}
function getReadingGoal() {
  const v = parseInt(localStorage.getItem('marginalia_reading_goal') || '20', 10);
  return Number.isFinite(v) && v > 0 ? v : 20;
}
function setReadingGoal(v) {
  const n = parseInt(v, 10);
  if (Number.isFinite(n) && n > 0) localStorage.setItem('marginalia_reading_goal', String(n));
}
function getReadingStreak() {
  const data = loadReadingInsights();
  const today = new Date();
  let streak = 0;
  for (let i = 0; i < 365; i++) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    const k = d.toISOString().slice(0, 10);
    const day = data.days && data.days[k];
    if (day && (Number(day.minutes) || 0) > 0) {
      streak += 1;
    } else if (i === 0) {
      // Today may not have a reading minute yet; do not break the streak for that.
    } else {
      break;
    }
  }
  return streak;
}
function updateReadingInsightsUI() {
  const el = document.getElementById('readingInsightsText');
  if (!el) return;
  const data = loadReadingInsights();
  const key = new Date().toISOString().slice(0, 10);
  const today = data.days[key] || { minutes: 0, pages: 0 };
  const totalMinutes = Object.values(data.days).reduce((sum, d) => sum + (Number(d && d.minutes) || 0), 0);
  const goal = getReadingGoal();
  el.textContent = `Today: ${today.minutes}/${goal} min, ${today.pages} pages. Streak: ${getReadingStreak()} day(s). Completed books: ${data.completed || 0}. All-time: ${totalMinutes} min.`;
  const input = document.getElementById('readingGoalInput');
  if (input && document.activeElement !== input) input.value = goal;
  const history = document.getElementById('readingInsightsHistory');
  if (history) {
    history.innerHTML = '';
    const days = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(); d.setDate(d.getDate() - i);
      const k = d.toISOString().slice(0, 10);
      days.push({ k, minutes: (data.days[k] && data.days[k].minutes) || 0 });
    }
    const max = Math.max(goal, ...days.map((d) => d.minutes), 1);
    days.forEach((d) => {
      const bar = document.createElement('div');
      bar.style.flex = '1';
      bar.style.height = Math.max(2, (d.minutes / max) * 44) + 'px';
      bar.style.background = d.minutes >= goal ? 'var(--accent)' : 'var(--border)';
      bar.style.borderRadius = '3px';
      bar.title = `${d.k}: ${d.minutes} min`;
      history.appendChild(bar);
    });
  }
}

setInterval(() => { if (document.visibilityState !== 'visible') return; recordReadingMinute(); updateReadingInsightsUI(); }, 60000);

const readingGoalInput = document.getElementById('readingGoalInput');
if (readingGoalInput) {
  readingGoalInput.addEventListener('change', () => { setReadingGoal(readingGoalInput.value); updateReadingInsightsUI(); });
}

// The Android share sheet is invisible until someone uses it, so the drawer names it and the import
// modal says it where files are chosen — but only where it can work: a share target needs the
// installed app, and only Android lists it.
(function setupShareIntoDrawerItem() {
  const item = document.getElementById('navShareInto');
  const hint = document.getElementById('shareIntoHint');
  if (!item) return;
  if (!isStandaloneApp() || !isAndroidDevice()) { item.remove(); hint?.remove(); return; }
  item.style.display = 'flex';
  if (hint) hint.style.display = 'block';
  item.addEventListener('click', () => {
    closeDrawer();
    showStepsModal('Share a file into Marginalia', [
      'In WhatsApp, Files or Gmail, long-press the PDF (or any document).',
      'Tap Share, then choose Marginalia.',
      'The document opens straight in the reader — no download, no upload.'
    ]);
  });
})();

// --- SHELF & RECENT MODALS ---

// How far through a saved book the reader is, measured in words rather than pages: every page is
// five sentences, so "page 4 of 12" says nothing about how much reading is left. The minutes use
// MS_PER_WORD, the same pace the player dock estimates with, so the two clocks agree.
function shelfReadingMomentum(book) {
  const pages = book && Array.isArray(book.pages) ? book.pages : [];
  const wordsIn = (items) => (items || []).reduce((sum, item) => sum + countWordsInItem(item), 0);

  const totalWords = pages.reduce((sum, items) => sum + wordsIn(items), 0);
  const page = Number(book && book.currentPage) || 0;
  let readWords = 0;
  for (let p = 0; p < page && p < pages.length; p++) readWords += wordsIn(pages[p]);
  const activePage = pages[page] || [];
  const sentence = Number(book && book.currentSentenceIdx) || 0;
  for (let s = 0; s < sentence && s < activePage.length; s++) readWords += countWordsInItem(activePage[s]);

  const percent = totalWords > 0 ? Math.min(100, Math.round((readWords / totalWords) * 100)) : 0;
  const minutesLeft = Math.ceil(((totalWords - readWords) * MS_PER_WORD) / 60000);
  let label;
  if (totalWords === 0) label = 'Not started';
  else if (minutesLeft <= 0) label = 'Finished';
  else if (minutesLeft < 60) label = `${percent}% read · ~${minutesLeft} min left`;
  else label = `${percent}% read · ~${Math.floor(minutesLeft / 60)}h ${minutesLeft % 60}m left`;

  return { percent, label };
}

// Opening a saved book is the same action whether it comes from the shelf list, the drawer's
// continue card or the shelf's resume row, so it lives in one place.
async function openShelfBook(book) {
  stopAudio();
  bookPages = repairSavedPages(book.pages);
  bookChapters = (book.chapters || [{ title: "Beginning", pageIndex: 0 }])
    .map(ch => ({ ...ch, title: repairMojibake(ch.title) }));
  if (sleepTimerMode === 'chapter') clearSleepTimer(); // saved chapter boundary belongs to the old document
  currentDocName = book.title;
  currentPage = book.currentPage || 0;
  currentSentenceIdx = book.currentSentenceIdx || 0;
  docTitle.textContent = currentDocName;

  const pdfBinary = book.originalPdf || (book.hasPdf ? await getPdfBinaryFromDB(book.title) : null);
  if (pdfBinary) {
    currentPdfBinary = pdfBinary;
    pageViewPdfDoc = null;
    if (pageViewToggleBtn) pageViewToggleBtn.style.display = 'inline-flex';
  } else {
    currentPdfBinary = null;
    pageViewPdfDoc = null;
    if (pageViewToggleBtn) pageViewToggleBtn.style.display = 'none';
    closePageViewDrawer();
  }

  shelfModal.style.display = 'none';
  refreshCurrentDocAnnotations().then(() => renderPage(currentPage));
}

// The book the reader was last in: the most recently updated one that actually has pages. Sorting
// here rather than trusting the caller keeps the contract with the name, whatever order the shelf
// arrives in; the filter copies first so the caller's list is left alone.
function lastReadBook(books) {
  return (books || [])
    .filter((book) => Array.isArray(book.pages) && book.pages.length > 0)
    .sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0))[0] || null;
}

function buildContinueCard(book, options = {}) {
  const momentum = shelfReadingMomentum(book);
  const page = (Number(book.currentPage) || 0) + 1;
  // The drawer is 290px wide: keep its line to what fits instead of wrapping under the progress bar.
  const progress = options.compact
    ? `${momentum.percent}% read`
    : momentum.label;
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'continue-card';
  card.innerHTML = `
    <span class="continue-card-icon" aria-hidden="true"><svg class="ui-icon"><use href="icons/ui-sprite.svg#i-book-open"/></svg></span>
    <span class="continue-card-body">
      <span class="continue-card-kicker">Continue reading</span>
      <span class="continue-card-title">${escapeHtml(book.title)}</span>
      <span class="continue-card-sub">Page ${page} of ${book.pages.length} · ${escapeHtml(progress)}</span>
      <span class="shelf-progress-track" role="img" aria-label="${momentum.percent}% read"><span class="shelf-progress-fill" style="width:${momentum.percent}%"></span></span>
    </span>
    <svg class="ui-icon continue-card-arrow" aria-hidden="true"><use href="icons/ui-sprite.svg#i-arrow-right"/></svg>
  `;
  card.addEventListener('click', () => {
    closeDrawer();
    openShelfBook(book);
  });
  return card;
}

// Deleting a saved book is offered from both the resume row and the list row.
async function removeShelfBook(book, mode) {
  if (!confirm(`Remove "${book.title}" from My Shelf?`)) return;
  if (book.title === SAMPLE_DOC_TITLE) await metaWrite(SAMPLE_REMOVED_KEY, true);
  await deleteBookFromShelf(book.id, book.title);
  // The local delete is already done: the cloud row follows in the background so the shelf refresh
  // never waits on auth or the network.
  removeCloudProgressForBook(book.title);
  showShelfModal(mode);
}

// The shelf's resume card keeps its delete control beside it: nesting a button inside the card's own
// <button> would be invalid markup.
function buildShelfResumeRow(book, mode) {
  const row = document.createElement('div');
  row.className = 'shelf-resume-row';
  row.appendChild(buildContinueCard(book));

  const del = document.createElement('button');
  del.type = 'button';
  del.className = 'shelf-delete-btn';
  del.title = 'Delete document';
  del.innerHTML = '<svg class="ui-icon" aria-hidden="true"><use href="icons/ui-sprite.svg#i-trash"/></svg>';
  del.addEventListener('click', () => removeShelfBook(book, mode));
  row.appendChild(del);
  return row;
}

// Re-read on every drawer open, so deleting a book, switching accounts or syncing a newer position
// is reflected the next time the menu appears.
async function renderContinueReading() {
  const slot = document.getElementById('continueReadingSlot');
  if (!slot) return;
  const book = lastReadBook(await getAllBooksFromShelf());
  slot.replaceChildren(...(book ? [buildContinueCard(book, { compact: true })] : []));
}

async function showShelfModal(mode = "shelf", options = {}) {
  if (typeof ensureSupabaseClient === 'function') await ensureSupabaseClient();
  closeDrawer();
  // Render from local data first. The shelf has to open instantly even with no network or a stalled
  // auth refresh; the cloud pull runs after the list is on screen (end of this function).
  const books = await getAllBooksFromShelf();
  shelfModalTitle.innerHTML = mode === "recent"
    ? '<svg class="ui-icon" aria-hidden="true"><use href="icons/ui-sprite.svg#i-clock"/></svg> Recent list'
    : '<svg class="ui-icon" aria-hidden="true"><use href="icons/ui-sprite.svg#i-library"/></svg> My Shelf';
  shelfModalList.innerHTML = '';

  if (books.length === 0) {
    shelfModalList.innerHTML = '<div style="text-align:center; padding:2rem; color:var(--text-muted); font-size:0.85rem;">No books saved yet. Tap "Open" to load a file, or try the 3-minute sample above.</div>';
  } else {
    const continueBook = lastReadBook(books);
    if (continueBook) shelfModalList.appendChild(buildShelfResumeRow(continueBook, mode));

    // The resume card above already is that book; listing it again underneath would show one title
    // twice in the same modal.
    const listedBooks = books.filter((book) => book !== continueBook);
    const displayBooks = mode === "recent" ? listedBooks.slice(0, 5) : listedBooks;
    displayBooks.forEach(b => {
      const momentum = shelfReadingMomentum(b);
      const card = document.createElement('div');
      card.className = 'shelf-card';
      card.innerHTML = `
        <div class="shelf-card-info">
          <span class="shelf-card-title">${escapeHtml(b.title)}</span>
          <span class="shelf-card-sub">Page ${(b.currentPage || 0) + 1} of ${b.pages.length} · ${escapeHtml(momentum.label)}</span>
          <span class="shelf-progress-track" role="img" aria-label="${momentum.percent}% read"><span class="shelf-progress-fill" style="width:${momentum.percent}%"></span></span>
        </div>
        <div class="shelf-action-group">
          <button class="shelf-delete-btn" title="Delete document"><svg class="ui-icon" aria-hidden="true"><use href="icons/ui-sprite.svg#i-trash"/></svg></button>
          <span style="font-size:0.8rem; color:var(--accent); font-weight:600; padding:0.2rem 0.4rem;">Open →</span>
        </div>
      `;

      const delBtn = card.querySelector('.shelf-delete-btn');
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        removeShelfBook(b, mode);
      });

      card.addEventListener('click', () => openShelfBook(b));

      shelfModalList.appendChild(card);
    });
  }
  shelfModal.style.display = 'flex';
  applyStorageScopeLabels();
  reportStorageUsage();
  // Only worth asking the browser to protect once there is a shelf to protect.
  if (books.length > 0) requestPersistentStorage().then(() => reportStorageUsage());

  if (!options.skipCloudSync) {
    // Background reconcile. A pull that stalls (dead network, hanging token refresh) can only leave
    // this view's positions stale; it can never hold the shelf shut. Re-render only when a cloud
    // position actually won, and only while the shelf is still the visible modal.
    restoreProgressFromCloud()
      .then((result) => {
        if (result.adopted > 0 && shelfModal.style.display !== 'none') {
          showShelfModal(mode, { skipCloudSync: true });
        }
      })
      .catch(() => { });
  }
}

navRecentList.addEventListener('click', () => showShelfModal("recent"));
navMyShelf.addEventListener('click', () => showShelfModal("shelf"));

// One tap from the reading view back into the library, for returning readers who should not have
// to open the menu to find the book they were in the middle of.
const openShelfBtn = document.getElementById('openShelfBtn');
if (openShelfBtn) openShelfBtn.addEventListener('click', () => showShelfModal('shelf'));
const listenSampleNowBtn = document.getElementById('listenSampleNowBtn');
if (listenSampleNowBtn) listenSampleNowBtn.addEventListener('click', () => { closeDrawer(); openSampleNow(); });

// Reading progress hairline under the header: the always-visible answer to "how far in am I?".
const readingProgressBar = document.getElementById('readingProgressBar');
const readingScroller = document.querySelector('main');
if (readingProgressBar && readingScroller) {
  let progressFrame = 0;
  const paintReadingProgress = () => {
    progressFrame = 0;
    const max = readingScroller.scrollHeight - readingScroller.clientHeight;
    const pct = max > 0 ? Math.min(100, Math.max(0, (readingScroller.scrollTop / max) * 100)) : 0;
    readingProgressBar.style.width = `${pct}%`;
  };
  readingScroller.addEventListener('scroll', () => {
    if (!progressFrame) progressFrame = requestAnimationFrame(paintReadingProgress);
  }, { passive: true });
  paintReadingProgress();
}

const importModal = document.getElementById('importModal');
const importChooseFileBtn = document.getElementById('importChooseFileBtn');
const importArticleUrlInput = document.getElementById('importArticleUrlInput');
const importArticleBtn = document.getElementById('importArticleBtn');
const importArticleStatus = document.getElementById('importArticleStatus');

function openImportModal() {
  if (importModal) {
    if (importArticleUrlInput) importArticleUrlInput.value = '';
    if (importArticleStatus) {
      importArticleStatus.style.display = 'none';
      importArticleStatus.textContent = '';
    }
    importModal.style.display = 'flex';
  }
}

navUploadFile.addEventListener('click', () => {
  closeDrawer();
  openImportModal();
});

if (importChooseFileBtn) {
  importChooseFileBtn.addEventListener('click', () => {
    closeModalById('importModal');
    fileInput.value = '';
    fileInput.click();
  });
}

if (importArticleBtn && importArticleUrlInput) {
  importArticleBtn.addEventListener('click', () => {
    const url = importArticleUrlInput.value.trim();
    if (!url) {
      if (importArticleStatus) {
        importArticleStatus.style.display = 'block';
        importArticleStatus.style.color = '#ef4444';
        importArticleStatus.textContent = 'Please enter a web article URL.';
      }
      return;
    }
    closeModalById('importModal');
    importWebArticle(url);
  });

  importArticleUrlInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      importArticleBtn.click();
    }
  });
}

// --- BACKUP / RESTORE BUTTONS ---
const exportLibraryBtn = document.getElementById('exportLibraryBtn');
const importLibraryBtn = document.getElementById('importLibraryBtn');
const importLibraryInput = document.getElementById('importLibraryInput');

if (exportLibraryBtn) {
  exportLibraryBtn.addEventListener('click', () => { exportLibraryBackup(); });
}
if (importLibraryBtn && importLibraryInput) {
  importLibraryBtn.addEventListener('click', () => {
    importLibraryInput.value = '';
    importLibraryInput.click();
  });
  importLibraryInput.addEventListener('change', () => {
    const file = importLibraryInput.files && importLibraryInput.files[0];
    if (file) importLibraryBackup(file);
  });
}

// --- BOOKMARKS ---
addBookmarkBtn.addEventListener('click', async () => {
  const activeItem = bookPages[currentPage]?.[currentSentenceIdx];
  const snippet = typeof activeItem === 'string' ? activeItem : (activeItem?.caption || "Diagram");
  await saveBookmarkToDB(currentDocName, currentPage, currentSentenceIdx, snippet);
  // Fire-and-forget: the bookmark is already saved locally, and the account catches up when it can.
  if (typeof syncBookmarksFromCloud === 'function') syncBookmarksFromCloud();
  alert(`Bookmark saved: Page ${currentPage + 1}`);
});

async function showBookmarksModal(options = {}) {
  if (typeof ensureSupabaseClient === 'function') await ensureSupabaseClient();
  const marks = await getBookmarksFromDB();
  bookmarksModalList.innerHTML = '';
  applyStorageScopeLabels();
  const bookmarkScopeChip = activeSyncOwnerId ? 'Synced' : 'Device only';

  if (marks.length === 0) {
    bookmarksModalList.innerHTML = '<div style="text-align:center; padding:2rem; color:var(--text-muted); font-size:0.85rem;">No bookmarks saved yet.</div>';
  } else {
    marks.reverse().forEach(m => {
      const card = document.createElement('div');
      card.className = 'shelf-card';
      card.innerHTML = `
        <div class="shelf-card-info">
          <span class="shelf-card-title">${escapeHtml(m.bookTitle)} — Page ${m.page + 1}</span>
          <span class="shelf-card-sub" style="font-style:italic;">"${escapeHtml((m.snippet || '').slice(0, 42))}..."</span>
          <span style="align-self:flex-start; font-size:0.62rem; font-weight:600; letter-spacing:0.04em; text-transform:uppercase; color:var(--text-muted); border:1px solid var(--border); border-radius:999px; padding:0.05rem 0.4rem;">${bookmarkScopeChip}</span>
        </div>
        <div class="shelf-action-group">
          <button class="shelf-delete-btn" title="Delete bookmark"><svg class="ui-icon" aria-hidden="true"><use href="icons/ui-sprite.svg#i-trash"/></svg></button>
          <span style="font-size:0.8rem; color:var(--accent); font-weight:600; padding:0.2rem 0.4rem;">Jump →</span>
        </div>
      `;

      const delBtn = card.querySelector('.shelf-delete-btn');
      delBtn.addEventListener('click', async (e) => {
        e.stopPropagation(); // don't also "jump" to the bookmark
        if (confirm(`Delete this bookmark?\n${m.bookTitle} — Page ${m.page + 1}`)) {
          const done = await deleteBookmarkFromDB(m.id);
          // The local delete is already done: the cloud row follows in the background so the list
          // refresh never waits on auth or the network.
          if (done) removeCloudBookmarkForLocal(m);
          if (!done) showToast('Could not delete the bookmark. Please try again.');
          showBookmarksModal({ skipCloudSync: true }); // refresh the list
        }
      });

      card.addEventListener('click', () => {
        if (currentDocName === m.bookTitle) {
          stopAudio();
          currentPage = m.page;
          currentSentenceIdx = m.sentenceIdx;
          bookmarksModal.style.display = 'none';
          renderPage(currentPage);
        } else {
          alert(`Bookmark is in "${m.bookTitle}". Open it first from My Shelf.`);
        }
      });
      bookmarksModalList.appendChild(card);
    });
  }
  bookmarksModal.style.display = 'flex';

  if (!options.skipCloudSync) {
    // Same shape as the shelf: render local rows instantly, then reconcile in the background and
    // re-render only when the account actually added something.
    syncBookmarksFromCloud().then((result) => {
      if (result.added > 0 && bookmarksModal.style.display !== 'none') {
        showBookmarksModal({ skipCloudSync: true });
      }
    });
  }
}

navBookmarks.addEventListener('click', () => {
  closeDrawer();
  showBookmarksModal();
});

// --- MARGIN NOTES & ANNOTATIONS MODAL ---
async function showAnnotationsModal() {
  if (typeof ensureSupabaseClient === 'function') await ensureSupabaseClient();
  closeDrawer();
  const notes = await getAnnotationsFromDB(currentDocName);
  if (!annotationsModalList) return;
  annotationsModalList.innerHTML = '';
  const conflictCopyCount = notes.filter((n) => n.conflictOf).length;
  const reviewConflictsBtn = document.getElementById('reviewConflictsBtn');
  if (reviewConflictsBtn) reviewConflictsBtn.style.display = conflictCopyCount ? '' : 'none';
  if (annotationsCountSummary) {
    const copyNote = conflictCopyCount
      ? ` · ${conflictCopyCount} conflict ${conflictCopyCount === 1 ? 'copy' : 'copies'}`
      : '';
    annotationsCountSummary.textContent = `${notes.length} note${notes.length === 1 ? '' : 's'} / highlight${notes.length === 1 ? '' : 's'} in ${currentDocName}${copyNote}`;
  }
  renderSyncHealth();

  if (notes.length === 0) {
    annotationsModalList.innerHTML = '<div style="text-align:center; padding:2rem; color:var(--text-muted); font-size:0.85rem;">No notes or highlights in this document yet.<br>Select any text to highlight or add a margin note.</div>';
  } else {
    notes.forEach(n => {
      const card = document.createElement('div');
      const isConflictCopy = Boolean(n.conflictOf);
      card.className = 'shelf-card' + (isConflictCopy ? ' shelf-card-conflict' : '');
      const colorBadge = n.color === 'mint' ? '🟢 Mint' : n.color === 'rose' ? '🔴 Rose' : '🟡 Amber';
      const conflictBadge = isConflictCopy
        ? '<span class="annotation-conflict-badge" title="Both devices edited this note before they synced. This copy keeps the version that lost.">⚠️ Conflict copy</span>'
        : '';
      card.innerHTML = `
        <div class="shelf-card-info">
          <div style="display:flex; align-items:center; gap:0.4rem; margin-bottom:0.2rem; flex-wrap:wrap;">
            <span style="font-size:0.72rem; padding:1px 6px; border-radius:10px; background:var(--border);">${colorBadge}</span>
            <span class="shelf-card-sub">Page ${n.page + 1}</span>
            ${conflictBadge}
          </div>
          <span class="shelf-card-title" style="font-style:italic;">"${escapeHtml(n.quoteText)}"</span>
          ${n.noteText ? `<span style="font-size:0.82rem; color:var(--text-main); margin-top:0.25rem;">📝 ${escapeHtml(n.noteText)}</span>` : ''}
          ${isConflictCopy ? '<span class="annotation-conflict-hint">Both devices changed this note before they synced. This is the version that lost; delete it if you do not want to keep it.</span>' : ''}
        </div>
        <div class="shelf-action-group">
          <button class="shelf-delete-btn" title="Delete note"><svg class="ui-icon" aria-hidden="true"><use href="icons/ui-sprite.svg#i-trash"/></svg></button>
          <span style="font-size:0.8rem; color:var(--accent); font-weight:600; padding:0.2rem 0.4rem;">Jump →</span>
        </div>
      `;

      const delBtn = card.querySelector('.shelf-delete-btn');
      if (delBtn) {
        delBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          if (confirm(isConflictCopy ? 'Delete this conflict copy?' : 'Delete this annotation?')) {
            // A conflict copy never reached the account, so it is removed outright instead of being
            // left behind as a tombstone with nothing to send.
            if (isConflictCopy) await purgeAnnotationFromDB(n.id);
            else await deleteAnnotationFromDB(n.id);
            // The tombstone is the delete request: the same sync path sends it, and a failed push is
            // retried on the next launch instead of resurrecting the note from another device.
            if (!isConflictCopy) syncAnnotationsFromCloud().catch(() => { });
            await refreshCurrentDocAnnotations();
            showAnnotationsModal();
            renderPage(currentPage);
          }
        });
      }

      card.addEventListener('click', () => {
        stopAudio();
        currentPage = n.page;
        currentSentenceIdx = n.sentenceIdx || 0;
        if (annotationsModal) annotationsModal.style.display = 'none';
        renderPage(currentPage);
      });

      annotationsModalList.appendChild(card);
    });
  }

  if (annotationsModal) annotationsModal.style.display = 'flex';
}

if (navAnnotations) {
  navAnnotations.addEventListener('click', () => {
    closeDrawer();
    showAnnotationsModal();
  });
}

async function openConflictReviewModal() {
  const modal = document.getElementById('conflictReviewModal');
  const list = document.getElementById('conflictReviewList');
  if (!modal || !list) return;
  const notes = await getAnnotationsFromDB(currentDocName);
  const vocab = await getVocabFromDB(currentDocName);
  const allBookmarks = await getBookmarksFromDB();
  const noteConflicts = notes.filter((n) => n.conflictOf);
  const vocabConflicts = vocab.filter((v) => v.conflictOf);
  const bookmarkConflicts = allBookmarks.filter((b) => b.conflictOf);
  list.innerHTML = '';
  if (noteConflicts.length === 0 && vocabConflicts.length === 0 && bookmarkConflicts.length === 0) {
    list.innerHTML = '<div style="text-align:center; padding:2rem; color:var(--text-muted); font-size:0.85rem;">No sync conflicts for this document.</div>';
    modal.style.display = 'flex';
    return;
  }

  for (const copy of noteConflicts) {
    const original = notes.find((n) => !n.conflictOf && annotationKeyEqual(n, copy.conflictOf));
    const card = document.createElement('div');
    card.className = 'shelf-card shelf-card-conflict';
    card.innerHTML = `
      <div class="shelf-card-info" style="gap:0.5rem;">
        <div style="font-size:0.78rem; color:var(--text-muted);">Note · Page ${copy.page + 1}</div>
        <div style="font-size:0.85rem; font-weight:600;">Conflict copy (lost version)</div>
        <div style="font-size:0.82rem; color:var(--text-main);">"${escapeHtml(copy.quoteText || '')}"</div>
        ${copy.noteText ? `<div style="font-size:0.8rem; color:var(--text-muted);">Note: ${escapeHtml(copy.noteText)}</div>` : ''}
        <div style="font-size:0.85rem; font-weight:600; margin-top:0.4rem;">Current version</div>
        <div style="font-size:0.82rem; color:var(--text-main);">"${escapeHtml((original && original.quoteText) || '(deleted)')}"</div>
        ${original && original.noteText ? `<div style="font-size:0.8rem; color:var(--text-muted);">Note: ${escapeHtml(original.noteText)}</div>` : ''}
      </div>
      <div class="shelf-action-group" style="flex-direction:column; gap:0.3rem;">
        <button class="keep-copy-btn" style="padding:0.3rem 0.6rem; border-radius:6px; background:var(--accent); color:var(--btn-text,#fff); border:none; cursor:pointer; font-size:0.75rem;">Keep copy</button>
        <button class="keep-original-btn" style="padding:0.3rem 0.6rem; border-radius:6px; background:var(--bg-main); color:var(--text-main); border:1px solid var(--border); cursor:pointer; font-size:0.75rem;">Keep current</button>
      </div>
    `;
    const keepCopyBtn = card.querySelector('.keep-copy-btn');
    const keepOriginalBtn = card.querySelector('.keep-original-btn');
    if (keepCopyBtn) keepCopyBtn.addEventListener('click', async () => {
      if (original) {
        original.quoteText = copy.quoteText;
        original.noteText = copy.noteText;
        original.updatedAt = Date.now();
        original.lastSyncedAt = 0;
        await saveAnnotationToDB(original);
      }
      await purgeAnnotationFromDB(copy.id);
      await refreshCurrentDocAnnotations();
      openConflictReviewModal();
    });
    if (keepOriginalBtn) keepOriginalBtn.addEventListener('click', async () => {
      await purgeAnnotationFromDB(copy.id);
      await refreshCurrentDocAnnotations();
      openConflictReviewModal();
    });
    list.appendChild(card);
  }

  for (const copy of vocabConflicts) {
    const original = vocab.find((v) => !v.conflictOf && v.word === copy.conflictOf);
    const card = document.createElement('div');
    card.className = 'shelf-card shelf-card-conflict';
    card.innerHTML = `
      <div class="shelf-card-info" style="gap:0.5rem;">
        <div style="font-size:0.78rem; color:var(--text-muted);">Vocabulary · ${escapeHtml(copy.word)}</div>
        <div style="font-size:0.85rem; font-weight:600;">Conflict copy (lost version)</div>
        <div style="font-size:0.82rem; color:var(--text-main);">${escapeHtml(copy.definition || '')}</div>
        <div style="font-size:0.85rem; font-weight:600; margin-top:0.4rem;">Current version</div>
        <div style="font-size:0.82rem; color:var(--text-main);">${escapeHtml((original && original.definition) || '(deleted)')}</div>
      </div>
      <div class="shelf-action-group" style="flex-direction:column; gap:0.3rem;">
        <button class="keep-copy-btn" style="padding:0.3rem 0.6rem; border-radius:6px; background:var(--accent); color:var(--btn-text,#fff); border:none; cursor:pointer; font-size:0.75rem;">Keep copy</button>
        <button class="keep-original-btn" style="padding:0.3rem 0.6rem; border-radius:6px; background:var(--bg-main); color:var(--text-main); border:1px solid var(--border); cursor:pointer; font-size:0.75rem;">Keep current</button>
      </div>
    `;
    const keepCopyBtn = card.querySelector('.keep-copy-btn');
    const keepOriginalBtn = card.querySelector('.keep-original-btn');
    if (keepCopyBtn) keepCopyBtn.addEventListener('click', async () => {
      if (original) {
        original.partOfSpeech = copy.partOfSpeech;
        original.definition = copy.definition;
        original.bookTitle = copy.bookTitle;
        original.context = copy.context;
        original.updatedAt = Date.now();
        original.lastSyncedAt = 0;
        await saveVocabToDB({
          word: original.word,
          partOfSpeech: original.partOfSpeech,
          definition: original.definition,
          bookTitle: original.bookTitle,
          context: original.context
        });
      }
      await purgeVocabularyFromDB(copy.id);
      openConflictReviewModal();
    });
        if (keepOriginalBtn) keepOriginalBtn.addEventListener('click', async () => {
      await purgeVocabularyFromDB(copy.id);
      openConflictReviewModal();
    });
    list.appendChild(card);
  }

  for (const copy of bookmarkConflicts) {
    const original = allBookmarks.find((b) => !b.conflictOf && [b.bookTitle, Number(b.page) || 0, Number(b.sentenceIdx) || 0].join('\u0000') === copy.conflictOf);
    const card = document.createElement('div');
    card.className = 'shelf-card shelf-card-conflict';
    card.innerHTML = `
      <div class="shelf-card-info" style="gap:0.5rem;">
        <div style="font-size:0.78rem; color:var(--text-muted);">Bookmark · ${escapeHtml(copy.bookTitle)} — Page ${copy.page + 1}</div>
        <div style="font-size:0.85rem; font-weight:600;">Conflict copy (lost version)</div>
        <div style="font-size:0.82rem; color:var(--text-main);">"${escapeHtml(copy.snippet || '')}"</div>
        <div style="font-size:0.85rem; font-weight:600; margin-top:0.4rem;">Current version</div>
        <div style="font-size:0.82rem; color:var(--text-main);">"${escapeHtml((original && original.snippet) || '(deleted)')}"</div>
      </div>
      <div class="shelf-action-group" style="flex-direction:column; gap:0.3rem;">
        <button class="keep-copy-btn" style="padding:0.3rem 0.6rem; border-radius:6px; background:var(--accent); color:var(--btn-text,#fff); border:none; cursor:pointer; font-size:0.75rem;">Keep copy</button>
        <button class="keep-original-btn" style="padding:0.3rem 0.6rem; border-radius:6px; background:var(--bg-main); color:var(--text-main); border:1px solid var(--border); cursor:pointer; font-size:0.75rem;">Keep current</button>
      </div>
    `;
    const keepCopyBtn = card.querySelector('.keep-copy-btn');
    const keepOriginalBtn = card.querySelector('.keep-original-btn');
    if (keepCopyBtn) keepCopyBtn.addEventListener('click', async () => {
      if (original) {
        original.snippet = copy.snippet;
        original.updatedAt = Date.now();
        await withIdbStore('bookmarks', 'readwrite', (store, _tx, resolve) => {
          const put = store.put(original);
          put.onsuccess = () => resolve(true);
          put.onerror = () => resolve(false);
        }, false);
      }
      await deleteBookmarkFromDB(copy.id);
      openConflictReviewModal();
    });
    if (keepOriginalBtn) keepOriginalBtn.addEventListener('click', async () => {
      await deleteBookmarkFromDB(copy.id);
      openConflictReviewModal();
    });
    list.appendChild(card);
  }

  modal.style.display = 'flex';
}

let vocabReviewDue = [];
let vocabReviewIndex = 0;

function speakReviewText(text) {
  try {
    if (window.speechSynthesis) {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(String(text || ''));
      u.rate = playbackSpeed || 1;
      u.volume = playbackVolume || 1;
      window.speechSynthesis.speak(u);
    }
  } catch (e) { }
}

async function openVocabReviewModal() {
  const modal = document.getElementById('vocabReviewModal');
  if (!modal) return;
  const vocab = await getVocabFromDB();
  const now = Date.now();
  vocabReviewDue = vocab.filter((v) => !v.conflictOf && Number(v.srsDue || 0) <= now);
  vocabReviewIndex = 0;
  const countEl = document.getElementById('vocabReviewDueCount');
  if (countEl) countEl.textContent = String(vocabReviewDue.length);
  modal.style.display = 'flex';
  showVocabReviewCard();
}

function showVocabReviewCard() {
  const wordEl = document.getElementById('vocabReviewWord');
  const defEl = document.getElementById('vocabReviewDefinition');
  const showBtn = document.getElementById('vocabReviewShowBtn');
  const ratingBtns = ['vocabReviewAgainBtn','vocabReviewHardBtn','vocabReviewGoodBtn','vocabReviewEasyBtn'].map((id) => document.getElementById(id));
  if (vocabReviewIndex >= vocabReviewDue.length) {
    if (wordEl) wordEl.textContent = 'All done for now.';
    if (defEl) { defEl.style.display = 'none'; defEl.textContent = ''; }
    if (showBtn) showBtn.style.display = 'none';
    ratingBtns.forEach((b) => { if (b) b.style.display = 'none'; });
    return;
  }
  const card = vocabReviewDue[vocabReviewIndex];
  if (wordEl) wordEl.textContent = card.word;
  if (defEl) { defEl.style.display = 'none'; defEl.textContent = card.definition || ''; }
  if (showBtn) showBtn.style.display = '';
  ratingBtns.forEach((b) => { if (b) b.style.display = 'none'; });
}

function revealVocabReviewAnswer() {
  const defEl = document.getElementById('vocabReviewDefinition');
  if (defEl) defEl.style.display = '';
  const showBtn = document.getElementById('vocabReviewShowBtn');
  if (showBtn) showBtn.style.display = 'none';
  ['vocabReviewAgainBtn','vocabReviewHardBtn','vocabReviewGoodBtn','vocabReviewEasyBtn'].forEach((id) => {
    const b = document.getElementById(id);
    if (b) b.style.display = '';
  });
  const card = vocabReviewDue[vocabReviewIndex];
  if (card) speakReviewText(card.word + '. ' + (card.definition || ''));
}

let studyQuizQuestions = [];
let studyQuizIndex = 0;
let studyQuizScore = 0;

async function openStudyQuizModal() {
  const modal = document.getElementById('studyQuizModal');
  if (!modal) return;
  const vocab = await getVocabFromDB();
  const clean = (vocab || []).filter((v) => !v.conflictOf && v.word && v.definition);
  const defs = [...new Set(clean.map((v) => v.definition))];
  studyQuizQuestions = clean.map((v) => {
    const distractors = defs.filter((d) => d !== v.definition).sort(() => Math.random() - 0.5).slice(0, 3);
    const options = [v.definition, ...distractors].sort(() => Math.random() - 0.5);
    return { word: v.word, answer: v.definition, options };
  }).sort(() => Math.random() - 0.5).slice(0, 10);
  studyQuizIndex = 0;
  studyQuizScore = 0;
  modal.style.display = 'flex';
  showStudyQuizQuestion();
}

function showStudyQuizQuestion() {
  const status = document.getElementById('studyQuizStatus');
  const qEl = document.getElementById('studyQuizQuestion');
  const opts = document.getElementById('studyQuizOptions');
  const feedback = document.getElementById('studyQuizFeedback');
  const scoreEl = document.getElementById('studyQuizScore');
  const nextBtn = document.getElementById('studyQuizNextBtn');
  if (studyQuizIndex >= studyQuizQuestions.length) {
    if (status) status.textContent = 'Quiz complete.';
    if (qEl) qEl.textContent = `Score: ${studyQuizScore}/${studyQuizQuestions.length}`;
    if (opts) opts.innerHTML = '';
    if (feedback) feedback.textContent = '';
    if (nextBtn) nextBtn.style.display = 'none';
    if (scoreEl) scoreEl.textContent = `Score: ${studyQuizScore}/${studyQuizQuestions.length}`;
    return;
  }
  if (!studyQuizQuestions.length) {
    if (status) status.textContent = 'No vocabulary with definitions yet.';
    if (qEl) qEl.textContent = '';
    if (opts) opts.innerHTML = '';
    if (nextBtn) nextBtn.style.display = 'none';
    return;
  }
  const q = studyQuizQuestions[studyQuizIndex];
  if (status) status.textContent = `Question ${studyQuizIndex + 1} of ${studyQuizQuestions.length}`;
  if (qEl) qEl.textContent = `What does "${q.word}" mean?`;
  if (opts) {
    opts.innerHTML = '';
    q.options.forEach((opt) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = opt;
      btn.style.cssText = 'padding:0.5rem 0.75rem; border-radius:6px; border:1px solid var(--border); background:var(--bg-main); color:var(--text-main); cursor:pointer; text-align:left;';
      btn.addEventListener('click', () => answerStudyQuiz(opt, q.answer));
      opts.appendChild(btn);
    });
  }
  if (feedback) feedback.textContent = '';
  if (scoreEl) scoreEl.textContent = `Score: ${studyQuizScore}`;
  if (nextBtn) nextBtn.style.display = 'none';
}

function answerStudyQuiz(choice, answer) {
  const feedback = document.getElementById('studyQuizFeedback');
  const opts = document.getElementById('studyQuizOptions');
  const nextBtn = document.getElementById('studyQuizNextBtn');
  const correct = choice === answer;
  if (correct) studyQuizScore += 1;
  if (feedback) feedback.textContent = correct ? 'Correct.' : 'Wrong. Answer: ' + answer;
  if (opts) Array.from(opts.querySelectorAll('button')).forEach((b) => { b.disabled = true; });
  if (nextBtn) nextBtn.style.display = '';
  const scoreEl = document.getElementById('studyQuizScore');
  if (scoreEl) scoreEl.textContent = `Score: ${studyQuizScore}`;
}

async function rateVocabReview(rating) {
  const card = vocabReviewDue[vocabReviewIndex];
  if (!card) return;
  const now = Date.now();
  let interval = Number(card.srsInterval) || 0;
  let ease = Number(card.srsEase) || 2.5;
  const reps = (Number(card.srsReps) || 0) + 1;
  if (rating === 'again') { interval = 1; ease = Math.max(1.3, ease - 0.2); }
  else if (rating === 'hard') { interval = Math.max(1, Math.round((interval || 1) * 1.2)); ease = Math.max(1.3, ease - 0.15); }
  else if (rating === 'good') { interval = interval ? Math.round(interval * ease) : 1; }
  else if (rating === 'easy') { interval = interval ? Math.round(interval * ease * 1.3) : 4; ease += 0.15; }
  const due = now + interval * 24 * 60 * 60 * 1000;
  card.srsInterval = interval;
  card.srsEase = ease;
  card.srsReps = reps;
  card.srsDue = due;
  card.updatedAt = now;
  card.lastSyncedAt = 0;
  // persist
  await withIdbStore('vocabulary', 'readwrite', (store, _tx, resolve) => {
    const req = store.get(card.id);
    req.onsuccess = () => {
      const existing = req.result || card;
      const merged = { ...existing, ...card };
      const put = store.put(merged);
      put.onsuccess = () => resolve(true);
      put.onerror = () => resolve(false);
    };
    req.onerror = () => resolve(false);
  }, false);
  vocabReviewIndex += 1;
  showVocabReviewCard();
}

function annotationKeyEqual(ann, key) {
  if (!ann || !key) return false;
  try {
    const k = [ann.bookTitle, ann.page, ann.sentenceIdx ?? ann.sentenceIndex ?? 0].join('\u0000');
    return k === key;
  } catch (e) {
    return false;
  }
}

// --- STUDY KIT EXPORT MODAL ---
async function showStudyKitModal() {
  closeDrawer();
  const [notes, vocab] = await Promise.all([
    getAnnotationsFromDB(currentDocName),
    getVocabFromDB(currentDocName)
  ]);

  if (studyKitCountSummary) {
    studyKitCountSummary.textContent = `${notes.length} note${notes.length === 1 ? '' : 's'} · ${vocab.length} vocabulary term${vocab.length === 1 ? '' : 's'}`;
  }

  function renderStudyKitContent() {
    if (!studyKitPreview) return;
    if (currentStudyKitTab === 'markdown') {
      let md = `# Study Kit: ${currentDocName}\n*Generated by Marginalia on ${new Date().toLocaleDateString()}*\n\n---\n\n`;
      md += `## 📝 Margin Notes & Highlights (${notes.length})\n\n`;
      if (notes.length === 0) {
        md += `*No highlights or notes recorded yet.*\n\n`;
      } else {
        notes.forEach((n, idx) => {
          md += `### ${idx + 1}. Page ${n.page + 1} (${n.color || 'highlight'})\n`;
          md += `> "${n.quoteText}"\n\n`;
          if (n.noteText) {
            md += `💡 **Note:** ${n.noteText}\n\n`;
          }
        });
      }

      md += `---\n\n## 📖 Vocabulary & Definitions (${vocab.length})\n\n`;
      if (vocab.length === 0) {
        md += `*No vocabulary saved yet. Select any word and tap Define to save to your kit.*\n\n`;
      } else {
        vocab.forEach(v => {
          md += `- **${v.word}** *(${v.partOfSpeech || 'term'})*: ${v.definition}\n`;
          if (v.context) md += `  > Context: "${v.context}"\n`;
        });
      }

      studyKitPreview.value = md;
    } else {
      // Anki Flashcards format
      let anki = `#separator:tab\n#html:true\n#tags column:3\n`;
      let count = 0;
      vocab.forEach(v => {
        count++;
        const front = escapeHtml(v.word);
        const back = `<i>(${escapeHtml(v.partOfSpeech || 'term')})</i> <b>${escapeHtml(v.definition)}</b><br><br><small>Context: &quot;${escapeHtml(v.context || '')}&quot;</small>`;
        const tag = `Marginalia::${currentDocName.replace(/[\s\t\n:]+/g, '_')}`;
        anki += `${front}\t${back}\t${tag}\n`;
      });

      notes.filter(n => n.noteText).forEach(n => {
        count++;
        const front = `Quote: &quot;${escapeHtml(n.quoteText)}&quot;<br><br><small>(Page ${n.page + 1})</small>`;
        const back = `<b>Margin Note:</b><br>${escapeHtml(n.noteText)}`;
        const tag = `Marginalia::${currentDocName.replace(/[\s\t\n:]+/g, '_')}::Notes`;
        anki += `${front}\t${back}\t${tag}\n`;
      });

      if (count === 0) {
        anki += `Marginalia Quickstart\tDefine words or add margin notes to export Anki flashcards!\tMarginalia\n`;
      }
      studyKitPreview.value = anki;
    }
  }

  if (tabStudyKitMarkdown) {
    tabStudyKitMarkdown.onclick = () => {
      currentStudyKitTab = 'markdown';
      tabStudyKitMarkdown.classList.add('active');
      if (tabStudyKitAnki) tabStudyKitAnki.classList.remove('active');
      renderStudyKitContent();
    };
  }

  if (tabStudyKitAnki) {
    tabStudyKitAnki.onclick = () => {
      currentStudyKitTab = 'anki';
      tabStudyKitAnki.classList.add('active');
      if (tabStudyKitMarkdown) tabStudyKitMarkdown.classList.remove('active');
      renderStudyKitContent();
    };
  }

  if (btnStudyKitCopy) {
    btnStudyKitCopy.onclick = () => {
      if (!studyKitPreview) return;
      navigator.clipboard.writeText(studyKitPreview.value);
      showToast('Study Kit copied to clipboard 📋');
    };
  }

  if (btnStudyKitDownload) {
    btnStudyKitDownload.onclick = () => {
      if (!studyKitPreview) return;
      const ext = currentStudyKitTab === 'markdown' ? 'md' : 'txt';
      const cleanName = currentDocName.replace(/[^a-zA-Z0-9_\-]/g, '_');
      const filename = `${cleanName}_StudyKit.${ext}`;
      const blob = new Blob([studyKitPreview.value], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showToast(`Downloaded ${filename} ⬇️`);
    };
  }

  if (studyPackShareResult) studyPackShareResult.style.display = 'none';
  if (btnStudyKitShare) {
    btnStudyKitShare.onclick = () => {
      shareCurrentStudyPack();
    };
  }
  if (btnCopyShareUrl && studyPackShareUrl) {
    btnCopyShareUrl.onclick = () => {
      navigator.clipboard.writeText(studyPackShareUrl.value).then(() => {
        btnCopyShareUrl.textContent = '✓ Copied!';
        setTimeout(() => { btnCopyShareUrl.textContent = 'Copy'; }, 2000);
      });
    };
  }

  renderStudyKitContent();
  if (studyKitModal) studyKitModal.style.display = 'flex';
}

// --- SHAREABLE STUDY PACKS (VIRAL CAMPUS LOOP) ---
async function shareCurrentStudyPack() {
  if (!btnStudyKitShare) return;
  const originalText = btnStudyKitShare.textContent;
  btnStudyKitShare.disabled = true;
  btnStudyKitShare.textContent = 'Generating link...';

  try {
    const ch = getCurrentChapter();
    const token = await getFreshAuthToken();
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;

    const vocabList = await getVocabFromDB(currentDocName);
    const annotations = (currentDocAnnotations || []).filter(a => a.bookTitle === currentDocName);

    const payload = {
      title: currentDocName,
      chapter: ch ? ch.title : null,
      pages: bookPages || [],
      annotations,
      vocabulary: vocabList || [],
      exportedAt: new Date().toISOString()
    };

    const res = await fetch('/api/study-pack', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        doc_title: currentDocName || 'Study Pack',
        pack_type: 'chapter',
        payload
      })
    });

    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || `HTTP ${res.status}`);
    }

    const data = await res.json();
    // The server already mints the canonical /p/<token> link (the page link previews can read).
    // The fallback matches it rather than the app shell.
    const shareUrl = data.shareUrl || `${window.location.origin}/p/${data.shareToken}`;

    if (studyPackShareResult && studyPackShareUrl) {
      studyPackShareResult.style.display = 'block';
      studyPackShareUrl.value = shareUrl;
    }

    if (navigator.share) {
      navigator.share({
        title: `${currentDocName} Study Pack`,
        text: `Study "${currentDocName}" with my notes and vocabulary on Marginalia:`,
        url: shareUrl
      }).catch(() => { });
    } else {
      showToast('✓ Link generated! Ready to share.');
    }
  } catch (err) {
    console.error('Error sharing study pack:', err);
    showToast(`⚠️ Could not share: ${err.message}`);
  } finally {
    btnStudyKitShare.disabled = false;
    btnStudyKitShare.textContent = originalText;
  }
}

// A share link is untrusted input: anyone can create a pack, and the client stores and renders it.
// Keep exactly the shape the reader uses — strings for text, integers for positions, an allowlisted
// colour, and only embedded image data for diagrams — so a crafted pack cannot smuggle an unexpected
// field, a non-image URL, or a value the renderer was never written for.
function sanitizeSharedPackPayload(raw) {
  const text = (value, max = 5000) => (typeof value === 'string' ? value.slice(0, max) : '');
  const list = (value) => (Array.isArray(value) ? value : []);

  const pages = list(raw && raw.pages).slice(0, 5000).map((page) => {
    return list(page).slice(0, 500).map((item) => {
      if (typeof item === 'string') return item.slice(0, 10000);
      if (!item || typeof item !== 'object') return '';
      const caption = text(item.caption, 1000);
      const src = typeof item.src === 'string' && /^(data:image\/|blob:)/i.test(item.src) ? item.src : '';
      return src ? { caption, src } : caption;
    });
  }).filter((page) => page.length > 0);

  const annotations = list(raw && raw.annotations).slice(0, 2000).map((ann) => ({
    page: Number.isInteger(ann?.page) && ann.page >= 0 ? ann.page : 0,
    sentenceIdx: Number.isInteger(ann?.sentenceIdx) && ann.sentenceIdx >= 0 ? ann.sentenceIdx : 0,
    quoteText: text(ann?.quoteText, 2000),
    noteText: text(ann?.noteText, 5000),
    color: ['amber', 'mint', 'rose'].includes(ann?.color) ? ann.color : 'amber'
  }));

  const vocabulary = list(raw && raw.vocabulary).slice(0, 5000).map((entry) => ({
    word: text(entry?.word, 200),
    partOfSpeech: text(entry?.partOfSpeech, 60),
    definition: text(entry?.definition, 2000),
    context: text(entry?.context, 1000)
  }));

  return { pages, annotations, vocabulary };
}

async function checkSharedStudyPack() {
  const urlParams = new URLSearchParams(window.location.search);
  const packToken = urlParams.get('pack');
  if (!packToken) return;

  try {
    const res = await fetch(`/api/study-pack?token=${encodeURIComponent(packToken)}`);
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      showToast(`⚠️ Study pack error: ${errData.error || 'Could not load link.'}`);
      return;
    }

    const { pack } = await res.json();
    const payload = sanitizeSharedPackPayload(pack && pack.payload);
    if (!pack || payload.pages.length === 0) {
      showToast('⚠️ Shared pack is empty or invalid.');
      return;
    }

    currentDocName = String(pack.doc_title || 'Shared Study Pack').slice(0, 300);
    bookPages = payload.pages;
    // Declared for the local initialisation, so it is not an accidental global.
    const totalSentences = bookPages.reduce((acc, p) => acc + (Array.isArray(p) ? p.length : 0), 0);
    void totalSentences; // kept for parity with the reader's page-count bookkeeping
    currentPage = 0;
    currentSentenceIdx = 0;

    // Load annotations into memory and save locally
    if (payload.annotations.length) {
      currentDocAnnotations = payload.annotations;
      for (const ann of payload.annotations) {
        saveAnnotationToDB({
          bookTitle: currentDocName,
          page: ann.page,
          sentenceIdx: ann.sentenceIdx,
          quoteText: ann.quoteText,
          noteText: ann.noteText,
          color: ann.color
        }).catch(() => { });
      }
    }

    // Load vocabulary
    if (payload.vocabulary.length) {
      for (const v of payload.vocabulary) {
        saveVocabToDB({
          word: v.word,
          partOfSpeech: v.partOfSpeech,
          definition: v.definition,
          bookTitle: currentDocName,
          context: v.context
        }).catch(() => { });
      }
    }

    renderPage(0);

    // Show viral study pack banner
    if (studyPackBanner) {
      studyPackBanner.style.display = 'flex';
      if (studyPackBannerMeta) {
        const annCount = payload.annotations.length;
        const vocCount = payload.vocabulary.length;
        studyPackBannerMeta.textContent = `"${currentDocName}" with ${annCount} note${annCount === 1 ? '' : 's'} & ${vocCount} term${vocCount === 1 ? '' : 's'}`;
      }
    }

    // A shared pack is also a first document for anyone arriving from a WhatsApp link.
    markDocumentRead();

    if (studyPackSaveBtn) {
      studyPackSaveBtn.addEventListener('click', async () => {
        await saveBookToShelf(currentDocName, bookPages, bookChapters);
        studyPackSaveBtn.textContent = '✓ Saved in Library';
        studyPackSaveBtn.disabled = true;
        showToast('✓ Saved to your Marginalia library!');
      });
    }
  } catch (err) {
    console.warn('Error loading shared pack:', err);
  }
}

if (navStudyKit) {
  navStudyKit.addEventListener('click', () => {
    closeDrawer();
    showStudyKitModal();
  });
}

// --- HANDS-FREE AUDIO DRILL (ACTIVE RECALL) ---
let drillCards = [];
let drillIndex = 0;
let drillReviewQueue = [];
let drillKnownCount = 0;
let drillTimer = null;
let drillSpeechRelease = null; // lets a paused drill settle speakDrillText instead of leaving it pending
let drillWaitRelease = null; // lets a paused drill settle drillWait instead of leaving it pending
let drillStage = 'prompt'; // the beat the card on screen is in: prompt | thinking | reveal | rating
let drillStageCard = -1; // which card that beat belongs to
let drillRunId = 0; // bumps for every card frame, so a released frame can tell it was superseded
let drillStageLeftMs = 0; // time left in a timed beat when it was paused, so resume continues it
let drillSessionCards = []; // the deck as dealt, so the summary can say how big it was
let drillRatingOpen = false; // the card on screen accepts one rating, once its prompt has been read out

// A timed beat of a card. It settles on its own timeout, or when the drill is paused/stopped: a
// cleared timeout never fires, and the card awaiting it would stay suspended for the rest of the
// page's life, holding its whole frame and the card it was working on.
function drillWait(ms) {
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      if (drillTimer) { clearTimeout(drillTimer); drillTimer = null; }
      if (drillWaitRelease === done) drillWaitRelease = null;
      resolve();
    };
    drillWaitRelease = done;
    drillTimer = setTimeout(done, ms);
  });
}

// Parking or leaving the drill has to release whatever the card is waiting on — the timer or the
// speech — and then the card checks isAudioDrillPaused/isAudioDrillActive and returns cleanly.
function releaseDrillCardWaits() {
  if (drillWaitRelease) drillWaitRelease();
  if (drillSpeechRelease) drillSpeechRelease();
}

function speakDrillText(text) {
  return new Promise((resolve) => {
    // Pausing cuts the utterance short without an onend, so the drill can release it too.
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      if (drillSpeechRelease === done) drillSpeechRelease = null;
      resolve();
    };
    drillSpeechRelease = done;
    if (!isAudioDrillActive) return done();
    const spoken = normalizeForSpeech(text);
    if (activeEngine === 'browser') {
      browserSpeech.cancel();
      const utter = new SpeechSynthesisUtterance(spoken);
      utter.rate = playbackSpeed;
      utter.volume = playbackVolume;
      applyChosenVoice(utter);
      utter.onend = () => done();
      utter.onerror = () => done();
      browserSpeech.speak(utter);
    } else {
      const drillStudio = activeEngine === 'wasm';
      // A Studio clip already carries its tempo; the media element must not retime it again.
      getNeuralAudioSrc(spoken, drillStudio ? { speed: playbackSpeed } : {}).then(async (src) => {
        if (!isAudioDrillActive) return done();
        // Same as the reader: a clause-streamed sentence has to be whole before the element plays it.
        if (drillStudio) src = await completeWasmSentenceSrc(src, spoken, null).catch(() => src);
        if (!isAudioDrillActive) return done();
        audioElement.src = src;
        audioElement.playbackRate = drillStudio ? 1 : playbackSpeed;
        audioElement.volume = playbackVolume;
        audioElement.onended = () => done();
        audioElement.onerror = () => done();
        audioElement.play().catch(() => done());
      }).catch(() => {
        browserSpeech.cancel();
        const utter = new SpeechSynthesisUtterance(spoken);
        utter.onend = () => done();
        utter.onerror = () => done();
        browserSpeech.speak(utter);
      });
    }
  });
}

function cancelDrillSpeech() {
  if (browserSpeech) browserSpeech.cancel();
  try { audioElement.pause(); } catch (e) { }
}

async function collectDrillCards(source) {
  const cards = [];

  // Vocabulary
  if (source === 'all' || source === 'vocab') {
    const vocabList = await getVocabFromDB(currentDocName);
    for (const v of vocabList) {
      if (v.word && v.definition) {
        cards.push({
          type: 'vocab',
          prompt: `Vocabulary term: ${v.word}. What is the definition?`,
          answer: `${v.word}: ${v.definition}`,
          snippet: v.word
        });
      }
    }
  }

  // Margin Notes & Bookmarks
  if (source === 'all' || source === 'notes') {
    const notes = (currentDocAnnotations || []).filter(a => a.noteText && a.noteText.trim().length > 0);
    for (const n of notes) {
      cards.push({
        type: 'note',
        prompt: `Quote: "${n.quoteText || 'Margin Note'}". What was your note?`,
        answer: `Note: ${n.noteText}`,
        snippet: (n.quoteText || n.noteText).slice(0, 30)
      });
    }

    let marks = [];
    if (typeof getBookmarksFromDB === 'function') {
      const allMarks = await getBookmarksFromDB();
      marks = (allMarks || []).filter(b => !b.bookTitle || b.bookTitle === currentDocName);
    }
    for (const b of marks) {
      if (b.snippet) {
        cards.push({
          type: 'bookmark',
          prompt: `Bookmark on Page ${b.page + 1}: "${b.snippet}". What is the key takeaway?`,
          answer: `Bookmarked quote: "${b.snippet}"`,
          snippet: b.snippet.slice(0, 30)
        });
      }
    }
  }

  return cards;
}

async function openAudioDrillModal() {
  if (audioDrillModal) audioDrillModal.style.display = 'flex';
  await refreshAudioDrillModalState();
}

const SAMPLE_DRILL_CARDS = [
  {
    type: 'sample',
    prompt: 'Sample Card 1: How do you add vocabulary cards to your Audio Drill deck?',
    answer: 'Highlight any word while reading and tap Define in the popup menu.',
    snippet: 'Sample · Add Vocabulary'
  },
  {
    type: 'sample',
    prompt: 'Sample Card 2: Which controls mark a card as Known or queue it for Review?',
    answer: 'Press Next for Known, or press Back to review the card again later.',
    snippet: 'Sample · Drill Controls'
  }
];

async function refreshAudioDrillModalState() {
  const source = drillSourceSelect ? drillSourceSelect.value : 'all';
  const cards = await collectDrillCards(source);
  const isEmpty = cards.length === 0;

  if (drillAvailableCount) {
    drillAvailableCount.textContent = isEmpty
      ? '0 cards in this deck'
      : `${cards.length} card${cards.length === 1 ? '' : 's'} available`;
  }
  if (drillEmptyGuide) {
    drillEmptyGuide.style.display = isEmpty ? 'block' : 'none';
  }
  if (startAudioDrillBtn) {
    startAudioDrillBtn.disabled = isEmpty;
    startAudioDrillBtn.style.opacity = isEmpty ? '0.5' : '1';
    startAudioDrillBtn.style.cursor = isEmpty ? 'not-allowed' : 'pointer';
  }
  return cards;
}

if (audioDrillBtn) {
  audioDrillBtn.addEventListener('click', () => {
    openAudioDrillModal();
  });
}

if (navAudioDrill) {
  navAudioDrill.addEventListener('click', () => {
    closeDrawer();
    openAudioDrillModal();
  });
}

if (navCompanion) {
  navCompanion.addEventListener('click', () => {
    // openCompanionDrawer closes the side drawer itself, so the menu never sits behind it.
    openCompanionDrawer();
  });
}

if (drillSourceSelect) {
  drillSourceSelect.addEventListener('change', () => {
    refreshAudioDrillModalState();
  });
}

function launchAudioDrillSession(cards, { albumTitle = currentDocName, shuffle = true } = {}) {
  const sessionCards = [...cards];
  if (shuffle && drillShuffleCheck && drillShuffleCheck.checked) {
    sessionCards.sort(() => Math.random() - 0.5);
  }

  stopAudio();
  if (audioDrillModal) audioDrillModal.style.display = 'none';

  drillCards = sessionCards;
  drillSessionCards = sessionCards;
  drillIndex = 0;
  drillReviewQueue = [];
  drillKnownCount = 0;
  drillRatingOpen = false;
  isAudioDrillActive = true;
  isAudioDrillPaused = false;
  drillStage = 'prompt';
  drillStageCard = -1; // a beat recorded by an earlier session must not be resumed into this one
  drillStageLeftMs = 0;

  if (audioDrillHud) audioDrillHud.style.display = 'flex';
  if (drillSummary) drillSummary.style.display = 'none';
  if (drillCardBody) drillCardBody.style.display = 'flex';
  if (drillControlRow) drillControlRow.style.display = 'flex';
  if (drillProgressFill) drillProgressFill.style.width = '0%';
  syncMediaSessionState(true);

  if ('mediaSession' in navigator && typeof MediaMetadata !== 'undefined') {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: `Audio Drill · ${albumTitle}`,
      artist: 'Marginalia Active Recall',
      album: albumTitle,
      artwork: [
        { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
        { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' }
      ]
    });
  }

  runDrillCard(0);
}

async function startAudioDrill() {
  const source = drillSourceSelect ? drillSourceSelect.value : 'all';
  const cards = await collectDrillCards(source);

  if (!cards || cards.length === 0) {
    showToast('⚠️ No cards found. Add margin notes, bookmarks, or vocabulary — or try the sample drill!');
    return;
  }

  launchAudioDrillSession(cards);
}

function startSampleAudioDrill() {
  launchAudioDrillSession(SAMPLE_DRILL_CARDS, {
    albumTitle: '2-Card Sample Drill',
    shuffle: false
  });
}

async function runDrillCard(idx) {
  if (!isAudioDrillActive || isAudioDrillPaused) return;

  if (idx >= drillCards.length) {
    if (drillReviewQueue.length > 0) {
      drillCards = [...drillReviewQueue];
      drillReviewQueue = [];
      drillIndex = 0;
      await speakDrillText(`Review round starting for ${drillCards.length} cards.`);
      if (!isAudioDrillActive || isAudioDrillPaused) return;
      runDrillCard(0);
    } else {
      await finishAudioDrill();
    }
    return;
  }

  drillIndex = idx;
  const card = drillCards[idx];

  // Pausing interrupts the card, it does not rewind it: the beat it was on is kept, so a resume
  // picks up there instead of putting the question through the reader's ears a second time.
  const resuming = drillStageCard === idx;
  drillStageCard = idx;
  if (!resuming) {
    drillStage = 'prompt';
    drillStageLeftMs = 0;
  }

  // This frame can be suspended (speech, timer) while the drill moves on: a rating press, a stop, a
  // pause and its resume. Every stage re-checks that it is still the frame presenting this card
  // before it touches the screen or the deck, so a released frame can never rate a card twice.
  const runId = ++drillRunId;
  const isCurrent = () => isAudioDrillActive && !isAudioDrillPaused && drillRunId === runId;

  if (drillStage === 'prompt') {
    // State 1: Prompt. Nothing is rateable until the question has been read out.
    drillRatingOpen = false;
    if (drillProgressText) drillProgressText.textContent = `Card ${drillIndex + 1} of ${drillCards.length}`;
    if (drillProgressFill) {
      drillProgressFill.style.width = `${Math.round(((idx + 1) / Math.max(1, drillCards.length)) * 100)}%`;
    }
    if (drillPromptText) drillPromptText.textContent = card.prompt;
    if (drillAnswerText) drillAnswerText.textContent = 'Thinking...';
    if (drillAnswerBox) drillAnswerBox.style.opacity = '0.5';

    await speakDrillText(`Card ${drillIndex + 1} of ${drillCards.length}. ${card.prompt}`);
    // Cut off mid-question: stay on this beat, since speech cannot resume half a sentence.
    if (!isCurrent()) return;
    drillStage = 'thinking';
  }

  if (drillStage === 'thinking') {
    // State 2: Thinking Pause. The prompt has been read out, so this presentation now takes exactly
    // one rating. Opening it only after the prompt keeps a double press from landing on the next card
    // before the reader has heard its question.
    drillRatingOpen = true;
    const pauseSec = parseInt(drillPauseSelect ? drillPauseSelect.value : '5', 10) || 5;
    // A resumed countdown continues from what was left of it, rather than starting the full pause over.
    const thinkingEndsAt = Date.now() + (drillStageLeftMs > 0 ? drillStageLeftMs : pauseSec * 1000);
    drillStageLeftMs = 0;
    while (true) {
      if (!isAudioDrillActive || drillRunId !== runId) return;
      if (isAudioDrillPaused) {
        // Never 0: a beat that had already run out on pause must not start over on resume.
        drillStageLeftMs = Math.max(1, thinkingEndsAt - Date.now());
        return;
      }
      const leftMs = thinkingEndsAt - Date.now();
      if (leftMs <= 0) break;
      if (drillAnswerText) drillAnswerText.textContent = `Thinking... (${Math.ceil(leftMs / 1000)}s)`;
      playBookmarkChime();
      await drillWait(Math.min(1000, leftMs));
    }
    drillStage = 'reveal';
  }

  if (drillStage === 'reveal') {
    // State 3: Reveal
    drillRatingOpen = true;
    if (drillAnswerBox) drillAnswerBox.style.opacity = '1';
    if (drillAnswerText) drillAnswerText.textContent = card.answer;
    await speakDrillText(`Answer: ${card.answer}`);
    // Cut off mid-answer: replay the answer on resume, not the question above it.
    if (!isCurrent()) return;
    drillStage = 'rating';
  }

  if (drillStage === 'rating') {
    // State 4: Rating window (5s window for Bluetooth headset input or click). A pause inside it does
    // not hand out a fresh window: whatever was left of this one is what is left.
    drillRatingOpen = true;
    if (drillAnswerText) drillAnswerText.textContent = `${card.answer} (Press Next for Known, Back for Review)`;
    const ratingEndsAt = Date.now() + (drillStageLeftMs > 0 ? drillStageLeftMs : 5000);
    drillStageLeftMs = 0;
    await drillWait(Math.max(0, ratingEndsAt - Date.now()));
    if (!isAudioDrillActive || drillRunId !== runId) return;
    if (isAudioDrillPaused) {
      drillStageLeftMs = Math.max(1, ratingEndsAt - Date.now());
      return;
    }
    // Default auto-advance as Known if time elapses without review press
    rateDrillCard(true);
  }
}

function rateDrillCard(known) {
  if (!isAudioDrillActive || isAudioDrillPaused) return;
  const card = drillCards[drillIndex];
  if (!card) return;
  // The question is still being read out: acknowledge the press so a hands-free reader knows it
  // landed, without rating a card they have not heard yet. Nothing is queued, so the same press
  // cannot take effect later either.
  if (!drillRatingOpen) {
    playBookmarkChime();
    showToast('🎧 Still reading the question — press again once it ends.');
    return;
  }
  drillRatingOpen = false;
  drillStageCard = -1; // the next card starts at its prompt
  drillStageLeftMs = 0;
  cancelDrillSpeech();
  // Let the frame we are leaving finish its wait; it sees drillRunId move on and returns without
  // rating anything a second time.
  releaseDrillCardWaits();

  if (known) {
    drillKnownCount++;
    showToast(`✓ Mastered: ${card.snippet || 'Card'}`);
  } else {
    drillReviewQueue.push(card);
    showToast(`↺ Queued for review: ${card.snippet || 'Card'}`);
  }

  runDrillCard(drillIndex + 1);
}

function pauseAudioDrill() {
  if (!isAudioDrillActive) return;
  isAudioDrillPaused = true;
  cancelDrillSpeech();
  // Settle the card's pending timer or utterance so its await finishes while paused, instead of
  // hanging on a cleared timeout until the page is closed.
  releaseDrillCardWaits();
  if (drillPauseToggleBtn) drillPauseToggleBtn.innerHTML = '<svg class="ui-icon" aria-hidden="true"><use href="icons/ui-sprite.svg#i-play"/></svg> Resume';
  syncMediaSessionState(false);
  showToast('Audio drill paused.');
}

function resumeAudioDrill() {
  if (!isAudioDrillActive || !isAudioDrillPaused) return;
  isAudioDrillPaused = false;
  if (drillPauseToggleBtn) drillPauseToggleBtn.innerHTML = '<svg class="ui-icon" aria-hidden="true"><use href="icons/ui-sprite.svg#i-pause"/></svg> Pause';
  syncMediaSessionState(true);
  showToast('Audio drill resumed.');
  runDrillCard(drillIndex); // continues the beat the pause interrupted
}

async function finishAudioDrill() {
  // Peak-end: the drill ends on a summary card the reader can read, instead of a toast that
  // vanishes the moment the last card is rated.
  await speakDrillText(`Drill complete! You mastered ${drillKnownCount} of ${drillSessionCards.length} cards.`);
  if (!isAudioDrillActive) return; // stopped while the summary was being spoken
  showDrillSummary();
}

function showDrillSummary() {
  isAudioDrillActive = false;
  isAudioDrillPaused = false;
  cancelDrillSpeech();
  releaseDrillCardWaits(); // a card's await must not outlive the drill
  drillStageCard = -1;
  drillStageLeftMs = 0;
  if (drillProgressText) drillProgressText.textContent = 'Drill complete';
  if (drillProgressFill) drillProgressFill.style.width = '100%';
  if (drillSummaryStats) {
    drillSummaryStats.textContent = `${drillKnownCount} of ${drillSessionCards.length} cards mastered`;
  }
  if (drillCardBody) drillCardBody.style.display = 'none';
  if (drillControlRow) drillControlRow.style.display = 'none';
  if (drillSummary) drillSummary.style.display = 'block';
  syncMediaSessionState(false);
}

function stopAudioDrill() {
  isAudioDrillActive = false;
  isAudioDrillPaused = false;
  cancelDrillSpeech();
  releaseDrillCardWaits(); // a card's await must not outlive the drill
  drillStageCard = -1;
  drillStageLeftMs = 0;
  if (audioDrillHud) audioDrillHud.style.display = 'none';
  syncMediaSessionState(false);
  updateMediaMetadata();
}

if (startAudioDrillBtn) {
  startAudioDrillBtn.addEventListener('click', () => {
    startAudioDrill();
  });
}

if (trySampleDrillBtn) {
  trySampleDrillBtn.addEventListener('click', () => {
    startSampleAudioDrill();
  });
}

if (drillKnownBtn) {
  drillKnownBtn.addEventListener('click', () => rateDrillCard(true));
}

if (drillReviewBtn) {
  drillReviewBtn.addEventListener('click', () => rateDrillCard(false));
}

if (drillPauseToggleBtn) {
  drillPauseToggleBtn.addEventListener('click', () => {
    if (isAudioDrillPaused) resumeAudioDrill();
    else pauseAudioDrill();
  });
}

if (drillStopBtn) {
  drillStopBtn.addEventListener('click', () => {
    stopAudioDrill();
  });
}

if (drillAgainBtn) {
  drillAgainBtn.addEventListener('click', () => {
    launchAudioDrillSession(drillSessionCards, { shuffle: false });
  });
}

if (drillDoneBtn) {
  drillDoneBtn.addEventListener('click', () => {
    stopAudioDrill();
  });
}

// --- CHAPTER & PAGE JUMP MODAL HANDLERS ---
function getCurrentChapter(pageIdx = currentPage) {
  if (!bookChapters || bookChapters.length === 0) return { title: "Chapter 1", pageIndex: 0 };
  let active = bookChapters[0];
  for (const ch of bookChapters) {
    if (pageIdx >= ch.pageIndex) active = ch;
    else break;
  }
  return active;
}

function setJumpModalTab(tab) {
  const showChapters = tab !== 'pages';
  tabChaptersBtn.classList.toggle('active', showChapters);
  tabPagesBtn.classList.toggle('active', !showChapters);
  chapterListView.style.display = showChapters ? 'flex' : 'none';
  pageJumpView.style.display = showChapters ? 'none' : 'flex';
}

function openJumpModal(initialTab = 'chapters') {
  pageJumpSlider.max = bookPages.length;
  pageJumpSlider.value = currentPage + 1;
  pageDirectInput.max = bookPages.length;
  pageDirectInput.value = currentPage + 1;
  sliderValueDisplay.textContent = `Page ${currentPage + 1} of ${bookPages.length}`;

  chapterListView.innerHTML = '';
  if (!bookChapters || bookChapters.length === 0) {
    chapterListView.innerHTML = '<div style="text-align:center; padding:1.5rem; color:var(--text-muted);">No separate chapters found.</div>';
  } else {
    const currentCh = getCurrentChapter();
    bookChapters.forEach((ch) => {
      const isActive = ch.pageIndex === currentCh.pageIndex && ch.title === currentCh.title;
      const item = document.createElement('div');
      item.className = `chapter-item ${isActive ? 'active' : ''}`;
      item.innerHTML = `
        <span>${escapeHtml(ch.title)}</span>
        <span style="font-size:0.75rem; color:var(--text-muted);">Pg ${ch.pageIndex + 1}</span>
      `;
      item.addEventListener('click', () => {
        stopAudio();
        currentPage = ch.pageIndex;
        currentSentenceIdx = 0;
        jumpModal.style.display = 'none';
        renderPage(currentPage);
      });
      chapterListView.appendChild(item);
    });
  }

  setJumpModalTab(initialTab);
  jumpModal.style.display = 'flex';

  const activeItem = chapterListView.querySelector('.chapter-item.active');
  if (activeItem && typeof activeItem.scrollIntoView === 'function') {
    setTimeout(() => activeItem.scrollIntoView({ block: 'nearest' }), 20);
  }
}

openJumpModalBtn.addEventListener('click', () => openJumpModal('chapters'));

if (readerChapterBtn) {
  readerChapterBtn.addEventListener('click', () => openJumpModal('chapters'));
}

if (navChapters) {
  navChapters.addEventListener('click', () => {
    closeDrawer();
    openJumpModal('chapters');
  });
}

tabChaptersBtn.addEventListener('click', () => setJumpModalTab('chapters'));
tabPagesBtn.addEventListener('click', () => setJumpModalTab('pages'));

pageJumpSlider.addEventListener('input', (e) => {
  const val = parseInt(e.target.value, 10);
  sliderValueDisplay.textContent = `Page ${val} of ${bookPages.length}`;
  pageDirectInput.value = val;
});

btnExecuteDirectJump.addEventListener('click', () => {
  let target = parseInt(pageDirectInput.value, 10);
  if (isNaN(target) || target < 1) target = 1;
  if (target > bookPages.length) target = bookPages.length;
  stopAudio();
  currentPage = target - 1;
  currentSentenceIdx = 0;
  jumpModal.style.display = 'none';
  renderPage(currentPage);
});

// --- DRAWER ACTIONS ---
function openOptionsModal() {
  optionThemeSelect.value = document.documentElement.getAttribute('data-theme') || 'dark';
  fontSelect.value = localStorage.getItem('marginalia_font_face') || 'serif';
  fontSizeSelect.value = localStorage.getItem('marginalia_font_size') || '1.15rem';
  highlightModeSelect.value = highlightMode;
  if (bionicModeSelect) bionicModeSelect.value = bionicMode;
  if (pacingRulerSelect) pacingRulerSelect.value = pacingRulerMode;
  if (smartPdfCleanupSelect) smartPdfCleanupSelect.value = smartPdfCleanup ? 'on' : 'off';
  if (skipCodeTablesSelect) skipCodeTablesSelect.value = localStorage.getItem('marginalia_skip_code_tables') || 'off';
  renderPronunciationDictUI();
  karaokeCalibrationContainer.style.display = highlightMode === 'word' ? 'block' : 'none';
  customOpenAiKeyInput.value = getByokKey('openai');
  customElevenKeyInput.value = getByokKey('eleven');
  const caps = readActionCaps();
  if (aiActionCapInput) aiActionCapInput.value = caps.aiOpsPerDay || '';
  if (audioCharCapInput) audioCharCapInput.value = caps.audioCharsPerDay || '';
  renderActionCapUsage();
  karaokeCalibrationSlider.value = userManualCalibration;
  updateSyncCalibrationLabel(userManualCalibration);
  optionsModal.style.display = 'flex';
}

btnDrawerNightToggle.addEventListener('click', () => {
  const current = document.documentElement.getAttribute('data-theme');
  const nextTheme = current === 'dark' ? 'oled'
    : current === 'oled' ? 'sepia'
      : current === 'sepia' ? 'light'
        : current === 'light' ? 'parchment'
          : 'dark';
  document.documentElement.setAttribute('data-theme', nextTheme);
  localStorage.setItem('marginalia_theme', nextTheme);
  optionThemeSelect.value = nextTheme;
});

btnDrawerOptions.addEventListener('click', () => {
  closeDrawer();
  openOptionsModal();
});

btnDrawerAbout.addEventListener('click', () => {
  closeDrawer();
  aboutModal.style.display = 'flex';
});

const FONT_FACES = {
  serif: 'var(--font-reader)',
  book: 'var(--font-book)',
  readable: 'var(--font-readable)',
  monospace: 'monospace',
  'sans-serif': 'var(--font-ui)'
};

function applyFontFace(val) {
  contentPane.style.fontFamily = FONT_FACES[val] || FONT_FACES.serif;
}

function applyReaderPreferences({ theme, font, fontSize, bionic, pacing, highlight, smartCleanup, skipCode, calibration }) {
  if (theme) {
    document.documentElement.setAttribute('data-theme', theme);
    if (optionThemeSelect) optionThemeSelect.value = theme;
  }
  if (font) {
    applyFontFace(font);
    if (fontSelect) fontSelect.value = font;
  }
  if (fontSize) {
    document.documentElement.style.setProperty('--reader-font-size', fontSize);
    document.querySelectorAll('.book-content, .text-content').forEach((el) => {
      el.style.lineHeight = '1.75';
    });
    if (fontSizeSelect) fontSizeSelect.value = fontSize;
  }
  if (highlight !== undefined) {
    highlightMode = highlight;
    if (highlightModeSelect) highlightModeSelect.value = highlight;
  }
  if (bionic !== undefined) {
    bionicMode = bionic;
    if (bionicModeSelect) bionicModeSelect.value = bionic;
  }
  if (pacing !== undefined) {
    pacingRulerMode = pacing;
    if (pacingRulerSelect) pacingRulerSelect.value = pacing;
    document.body.classList.toggle('pacing-ruler-active', pacingRulerMode === 'active');
  }
  if (smartCleanup !== undefined) {
    smartPdfCleanup = smartCleanup;
    if (smartPdfCleanupSelect) smartPdfCleanupSelect.value = smartPdfCleanup ? 'on' : 'off';
  }
  if (skipCode !== undefined && skipCodeTablesSelect) {
    skipCodeTablesSelect.value = skipCode;
  }
  if (calibration !== undefined) {
    userManualCalibration = parseFloat(calibration) || 1.0;
    if (karaokeCalibrationSlider) karaokeCalibrationSlider.value = userManualCalibration;
    updateSyncCalibrationLabel(userManualCalibration);
  }
}

fontSelect.addEventListener('change', (e) => {
  applyReaderPreferences({ font: e.target.value });
  localStorage.setItem('marginalia_font_face', e.target.value);
});

fontSizeSelect.addEventListener('change', (e) => {
  applyReaderPreferences({ fontSize: e.target.value });
  localStorage.setItem('marginalia_font_size', e.target.value);
});

optionThemeSelect.addEventListener('change', (e) => {
  applyReaderPreferences({ theme: e.target.value });
  localStorage.setItem('marginalia_theme', e.target.value);
});

highlightModeSelect.addEventListener('change', (e) => {
  karaokeCalibrationContainer.style.display = e.target.value === 'word' ? 'block' : 'none';
});

function updateSyncCalibrationLabel(val) {
  if (val === 1.0) syncCalibrationDisplay.textContent = "Normal (Auto-Sync)";
  else if (val < 1.0) syncCalibrationDisplay.textContent = `${Math.round((1 - val) * 100)}% Slower`;
  else syncCalibrationDisplay.textContent = `${Math.round((val - 1) * 100)}% Faster`;
}

karaokeCalibrationSlider.addEventListener('input', (e) => {
  const val = parseFloat(e.target.value);
  userManualCalibration = val;
  updateSyncCalibrationLabel(val);
  localStorage.setItem('marginalia_sync_calibration', val.toString());
});

saveOptionsBtn.addEventListener('click', () => {
  const selectedFont = fontSelect.value;
  const selectedSize = fontSizeSelect.value;
  const selectedTheme = optionThemeSelect.value;
  const selectedHighlight = highlightModeSelect.value;
  const openAiKey = customOpenAiKeyInput.value.trim();
  const elevenKey = customElevenKeyInput.value.trim();
  const calib = karaokeCalibrationSlider.value;
  const nextCaps = saveActionCaps({
    aiOpsPerDay: aiActionCapInput ? aiActionCapInput.value : 0,
    audioCharsPerDay: audioCharCapInput ? audioCharCapInput.value : 0
  });
  if (aiActionCapInput) aiActionCapInput.value = nextCaps.aiOpsPerDay || '';
  if (audioCharCapInput) audioCharCapInput.value = nextCaps.audioCharsPerDay || '';
  renderActionCapUsage();

  localStorage.setItem('marginalia_font_face', selectedFont);
  localStorage.setItem('marginalia_font_size', selectedSize);
  localStorage.setItem('marginalia_theme', selectedTheme);
  localStorage.setItem('marginalia_highlight_mode', selectedHighlight);
  saveByokKeys(openAiKey, elevenKey);
  localStorage.setItem('marginalia_sync_calibration', calib);

  const nextBionic = bionicModeSelect ? bionicModeSelect.value : bionicMode;
  const nextPacing = pacingRulerSelect ? pacingRulerSelect.value : pacingRulerMode;
  const nextSmartCleanup = smartPdfCleanupSelect ? (smartPdfCleanupSelect.value !== 'off') : smartPdfCleanup;
  const nextSkipCode = skipCodeTablesSelect ? skipCodeTablesSelect.value : undefined;

  if (bionicModeSelect) localStorage.setItem('marginalia_bionic_mode', nextBionic);
  if (pacingRulerSelect) localStorage.setItem('marginalia_pacing_ruler', nextPacing);
  if (smartPdfCleanupSelect) localStorage.setItem('marginalia_smart_pdf_cleanup', nextSmartCleanup ? 'on' : 'off');
  if (skipCodeTablesSelect) localStorage.setItem('marginalia_skip_code_tables', nextSkipCode);

  applyReaderPreferences({
    theme: selectedTheme,
    font: selectedFont,
    fontSize: selectedSize,
    bionic: nextBionic,
    pacing: nextPacing,
    highlight: selectedHighlight,
    smartCleanup: nextSmartCleanup,
    skipCode: nextSkipCode,
    calibration: calib
  });

  renderPage(currentPage);
  highlightActiveSentence();
  updateAuthBadge();

  saveOptionsBtn.textContent = '✓ Saved!';
  setTimeout(() => {
    saveOptionsBtn.textContent = 'Save & Done';
    closeModalById('optionsModal');
  }, 350);
});

// --- PROFILE & AUTHENTICATION CONTROLLER ---

// The Account window's HTML ships with demo values (U / user@example.com / Free Tier / 5,000 / 5,000).
// Wipe them so nobody ever sees a pretend account: on page load, on sign-out, and whenever nobody is signed in.
function resetProfileModalPlaceholders() {
  currentPlanIsPro = false;
  profileModalAvatar.textContent = '';
  profileModalEmail.textContent = '';
  profileModalTier.textContent = '';
  profileNeuralCount.textContent = '';
  profileNeuralProgress.style.width = '0%';
  profileSummaryCount.textContent = '';
  if (profileRefillNote) profileRefillNote.style.display = 'none';
  profileByokStatus.textContent = '';
  showProfileRetry(false);
  profileByokStatus.style.color = 'var(--text-muted)';
  if (profileRefillBalance) {
    profileRefillBalance.textContent = '';
    profileRefillBalance.style.display = 'none';
  }
  if (profileRefillBalanceTopup) {
    profileRefillBalanceTopup.textContent = '';
    profileRefillBalanceTopup.style.display = 'none';
  }
}
resetProfileModalPlaceholders();

// Single place that decides "is someone really signed in?", used by the header button and the Account window
async function getSignedInUser() {
  if (typeof ensureSupabaseClient === 'function') await ensureSupabaseClient();
  if (!supabaseClient) return null;
  try {
    const { data: { session } } = await supabaseClient.auth.getSession();
    return session && session.user ? session.user : null;
  } catch (e) {
    return null;
  }
}

// Check if user is signed in (freemium teaser pattern)
async function isUserSignedIn() {
  if (typeof ensureSupabaseClient === 'function') await ensureSupabaseClient();
  if (!supabaseClient) return false;
  try {
    const { data: { session } } = await supabaseClient.auth.getSession();
    return session && session.user ? true : false;
  } catch (e) {
    return false;
  }
}

function openSignInDialog() {
  resetProfileModalPlaceholders();
  closeModalById('profileModal');
  authStatusAlert.style.display = 'none';
  authModal.style.display = 'flex';
}

async function openProfileModal() {
  if (typeof ensureSupabaseClient === 'function') await ensureSupabaseClient();
  const loadToken = ++profileLoadToken;
  const user = await getSignedInUser();
  if (loadToken !== profileLoadToken) return; // a newer open superseded this one
  if (!user) {
    openSignInDialog(); // not signed in: show the sign-in dialog, never the Account window
    return;
  }

  const email = user.email || 'Reader';
  const initial = email.charAt(0).toUpperCase();

  profileModalAvatar.textContent = initial;
  profileModalEmail.textContent = email;
  profileModalTier.textContent = 'Loading your account…';
  profileNeuralCount.textContent = 'Loading…';
  profileSummaryCount.textContent = 'Loading…';
  showProfileRetry(false);
  updateReadingInsightsUI();

  // Settle within 8s even if the network stalls: never leave the window on "Loading…".
  const fetchProfile = async () => {
    let { data: profile, error: profileError } = await supabaseClient
      .from('profiles')
      .select('neural_chars_remaining, summary_credits_remaining, tier, pro_expires_at, pro_quota_resets_at, topup_neural_chars, topup_ai_ops')
      .eq('id', user.id)
      .maybeSingle();

    // If column error or schema cache issue, retry with base columns
    if (profileError && /topup_neural_chars|topup_ai_ops|column/i.test(profileError.message || '')) {
      console.warn('Retrying profile fetch without topup columns:', profileError.message);
      const fallback = await supabaseClient
        .from('profiles')
        .select('neural_chars_remaining, summary_credits_remaining, tier, pro_expires_at, pro_quota_resets_at')
        .eq('id', user.id)
        .maybeSingle();
      profile = fallback.data;
      profileError = fallback.error;
    }
    return { profile, profileError };
  };
  const timeout = new Promise((resolve) => setTimeout(() => resolve({ profile: null, profileError: { message: 'Request timed out' } }), 8000));

  let result;
  try {
    result = await Promise.race([fetchProfile(), timeout]);
  } catch (e) {
    result = { profile: null, profileError: { message: e && e.message ? e.message : 'Network error' } };
  }
  if (loadToken !== profileLoadToken) return; // stale: a newer open replaced this one

  const profile = result.profile;
  const profileError = result.profileError;

  // A failed lookup must not be shown as real numbers (it used to fall back to a full 5,000 / 3)
  if (profileError) {
    currentPlanIsPro = false;
    console.error('Failed to load profile details:', profileError);
    profileModalTier.textContent = "Couldn't load your account details";
    profileNeuralCount.textContent = 'Try again';
    profileNeuralProgress.style.width = '0%';
    profileSummaryCount.textContent = 'Try again';
    showProfileRetry(true);
    profileRefillNote.style.display = 'none';
    const keys = hasAnyByokKey();
    profileByokStatus.textContent = keys ? 'Active (Keys Configured)' : 'None Added';
    profileModal.style.display = 'flex';
    return;
  }

  const tier = profile?.tier || 'free';
  const allowance = planAllowance(profile);
  currentPlanIsPro = Boolean(allowance);
  if (tier === 'pro') {
    profileModalTier.textContent = allowance
      ? `🌟 ${PRICING.pro.name}${PRICING.pro.foundingRate ? ' (Founding Rate)' : ''} · until ${new Date(profile.pro_expires_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`
      : isProActiveClient(profile)
        ? `🌟 ${PRICING.pro.name}`
        : '⚡ Free Trial Account (Pro expired)';
  } else {
    profileModalTier.textContent = '⚡ Free Trial Account';
  }

  // Free accounts get the one-time trial; active Pro accounts get the monthly allowance.
  const charAllowance = allowance ? allowance.neuralChars : FREE_NEURAL_CHARS;
  const chars = profile?.neural_chars_remaining ?? charAllowance;
  rememberQuota('audio', chars);
  profileNeuralCount.textContent = allowance
    ? `${chars.toLocaleString()} / ${charAllowance.toLocaleString()} cloud TTS chars left / mo`
    : `${chars.toLocaleString()} / ${charAllowance.toLocaleString()} trial chars left`;
  const fillPct = Math.max(0, Math.min(100, (chars / charAllowance) * 100));
  profileNeuralProgress.style.width = `${fillPct}%`;

  const summaries = profile?.summary_credits_remaining ?? (allowance ? allowance.summaries : FREE_SUMMARY_CREDITS);
  rememberQuota('ai', summaries);
  profileSummaryCount.textContent = allowance
    ? `${summaries.toLocaleString()} of ${PRO_SUMMARY_CREDITS} AI summaries left / mo`
    : `${summaries.toLocaleString()} of ${FREE_SUMMARY_CREDITS} free summaries left`;

  // Paid allowances refill every period; say when, so a spent balance does not read as a dead end.
  // Free accounts never refill, so the line stays hidden for them.
  const refillAt = profile?.pro_quota_resets_at ? Date.parse(profile.pro_quota_resets_at) : NaN;
  if (allowance && Number.isFinite(refillAt)) {
    profileRefillNote.textContent = `\u{1F504} Refreshes ${new Date(refillAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`;
    profileRefillNote.style.display = '';
  } else {
    profileRefillNote.style.display = 'none';
  }

  // Non-expiring refill top-ups, if any, are shown separately from the monthly allowance so the
  // Account window names the real rollover balance the user already bought.
  const refillNeural = typeof profile?.topup_neural_chars === 'number' ? profile.topup_neural_chars : 0;
  const refillOps = typeof profile?.topup_ai_ops === 'number' ? profile.topup_ai_ops : 0;
  if (profileRefillBalance) {
    if (refillNeural > 0) {
      profileRefillBalance.textContent = `+${refillNeural.toLocaleString()} bonus neural chars`;
      profileRefillBalance.style.display = '';
    } else {
      profileRefillBalance.style.display = 'none';
    }
  }
  if (profileRefillBalanceTopup) {
    if (refillOps > 0) {
      profileRefillBalanceTopup.textContent = `+${refillOps.toLocaleString()} bonus AI summaries`;
      profileRefillBalanceTopup.style.display = '';
    } else {
      profileRefillBalanceTopup.style.display = 'none';
    }
  }

  const hasByok = hasAnyByokKey();
  if (hasByok) {
    profileByokStatus.textContent = "Active (Keys Configured)";
    profileByokStatus.style.color = "var(--accent)";
  } else {
    profileByokStatus.textContent = "None Added";
    profileByokStatus.style.color = "var(--text-muted)";
  }
  showProfileRetry(false);

  profileModal.style.display = 'flex';
}

creditBadge.addEventListener('click', async () => {
  const user = await getSignedInUser();
  if (user) openProfileModal();
  else openSignInDialog(); // the header says "Sign In", so it opens the sign-in dialog
});

navProfileItem.addEventListener('click', () => {
  closeDrawer();
  openProfileModal();
});

drawerHeaderProfileClick.addEventListener('click', () => {
  closeDrawer();
  openProfileModal();
});

profileOpenOptionsBtn.addEventListener('click', () => {
  closeModalById('profileModal');
  openOptionsModal();
});

profileUpgradeBtn.addEventListener('click', () => {
  closeModalById('profileModal');
  openPaywall();
});

const signOutEverywhereBtn = document.getElementById('signOutEverywhereBtn');
if (signOutEverywhereBtn) {
  signOutEverywhereBtn.addEventListener('click', async () => {
    if (!confirm('Sign out on all devices?')) return;
    try {
      if (supabaseClient && supabaseClient.auth && typeof supabaseClient.auth.signOut === 'function') {
        await supabaseClient.auth.signOut({ scope: 'global' });
      }
    } catch (e) { }
    location.reload();
  });
}

document.querySelectorAll('.currency-toggle-btn').forEach((btn) => {
  btn.addEventListener('click', () => setProCurrency(btn.dataset.currency));
});

if (profileRetryBtn) profileRetryBtn.addEventListener('click', () => openProfileModal());

profileSignOutBtn.addEventListener('click', async () => {
  if (confirm("Are you sure you want to sign out of your account?")) {
    if (supabaseClient) {
      await supabaseClient.auth.signOut().catch(() => { });
    }
    localStorage.removeItem('marginalia_auth_token');
    localStorage.removeItem('marginalia_auth_user');
    // Signed-out records are a separate namespace: the next account on this browser must not see or
    // upload the previous account's notes, bookmarks or words.
    setSyncOwner('');
    if (currentDocName) {
      refreshCurrentDocAnnotations().then(() => renderPage(currentPage)).catch(() => { });
    }
    renderSyncHealth();
    resetProfileModalPlaceholders();
    closeModalById('profileModal');
    updateAuthBadge();
    alert("Signed out successfully.");
  }
});

function showAuthAlert(msg, type = "error") {
  authStatusAlert.style.display = 'block';
  authStatusAlert.textContent = msg;
  if (type === "error") {
    authStatusAlert.style.background = 'rgba(239, 68, 68, 0.15)';
    authStatusAlert.style.color = '#ef4444';
    authStatusAlert.style.border = '1px solid rgba(239, 68, 68, 0.3)';
  } else if (type === "success") {
    authStatusAlert.style.background = 'rgba(16, 185, 129, 0.15)';
    authStatusAlert.style.color = '#10b981';
    authStatusAlert.style.border = '1px solid rgba(16, 185, 129, 0.3)';
  } else {
    authStatusAlert.style.background = 'rgba(56, 189, 248, 0.15)';
    authStatusAlert.style.color = 'var(--accent)';
    authStatusAlert.style.border = '1px solid rgba(56, 189, 248, 0.3)';
  }
}

// The session JWT is never stored here. supabase-js already persists and refreshes the session in
// its own storage; copying the access token into a second localStorage key just widened the blast
// radius of any script that could read it. Tokens now come only from the live session.
async function getFreshAuthToken() {
  if (typeof ensureSupabaseClient === 'function') await ensureSupabaseClient();
  if (supabaseClient) {
    try {
      const { data: { session } } = await supabaseClient.auth.getSession();
      if (session?.access_token) return session.access_token;
    } catch (e) { }
  }
  return null;
}

// One-time cleanup for devices that still carry values written by earlier versions: the duplicated
// session token and the two BYOK keys, which now live in IndexedDB (see readByokKey/saveByokKeys).
try {
  localStorage.removeItem('marginalia_auth_token');
  localStorage.removeItem('marginalia_byok_openai');
  localStorage.removeItem('marginalia_byok_eleven');
} catch { }

// The badge is an icon plus a label. Narrow phones hide the label in CSS and keep the icon, so the
// account control still fits in the header next to Open / Search / Summary.
function setCreditBadge(icon, label) {
  // A signed-in reader gets their initial as a monogram; signed-out states get no avatar at all.
  // The old emoji avatars (👤 ⚡ 🔑) were the last glyphs leaking into the otherwise drawn chrome.
  const monogram = icon ? `<span class="user-avatar-mini">${escapeHtml(icon)}</span>` : '';
  creditDisplay.innerHTML = monogram + `<span class="credit-label">${escapeHtml(label)}</span>`;
}

async function updateAuthBadge(explicitRemaining = null) {
  if (typeof ensureSupabaseClient === 'function') await ensureSupabaseClient();
  const hasByok = hasAnyByokKey();

  if (!supabaseClient) {
    if (hasByok) setCreditBadge('', 'BYOK Active');
    else setCreditBadge('', 'Free Tier');
    drawerUserTitle.textContent = "Marginalia Library";
    drawerUserSubtitle.textContent = "Tap to sign in";
    return;
  }

  const { data: { session } } = await supabaseClient.auth.getSession();
  if (session && session.user) {
    const email = session.user.email || 'Reader';
    const initial = email.charAt(0).toUpperCase();

    drawerUserTitle.textContent = email;
    drawerUserSubtitle.textContent = "Signed In • Tap for Profile";

    if (hasByok) {
      setCreditBadge(initial, 'BYOK Active');
      return;
    }

    if (explicitRemaining !== null) {
      setCreditBadge(initial, String(explicitRemaining.toLocaleString()));
      return;
    }

    const { data: profile } = await supabaseClient
      .from('profiles')
      .select('neural_chars_remaining')
      .eq('id', session.user.id)
      .maybeSingle();

    const remaining = profile ? profile.neural_chars_remaining : FREE_NEURAL_CHARS;
    rememberQuota('audio', remaining);
    setCreditBadge(initial, String(remaining.toLocaleString()));
  } else {
    if (hasByok) setCreditBadge('', 'BYOK Active');
    else setCreditBadge('', 'Sign In');
    drawerUserTitle.textContent = "Marginalia Library";
    drawerUserSubtitle.textContent = "Tap to sign in";
    resetProfileModalPlaceholders();
  }
}

// --- AUTH: SERVER-SIDE RATE LIMITING + TURNSTILE ---------------------------------------------
// Sign-in no longer calls Supabase Auth from the browser, because then the only throttle would be
// a disabled button. /api/auth verifies the Turnstile challenge, applies the per-email and per-IP
// limits on the server and only then reaches Supabase. A 429 tells us exactly how long to wait, and
// whether the next attempt needs a CAPTCHA.
const TURNSTILE_SITE_KEY = (
  document.querySelector('meta[name="turnstile-site-key"]')?.content || ''
).trim();

let turnstileWidgetId = null;
let captchaToken = '';
let captchaRequired = false;
let authFailures = 0;
let authCooldownTimer = null;

function turnstileReady() {
  return Boolean(TURNSTILE_SITE_KEY && window.turnstile && turnstileWidgetEl);
}

// The Turnstile script is async, so it may still be loading when a 429 asks for a challenge.
// Poll briefly instead of depending on a load callback that could fire before app.js runs.
let turnstileWaitTimer = null;

function renderTurnstileWidget() {
  if (!turnstileReady() || turnstileWidgetId !== null) return false;
  turnstileWidgetId = window.turnstile.render(turnstileWidgetEl, {
    sitekey: TURNSTILE_SITE_KEY,
    // /api/auth requires siteverify to report this action back unchanged.
    action: 'auth',
    callback: (token) => { captchaToken = token || ''; },
    'expired-callback': () => { captchaToken = ''; },
    'error-callback': () => {
      captchaToken = '';
      if (typeof turnstileFallback !== 'undefined' && turnstileFallback) turnstileFallback.style.display = '';
      if (typeof showAuthAlert === 'function') showAuthAlert("The verification widget couldn't load. Check your connection or disable any blockers, then try again.", 'error');
    }
  });
  if (typeof turnstileFallback !== 'undefined' && turnstileFallback) turnstileFallback.style.display = 'none';
  return true;
}

// Renders the widget once and keeps it on screen for every following attempt.
function showCaptchaChallenge() {
  if (!TURNSTILE_SITE_KEY || !turnstileWrap || !turnstileWidgetEl) return;
  captchaRequired = true;
  turnstileWrap.style.display = '';
  if (typeof turnstileFallback !== 'undefined' && turnstileFallback) turnstileFallback.style.display = 'none';

  if (!(typeof window !== 'undefined' && window.turnstile)) {
    if (typeof turnstileFallback !== 'undefined' && turnstileFallback) turnstileFallback.style.display = '';
    if (typeof showAuthAlert === 'function') showAuthAlert("The verification widget couldn't load. Check your connection or disable any blockers, then try again.", 'error');
  }

  if (renderTurnstileWidget() || turnstileWaitTimer) return;

  let attempts = 0;
  turnstileWaitTimer = setInterval(() => {
    attempts += 1;
    if (renderTurnstileWidget()) {
      if (typeof turnstileFallback !== 'undefined' && turnstileFallback) turnstileFallback.style.display = 'none';
      clearInterval(turnstileWaitTimer);
      turnstileWaitTimer = null;
      return;
    }
    if (attempts >= 40) {
      clearInterval(turnstileWaitTimer);
      turnstileWaitTimer = null;
      if (typeof turnstileFallback !== 'undefined' && turnstileFallback) turnstileFallback.style.display = '';
      if (typeof showAuthAlert === 'function') showAuthAlert("The verification widget couldn't load. Check your connection or disable any blockers, then try again.", 'error');
    }
  }, 300);
}

// A used or expired token cannot be reused, so every attempt after the first needs a reset.
function resetCaptchaChallenge() {
  captchaToken = '';
  if (window.turnstile && turnstileWidgetId !== null) {
    try { window.turnstile.reset(turnstileWidgetId); } catch (e) { }
  }
}

function setAuthBusy(busy, label) {
  authSignInBtn.disabled = busy;
  authSignUpBtn.disabled = busy;
  if (authResetBtn) authResetBtn.disabled = busy;
  if (label) authSignInBtn.textContent = label;
  else authSignInBtn.textContent = 'Sign In';
}

function clearAuthCooldown() {
  if (authCooldownTimer) { clearInterval(authCooldownTimer); authCooldownTimer = null; }
  if (authLockoutNote) { authLockoutNote.style.display = 'none'; authLockoutNote.textContent = ''; }
  setAuthBusy(false);
}

// The countdown is driven by the server's Retry-After, not a guess, so the button never re-enables
// early and the reader is never left staring at a dead form.
function startAuthCooldown(seconds, reason) {
  const until = Date.now() + Math.max(1, Number(seconds) || 30) * 1000;
  if (authCooldownTimer) clearInterval(authCooldownTimer);

  const tick = () => {
    const left = Math.max(0, Math.ceil((until - Date.now()) / 1000));
    if (authLockoutNote) {
      authLockoutNote.style.display = 'block';
      authLockoutNote.textContent = left > 0
        ? `${reason} Try again in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}.`
        : '';
    }
    if (left <= 0) clearAuthCooldown();
  };

  setAuthBusy(true, 'Please wait…');
  tick();
  authCooldownTimer = setInterval(tick, 1000);
}

// --- AI ROUTE GATES: RATE LIMITS AND EMAIL VERIFICATION ---
// /api/tts and /api/summarize answer 429 with a Retry-After, and 403 with EMAIL_VERIFICATION_REQUIRED
// for a signed-in account that has not confirmed its address. Both used to reach the reader as raw
// server codes in an alert; these mirror the auth flow, which counts the wait down and says what to
// do next instead of re-enabling a dead button.
let readerNoticeTimer = null;
let readerNoticeEl = null;
let readerLockedUntil = 0;

function clearReaderNotice() {
  if (readerNoticeTimer) { clearInterval(readerNoticeTimer); readerNoticeTimer = null; }
  if (readerNoticeEl) { readerNoticeEl.remove(); readerNoticeEl = null; }
  readerLockedUntil = 0;
}

function retryAfterSeconds(res, data) {
  return Number(data && data.retryAfter) ||
    Number(res && res.headers && res.headers.get('Retry-After')) || 30;
}

// One notice that counts down from the server's Retry-After (never a guess), so the reader can see how
// long the pause is and what to do when it ends.
function showReaderCountdown(seconds, reason, onReady) {
  clearReaderNotice();
  const until = Date.now() + Math.max(1, Number(seconds) || 30) * 1000;
  readerLockedUntil = until;

  const el = document.createElement('div');
  el.style.cssText = 'position:fixed; left:50%; bottom:calc(var(--safe-bottom) + 90px); transform:translateX(-50%); max-width:90vw; background:var(--panel-bg); color:var(--text-main); border:1px solid var(--border); padding:0.55rem 0.9rem; border-radius:8px; font-size:0.8rem; text-align:center; z-index:9999; box-shadow:0 4px 14px rgba(0,0,0,0.35);';
  document.body.appendChild(el);
  readerNoticeEl = el;

  const tick = () => {
    const left = Math.max(0, Math.ceil((until - Date.now()) / 1000));
    if (left <= 0) {
      clearReaderNotice();
      if (typeof onReady === 'function') onReady();
      return;
    }
    el.textContent = `${reason} Try again in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}.`;
  };
  tick();
  readerNoticeTimer = setInterval(tick, 1000);
}

// Returns true when the response was one of these two gates, so the caller can stop and explain rather
// than surfacing the server code.
function explainAiRefusal(status, code, retryAfter, onReady) {
  if (status === 429) {
    showReaderCountdown(retryAfter, code === 'TEMP_LOCKOUT'
      ? 'Too many requests — AI reading is paused for your protection.'
      : 'Too many AI requests.', onReady);
    return true;
  }
  if (status === 403 && code === 'EMAIL_VERIFICATION_REQUIRED') {
    updateAuthBadge();
    authModal.style.display = 'flex';
    showAuthAlert('Confirm your email address to use AI reading. Open the link we emailed you, then sign in again.', 'error');
    return true;
  }
  return false;
}

async function submitAuth(action) {
  if (typeof ensureSupabaseClient === 'function') await ensureSupabaseClient();
  authStatusAlert.style.display = 'none';
  if (!supabaseClient) {
    showAuthAlert('Supabase credentials not configured in app.js.', 'error');
    return;
  }

  const email = authEmail.value.trim();
  const password = authPass.value;
  if (!email) {
    showAuthAlert('Please enter your email address.', 'error');
    return;
  }
  if (action !== 'reset' && !password) {
    showAuthAlert('Please enter both email and password.', 'error');
    return;
  }
  if (TURNSTILE_SITE_KEY && captchaRequired && !captchaToken) {
    showAuthAlert('Please complete the verification challenge below.', 'error');
    showCaptchaChallenge();
    return;
  }

  setAuthBusy(true, action === 'reset' ? 'Sending…' : 'Signing in...');

  try {
    const res = await fetch('/api/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, email, password, captchaToken })
    });
    const data = await res.json().catch(() => ({}));

    if (res.status === 429) {
      const retryAfter = Number(data.retryAfter) || Number(res.headers.get('Retry-After')) || 30;
      if (data.requireCaptcha) showCaptchaChallenge();
      else resetCaptchaChallenge();
      const reason = data.error === 'TEMP_LOCKOUT'
        ? 'Too many attempts — sign-in is paused for your protection.'
        : 'Too many attempts.';
      showAuthAlert(reason, 'error');
      startAuthCooldown(retryAfter, reason);
      return;
    }

    if (!res.ok) {
      // A Turnstile-protected deployment answers the first attempt with requireCaptcha, before any
      // password is checked. That is not a failed sign-in: show the challenge straight away, because
      // the message the reader just got tells them to complete something that was never on screen.
      if (data.requireCaptcha) {
        showCaptchaChallenge();
        // A token that was sent and refused cannot be used again, so start the widget over.
        resetCaptchaChallenge();
        showAuthAlert(data.error || 'Please complete the verification challenge below.', 'error');
        return;
      }
      authFailures += 1;
      if (authFailures >= 3) showCaptchaChallenge();
      else resetCaptchaChallenge();
      showAuthAlert(data.error || 'Authentication failed. Please try again.', 'error');
      return;
    }

    authFailures = 0;

    if (action === 'reset') {
      showAuthAlert('If that email has an account, a password reset link is on its way.', 'success');
      resetCaptchaChallenge();
      return;
    }

    if (data.needsEmailConfirmation) {
      showAuthAlert("Account created! Check your email inbox to confirm your address before signing in.", 'info');
      resetCaptchaChallenge();
      return;
    }

    const session = data.session;
    if (!session?.access_token) {
      showAuthAlert('The sign-in service returned no session. Please try again.', 'error');
      resetCaptchaChallenge();
      return;
    }

    // Hand the session to supabase-js so every later request carries the same JWT it manages.
    await supabaseClient.auth.setSession({
      access_token: session.access_token,
      refresh_token: session.refresh_token || ''
    });
    if (session.user) localStorage.setItem('marginalia_auth_user', JSON.stringify(session.user));

    // Signing in is the moment another device's reading positions, notes and words become relevant.
    setSyncOwner(session.user?.id || '');
    restoreProgressFromCloud();
    syncAllCloudData();
    // A referral code parked before sign-up can only be credited now, to the account just created.
    redeemPendingReferral();

    showAuthAlert(action === 'signup' ? 'Account created & signed in!' : 'Success! Signed in.', 'success');
    resetCaptchaChallenge();
    setTimeout(() => {
      authModal.style.display = 'none';
      updateAuthBadge();
    }, 500);
  } catch (err) {
    showAuthAlert(err.message || 'Could not reach the sign-in service. Please try again.', 'error');
  } finally {
    if (!authCooldownTimer) setAuthBusy(false);
  }
}

authSignInBtn.addEventListener('click', () => submitAuth('signin'));

authSignUpBtn.addEventListener('click', () => submitAuth('signup'));

if (authResetBtn) {
  authResetBtn.addEventListener('click', () => submitAuth('reset'));
}

// --- PASSWORD RECOVERY: THE LANDING HALF ---
// The recovery email links to site_url with the session in the URL hash, e.g.
//   #access_token=…&refresh_token=…&type=recovery
// supabase-js consumes that hash on load, so the token is read here first and the hash is cleared
// before anything else can see it. The password change goes through /api/auth like every other
// auth action, so this flow inherits the same ip rate limit and the same Supabase error messages
// instead of calling GoTrue from the browser.
const recoveryModal = document.getElementById('recoveryModal');
const recoveryPass = document.getElementById('recoveryPass');
const recoverySubmitBtn = document.getElementById('recoverySubmitBtn');
const recoveryStatusAlert = document.getElementById('recoveryStatusAlert');
const recoveryHash = new URLSearchParams((window.location.hash || '').replace(/^#/, ''));
const recoveryAccessToken = recoveryHash.get('type') === 'recovery'
  ? (recoveryHash.get('access_token') || '')
  : '';

function showRecoveryAlert(msg, type = 'error') {
  recoveryStatusAlert.style.display = 'block';
  recoveryStatusAlert.textContent = msg;
  if (type === 'success') {
    recoveryStatusAlert.style.background = 'rgba(16, 185, 129, 0.15)';
    recoveryStatusAlert.style.color = '#10b981';
    recoveryStatusAlert.style.border = '1px solid rgba(16, 185, 129, 0.3)';
  } else {
    recoveryStatusAlert.style.background = 'rgba(239, 68, 68, 0.15)';
    recoveryStatusAlert.style.color = '#ef4444';
    recoveryStatusAlert.style.border = '1px solid rgba(239, 68, 68, 0.3)';
  }
}

async function submitNewPassword() {
  if (typeof ensureSupabaseClient === 'function') await ensureSupabaseClient();
  const password = recoveryPass.value;
  if (password.length < 6) {
    showRecoveryAlert('Passwords need at least 6 characters.', 'error');
    return;
  }

  recoverySubmitBtn.disabled = true;
  recoverySubmitBtn.textContent = 'Updating…';

  try {
    const res = await fetch('/api/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'update-password', accessToken: recoveryAccessToken, password })
    });
    const data = await res.json().catch(() => ({}));

    if (!res.ok) {
      showRecoveryAlert(
        data.error || 'Could not update your password. Please request a new reset link.',
        'error'
      );
      return;
    }

    // Hand the reader to the sign-in form rather than leaving the recovery session dangling.
    recoveryModal.style.display = 'none';
    authModal.style.display = 'flex';
    showAuthAlert('Password updated. Sign in with your new password.', 'success');
  } catch (err) {
    showRecoveryAlert('Could not reach the sign-in service. Please try again.', 'error');
  } finally {
    recoverySubmitBtn.disabled = false;
    recoverySubmitBtn.textContent = 'Update Password';
  }
}

if (recoveryAccessToken) {
  // Drop the token from the address bar so it is not left in history, a screenshot or a shared link.
  history.replaceState(null, '', window.location.pathname + window.location.search);
  recoveryModal.style.display = 'flex';
  recoverySubmitBtn.addEventListener('click', submitNewPassword);
  recoveryPass.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') submitNewPassword();
  });
  setTimeout(() => recoveryPass.focus(), 50);
} else if (recoveryHash.get('error')) {
  // Supabase sends an expired or already-used link back with error / error_description instead of a
  // token. Say so on the sign-in form, where "Forgot password?" is one tap away.
  authModal.style.display = 'flex';
  showAuthAlert('That reset link has expired or was already used. Request a new one.', 'error');
}

// --- AI SUMMARIZER (3-TIER RESILIENT PIPELINE) ---
const SUMMARY_STOPWORDS = new Set(("a about above after again all also am an and any are as at be because been before being below between both but by can could did do does doing down during each few for from further had has have having he her here hers him his how i if in into is it its just me more most my no nor not of off on once only or other our out over own same she should so some such than that the their them then there these they this those through to too under until up very was we were what when where which while who whom why will with would you your").split(' '));

function showToast(msg) {
  const t = document.createElement('div');
  t.textContent = msg;
  t.style.cssText = 'position:fixed; left:50%; bottom:calc(var(--safe-bottom) + 90px); transform:translateX(-50%); max-width:90vw; background:var(--panel-bg); color:var(--text-main); border:1px solid var(--border); padding:0.55rem 0.9rem; border-radius:8px; font-size:0.8rem; z-index:9999; box-shadow:0 4px 14px rgba(0,0,0,0.35);';
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 4500);
}

function extractiveSummary(text, mode) {
  const sents = splitIntoSentences(text).map(s => s.trim()).filter(s => s.split(/\s+/).length >= 5);
  if (sents.length <= 4) return sents.join(' ');

  const tokenize = s => (s.toLowerCase().match(/[a-z][a-z'-]+/g) || []).filter(w => w.length > 2 && !SUMMARY_STOPWORDS.has(w));
  const freq = new Map();
  sents.forEach(s => tokenize(s).forEach(w => freq.set(w, (freq.get(w) || 0) + 1)));
  let maxF = 1;
  freq.forEach(v => { if (v > maxF) maxF = v; });

  const scored = sents.map((s, i) => {
    const toks = tokenize(s);
    if (!toks.length) return { s, i, score: 0 };
    let sum = 0;
    toks.forEach(w => { sum += freq.get(w) / maxF; });
    let score = sum / Math.sqrt(toks.length);
    if (s.split(/\s+/).length > 60) score *= 0.6;
    return { s, i, score };
  });

  let picked;
  if (mode === 'chapter') {
    const target = Math.min(10, Math.max(4, Math.round(sents.length * 0.2)));
    picked = scored.slice(0, 3).map(x => ({ ...x, score: x.score * 1.15 }))
      .concat(scored.slice(3))
      .sort((a, b) => b.score - a.score).slice(0, target);
  } else {
    const target = Math.min(14, Math.max(6, Math.round(sents.length / 40)));
    const bucketSize = Math.ceil(scored.length / target);
    picked = [];
    for (let b = 0; b < scored.length; b += bucketSize) {
      const bucket = scored.slice(b, b + bucketSize);
      picked.push(bucket.reduce((best, x) => (x.score > best.score ? x : best), bucket[0]));
    }
  }
  return picked.sort((a, b) => a.i - b.i).map(p => p.s).join(' ');
}

async function summarizeWithOpenAI(text, mode, apiKey) {
  if (typeof ensureSupabaseClient === 'function') await ensureSupabaseClient();
  const system = mode === 'chapter'
    ? "Summarize the given text faithfully in 1-3 short paragraphs of plain prose. No markdown, no bullet points, no headings."
    : "Write the key takeaways of the given text as 6-10 complete sentences of plain prose. No markdown, no bullet points, no headings.";
  const call = async (user) => {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        temperature: 0.3,
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }]
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error?.message || `OpenAI error ${res.status}`);
    return (data.choices?.[0]?.message?.content || '').trim();
  };

  const CHUNK = 24000, MAX_CHUNKS = 8;
  const chunks = [];
  for (let i = 0; i < text.length && chunks.length < MAX_CHUNKS; i += CHUNK) chunks.push(text.slice(i, i + CHUNK));
  const parts = [];
  for (const c of chunks) parts.push(await call(c));
  let out = parts.length === 1 ? parts[0] : await call("Combine these partial summaries into one coherent summary:\n\n" + parts.join('\n\n'));
  return out.replace(/^[\s>*#•\-]+/gm, '').trim();
}

function getActiveChapterText() {
  const flatten = (items) => items.map(it => typeof it === 'string' ? it : (it?.caption || '')).join(' ');
  if (!originalBookPages && bookChapters && bookChapters.length > 1) {
    const ch = getCurrentChapter();
    const idx = bookChapters.indexOf(ch);
    const start = ch.pageIndex;
    const end = idx >= 0 && idx < bookChapters.length - 1 ? bookChapters[idx + 1].pageIndex : bookPages.length;
    return flatten(bookPages.slice(start, end).flat());
  }
  return flatten(bookPages[currentPage] || []);
}

function summarySourceText(mode) {
  const flatten = (items) => items.map(it => typeof it === 'string' ? it : (it?.caption || '')).join(' ');
  if (mode === 'chapter') return getActiveChapterText();
  return flatten((bookPages || []).flat());
}

// Show a generated or saved summary in the reader while keeping the book underneath reachable.
function presentSummaryText(text, label, sourceName) {
  const sentences = splitIntoSentences(text);
  if (!sentences.length) return false;
  if (!originalBookPages) {
    originalBookPages = bookPages;
    originalDocName = currentDocName;
    originalPage = currentPage;
  }
  bookPages = [];
  for (let i = 0; i < sentences.length; i += 4) bookPages.push(sentences.slice(i, i + 4));
  currentDocName = `${label || 'Summary'}:${sourceName || originalDocName}`;
  docTitle.textContent = currentDocName;
  summaryReturnSpan.style.display = 'inline-block';
  currentPage = 0;
  currentSentenceIdx = 0;
  renderPage(0);
  return true;
}

function refreshSummaryPreflight() {
  if (!summaryPreflightEstimate || !summaryPreflightCap) return;
  const chapterEstimate = estimateAiAction(summarySourceText('chapter').length);
  const documentEstimate = estimateAiAction(summarySourceText('key_takeaways').length);
  const remaining = readRememberedQuota('ai');
  const caps = readActionCaps();
  const usage = readActionUsage();
  const byok = Boolean(localStorage.getItem('marginalia_byok_openai'));
  const chapterGate = checkActionBudget({ kind: 'ai', estimate: chapterEstimate, caps, usage, remaining, funded: !byok });
  const documentGate = checkActionBudget({ kind: 'ai', estimate: documentEstimate, caps, usage, remaining, funded: !byok });

  summaryPreflightEstimate.textContent = `Section: 1 AI op · ${formatActionDuration(chapterEstimate.seconds)}  ·  Document: 1 AI op · ${formatActionDuration(documentEstimate.seconds)}`;
  const balance = byok
    ? 'Personal OpenAI key: no account credit is spent.'
    : remaining === null
      ? 'Credit balance will be checked when the request starts.'
      : `${remaining.toLocaleString()} AI credit${remaining === 1 ? '' : 's'} available.`;
  const capLine = caps.aiOpsPerDay > 0
    ? ` Daily cap: ${usage.aiOps.toLocaleString()} of ${caps.aiOpsPerDay.toLocaleString()} AI actions used.`
    : ' No daily AI cap. Set one in Options.';
  const blocked = !chapterGate.ok || !documentGate.ok;
  summaryPreflight.classList.toggle('blocked', blocked);
  summaryPreflightCap.textContent = blocked
    ? (chapterGate.ok ? documentGate.message : chapterGate.message)
    : `${balance}${capLine}`;
}

summarizeBtn.addEventListener('click', async () => {
  if (originalBookPages) { showToast("Return to the book first (← Book) to summarize it again."); return; }
  const customOpenAi = getByokKey('openai');
  let notice = "Free offline summary: no key or account needed";
  let isGuest = false;
  let signedIn = false;
  if (customOpenAi) {
    notice = "Using your OpenAI key (AI summary)";
  } else {
    const token = await getFreshAuthToken();
    if (token && supabaseClient) {
      try {
        const { data: { session } } = await supabaseClient.auth.getSession();
        if (session) {
          signedIn = true;
          const { data: profile, error: profileError } = await supabaseClient.from('profiles').select('summary_credits_remaining, tier, pro_expires_at').eq('id', session.user.id).maybeSingle();
          if (profileError || !profile) {
            notice = "Couldn't load summary credits. Try again.";
          } else {
            const allowance = planAllowance(profile);
            currentPlanIsPro = Boolean(allowance);
            const remainingOps = profile.summary_credits_remaining ?? (allowance ? allowance.summaries : FREE_SUMMARY_CREDITS);
            rememberQuota('ai', remainingOps);
            if (allowance) {
              notice = `${PRICING.pro.name}: ${remainingOps} of ${PRO_SUMMARY_CREDITS} AI summaries left / mo`;
            } else {
              notice = remainingOps > 0
                ? `Free plan: ${remainingOps} of ${FREE_SUMMARY_CREDITS} free summaries left`
                : `No AI summaries left — BYOK in Options is free, or upgrade to ${PRICING.pro.name}`;
            }
          }
        }
      } catch (e) {
        notice = "Couldn't load summary credits. Try again.";
      }
    }
    if (!signedIn) {
      const guest = await getGuestSummaryState();
      if (guest.remaining <= 0) {
        // The auth dialog already carries the value-first copy when it opens.
        openSignInDialog();
        return;
      }
      isGuest = true;
      notice = guest.remaining === 1
        ? '1 free AI summary left — no account needed.'
        : `${guest.remaining} free AI summaries left — no account needed.`;
    }
  }
  summaryTrialNotice.textContent = notice;
  summaryTrialNotice.dataset.guest = isGuest ? '1' : '';
  refreshSummaryPreflight();
  summaryModal.style.display = 'flex';
});

function showGuestSignInWall() {
  openSignInDialog();
  renderPage(currentPage);
}

async function triggerSummarize(mode) {
  if (typeof ensureSupabaseClient === 'function') await ensureSupabaseClient();
  const runToken = ++summaryLoadToken;
  summaryModal.style.display = 'none';
  stopAudio();

  const customOpenAi = getByokKey('openai');
  const text = summarySourceText(mode);
  if (!text.trim()) { alert("No text to summarize."); return; }

  const authToken = customOpenAi ? null : await getFreshAuthToken();
  const guestState = (!customOpenAi && !authToken) ? await getGuestSummaryState() : null;
  const isGuestSummary = Boolean(guestState && guestState.remaining > 0);
  if (guestState && guestState.remaining <= 0) {
    showGuestSignInWall();
    return;
  }

  const summaryEstimate = estimateAiAction(text.length);
  const budget = actionBudgetGate('ai', summaryEstimate, { funded: !customOpenAi && !isGuestSummary });
  if (!budget.ok) {
    showToast(budget.message);
    refreshSummaryPreflight();
    if (budget.reason === 'low-balance') openPaywall();
    return;
  }

  const summaryBookTitle = currentDocName;
  contentPane.innerHTML = `<div style="text-align:center; padding:3rem; color:var(--text-muted); font-style:italic;">Generating summary...</div>`;

  let summary = '';
  let label = 'Summary';
  let aiOpConsumed = false;

  try {
    if (customOpenAi) {
      try {
        summary = await summarizeWithOpenAI(text, mode, customOpenAi);
        label = 'AI Summary';
        aiOpConsumed = true;
      } catch (e) {
        console.warn('OpenAI summary fallback:', e);
        showToast(`OpenAI key error (${e.message}). Using offline summary.`);
      }
    } else {
      const token = authToken;
      if (token) {
        try {
          const headers = { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` };
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 20000);
          let res;
          try {
            res = await fetch('/api/summarize', { method: 'POST', headers, body: JSON.stringify({ text, mode }), signal: controller.signal });
          } finally {
            clearTimeout(timeoutId);
          }
          if (runToken !== summaryLoadToken) return; // a newer summary superseded this one
          const data = await res.json().catch(() => null);
          if (data && res.status === 401) {
            updateAuthBadge();
            authModal.style.display = 'flex';
            showAuthAlert(data.error || "Authentication error. Please sign in again.", "error");
            renderPage(currentPage);
            return;
          }
          if (data && (res.status === 402 || data.trialExhausted)) {
            profileSummaryCount.textContent = currentPlanIsPro
              ? `0 of ${PRO_SUMMARY_CREDITS} AI summaries left / mo`
              : `0 of ${FREE_SUMMARY_CREDITS} free summaries left`;
            showToast("AI summaries used up. Using offline summary.");
            openPaywall();
          } else if (explainAiRefusal(res.status, data && data.error, retryAfterSeconds(res, data))) {
            // Verification gate or rate limit: already explained; the offline summary below still reads.
          } else if (res.ok && data && data.summary) {
            summary = data.summary;
            label = 'AI Summary';
            aiOpConsumed = true;
            // the server tells us exactly how many are left after this one
            if (data.unlimited) {
              profileSummaryCount.textContent = 'Unlimited (BYOK)';
            } else if (typeof data.summaries_remaining === 'number') {
              rememberQuota('ai', data.summaries_remaining);
              const rem = Math.max(0, data.summaries_remaining);
              profileSummaryCount.textContent = currentPlanIsPro
                ? `${rem} of ${PRO_SUMMARY_CREDITS} AI summaries left / mo`
                : `${rem} of ${FREE_SUMMARY_CREDITS} free summaries left`;
              showToast(rem === 0
                ? "That was your last AI summary."
                : `AI summaries left: ${rem}`);
            }
          } else {
            const why = (data && data.error) ? data.error : `server error ${res.status}`;
            showToast(`AI summary unavailable (${String(why).slice(0, 80)}). Using offline summary.`);
          }
        } catch (e) {
          console.warn('Backend summary network fallback:', e);
        }
      } else if (isGuestSummary) {
        try {
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 20000);
          let res;
          try {
            res = await fetch('/api/summarize', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ text, mode, guest: true }),
              signal: controller.signal
            });
          } finally {
            clearTimeout(timeoutId);
          }
          if (runToken !== summaryLoadToken) return;
          if (res.status === 429) {
            // The server's one-summary guest allowance is already spent (for example after local
            // storage was cleared). Treat it like the local limit and open the sign-in wall.
            await markGuestSummaryUsed();
            showGuestSignInWall();
            return;
          }
          const data = await res.json().catch(() => null);
          if (explainAiRefusal(res.status, data && data.error, retryAfterSeconds(res, data))) {
            // Verification gate or rate limit: already explained; the offline summary below still reads.
          } else if (res.ok && data && data.summary) {
            summary = data.summary;
            label = 'AI Summary';
            aiOpConsumed = true;
            await markGuestSummaryUsed();
            summaryTrialNotice.textContent = 'Guest preview used — sign in to unlock remaining free trial summaries.';
          } else {
            const why = (data && data.error) ? data.error : `server error ${res.status}`;
            showToast(`AI summary unavailable (${String(why).slice(0, 80)}). Using offline summary.`);
          }
        } catch (e) {
          console.warn('Guest summary network fallback:', e);
        }
      }
    }

    if (!summary) {
      summary = extractiveSummary(text, mode);
      label = 'Offline Summary';
    }
    if (!summary.trim()) throw new Error("Couldn't find enough text to summarize.");
    if (aiOpConsumed) recordActionUsage('ai', 1);
    if (runToken !== summaryLoadToken) return; // stale: do not overwrite the newer view
    // Keep the summary beside the book so library search can find it offline and the reader can
    // reopen it from the palette after a reload.
    await saveSummaryToDB({ bookTitle: summaryBookTitle, mode, label, text: summary });
    presentSummaryText(summary, label);

    isPlaying = true;
    playCurrentSentence();
  } catch (e) {
    alert(e.message);
    renderPage(currentPage);
  }
}

sumChapterBtn.addEventListener('click', () => triggerSummarize('chapter'));
sumKeyTakeawaysBtn.addEventListener('click', () => triggerSummarize('key_takeaways'));

exitSummaryBtn.addEventListener('click', () => {
  if (originalBookPages) {
    stopAudio();
    bookPages = originalBookPages;
    currentDocName = originalDocName;
    currentPage = originalPage;
    originalBookPages = null;
    docTitle.textContent = currentDocName;
    summaryReturnSpan.style.display = 'none';
    refreshCurrentDocAnnotations().then(() => renderPage(currentPage));
  }
});

// --- CADENCE TIMELINE ENGINE ---
// Karaoke run for a clause stream: each clause contributes its own words, its own duration and the
// point where its audio starts, so the highlight crosses clause boundaries with no gap. Clause text
// is the normalized spoken sentence, so a unit expansion ("kWh" -> "kilowatt hours") can add words
// and push every later index off its word. When the clauses do not cover exactly the words on
// screen, the visible words are scaled across the audio scheduled so far instead: that timing is
// an estimate, but every index stays on its own word.
function buildClauseKaraokeTimeline(clauseRuns, visibleWords, playbackSpeed) {
  const timeline = [];
  let covered = 0;
  let end = 0;
  (clauseRuns || []).forEach((run) => {
    if (!run || !run.words || !run.words.length || !(run.duration > 0)) return;
    const offset = run.offset || 0;
    covered += run.words.length;
    end = Math.max(end, offset + run.duration);
    computeWordTimeline(run.words, playbackSpeed, run.duration).timeline.forEach((t) => {
      timeline.push({ start: t.start + offset, end: t.end + offset });
    });
  });
  if (covered === visibleWords.length) return timeline;
  return computeWordTimeline(visibleWords, playbackSpeed, end > 0 ? end : null).timeline;
}

function computeWordTimeline(words, speed, totalDuration = null) {
  const effectiveCadenceFactor = learnedCadenceMultiplier * userManualCalibration;
  const timeline = [];
  let totalEst = 0;

  const basePerUnit = (88 * effectiveCadenceFactor) / speed;

  words.forEach((word) => {
    const clean = word.trim().toLowerCase();
    const stripped = clean.replace(/[^a-z0-9]/g, '');
    const vowelClusters = (stripped.match(/[aeiouy]+/g) || []).length;
    const syllables = Math.max(1, vowelClusters);

    const weight = Math.max(1.2, (stripped.length * 0.45) + (syllables * 0.75));
    let duration = Math.max(200 / speed, weight * basePerUnit);

    if (/[,;:\-]/.test(clean)) duration += (320 * effectiveCadenceFactor) / speed;
    else if (/[.!?]/.test(clean)) duration += (480 * effectiveCadenceFactor) / speed;

    timeline.push({ duration });
    totalEst += duration;
  });

  if (totalDuration && totalDuration > 0) {
    const ratio = (totalDuration * 1000) / totalEst;
    timeline.forEach(item => { item.duration *= ratio; });
    totalEst = totalDuration * 1000;
  }

  let accum = 0;
  return {
    timeline: timeline.map(item => {
      const start = accum;
      accum += item.duration;
      return { start: start / 1000, end: accum / 1000 };
    }),
    totalEstMs: totalEst
  };
}

// Native boundary events report a character offset into the sentence. Engines disagree on whether
// that offset is the start of the word being spoken or a position inside it (hyphenated words,
// quotes and numbers vary by platform), so the word index is resolved from the word run that
// contains the offset. Counting the words before the offset instead lands one word ahead whenever
// an engine reports a mid-word position.
function wordIndexAtChar(text, charIndex) {
  if (!text) return 0;
  const limit = Math.max(0, Math.min(charIndex || 0, text.length));
  const wordsBefore = text.slice(0, limit).split(/\s+/).filter(Boolean).length;
  const atWordStart = limit === 0 || /\s/.test(text[limit - 1]);
  return atWordStart ? wordsBefore : Math.max(0, wordsBefore - 1);
}

// Every native boundary is ground truth: the voice really did reach word N after this many seconds.
// Dividing that by the estimate's start for the same word measures how wrong the estimate is for
// this voice. The ratio is smoothed so the karaoke tracks the real pace - including how long the
// engine takes to actually start talking - instead of the generic syllable-weighted guess, and it
// keeps correcting within the sentence rather than only at the end of the next one.
function nextAnchorRatio(prevRatio, actualSec, expectedSec) {
  if (!(expectedSec > 0.05) || !(actualSec > 0)) return prevRatio;
  const sample = actualSec / expectedSec;
  if (sample < 0.4 || sample > 3) return prevRatio; // one bogus sample must not yank the timeline
  return prevRatio * 0.65 + sample * 0.35;
}

// Cadence is a property of the voice, so it is remembered per voice: a slow voice's learned
// multiplier would otherwise be handed to the next voice the reader picks.
const cadenceByVoice = new Map();
function voiceCadenceKey() {
  return `${activeEngine}|${voicePicker.value}`;
}

function cancelWordAnimation() {
  if (wordAnimFrameId) {
    cancelAnimationFrame(wordAnimFrameId);
    wordAnimFrameId = null;
  }
}

// --- DOM BUILDERS ---
function formatBionicWord(word) {
  if (!word) return '';
  const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const match = word.match(/^([^a-zA-Z0-9]*)([a-zA-Z0-9]+)([^a-zA-Z0-9]*)$/);
  if (!match) return esc(word);
  const [, prefix, core, suffix] = match;
  const fixLen = core.length <= 3 ? 1 : Math.ceil(core.length * 0.45);
  const fix = core.slice(0, fixLen);
  const rest = core.slice(fixLen);
  return `${esc(prefix)}<strong class="bionic-fix">${esc(fix)}</strong>${esc(rest)}${esc(suffix)}`;
}

function buildSentenceDOM(sentenceText, sIdx) {
  const span = document.createElement('span');
  span.className = 'sentence';
  span.id = `sent-${sIdx}`;

  // Apply user highlight if present for this sentence on current page
  const noteObj = currentDocAnnotations.find(a => a.page === currentPage && a.sentenceIdx === sIdx);
  if (noteObj) {
    span.classList.add(`highlight-${noteObj.color || 'amber'}`);
  }

  const words = sentenceText.split(/(\s+)/);
  let wordCount = 0;

  words.forEach(chunk => {
    if (chunk.trim().length > 0) {
      const wSpan = document.createElement('span');
      wSpan.className = 'word';
      wSpan.id = `w-${sIdx}-${wordCount}`;
      if (bionicMode === 'on') {
        wSpan.innerHTML = formatBionicWord(chunk);
      } else {
        wSpan.textContent = chunk;
      }
      span.appendChild(wSpan);
      wordCount++;
    } else {
      span.appendChild(document.createTextNode(chunk));
    }
  });

  if (noteObj && noteObj.noteText) {
    const badge = document.createElement('button');
    badge.type = 'button';
    badge.className = 'margin-note-badge';
    badge.title = `Margin Note: ${noteObj.noteText}`;
    badge.innerHTML = `📝 <span style="font-weight:400;">${escapeHtml(noteObj.noteText.slice(0, 14))}${noteObj.noteText.length > 14 ? '…' : ''}</span>`;
    badge.addEventListener('click', (e) => {
      e.stopPropagation();
      openNoteModalForEdit(noteObj);
    });
    span.appendChild(badge);
  }

  span.addEventListener('click', () => {
    currentSentenceIdx = sIdx;
    if (isPlaying) {
      stopAudio();
      isPlaying = true;
      playCurrentSentence();
    } else {
      highlightActiveSentence();
    }
  });

  return span;
}

function buildDiagramDOM(imgObj, sIdx) {
  const fig = document.createElement('figure');
  fig.className = 'reader-diagram';
  fig.id = `sent-${sIdx}`;

  // A diagram's src comes from a document (EPUB/PDF) or a shared Study Pack, both of which are
  // untrusted input. Only embedded image data is rendered: a crafted file must not be able to make
  // the reader's browser tag out to an arbitrary host through an <img> URL.
  const src = typeof imgObj.src === 'string' && /^(data:image\/|blob:)/i.test(imgObj.src)
    ? imgObj.src
    : '';

  const img = document.createElement('img');
  if (src) {
    img.src = src;
    img.alt = imgObj.caption || "Diagram";
    img.loading = "lazy";
  }

  const bar = document.createElement('div');
  bar.className = 'diagram-toolbar';

  const cap = document.createElement('span');
  cap.className = 'diagram-caption';
  cap.textContent = imgObj.caption || "Figure / Diagram";

  const expBtn = document.createElement('button');
  expBtn.className = 'btn-explain-diagram';
  expBtn.textContent = '✨ Explain';
  expBtn.disabled = !src;
  expBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (src) explainDiagram(src, imgObj.caption);
  });

  bar.appendChild(cap);
  bar.appendChild(expBtn);
  if (src) fig.appendChild(img);
  fig.appendChild(bar);

  fig.addEventListener('click', () => {
    currentSentenceIdx = sIdx;
    highlightActiveSentence();
  });

  return fig;
}

function updateReaderChapterIndicator(idx, currentCh) {
  if (readerChapterLabel) {
    readerChapterLabel.textContent = `${currentCh.title} · Pg ${idx + 1}/${bookPages.length}`;
  }
  if (readerChapterBtn) {
    readerChapterBtn.title = `Chapters — Currently: ${currentCh.title} (Page ${idx + 1} of ${bookPages.length})`;
  }
}

function renderPage(idx) {
  contentPane.innerHTML = '';
  document.body.classList.toggle('pacing-ruler-active', pacingRulerMode === 'active');
  const items = bookPages[idx] || [];

  items.forEach((item, sIdx) => {
    if (typeof item === 'object' && item.type === 'image') {
      contentPane.appendChild(buildDiagramDOM(item, sIdx));
    } else {
      contentPane.appendChild(buildSentenceDOM(item, sIdx));
    }
  });

  pageIndicatorText.textContent = `Page ${idx + 1} of ${bookPages.length}`;
  const currentCh = getCurrentChapter();
  chapterIndicatorText.textContent = currentCh.title;
  updateReaderChapterIndicator(idx, currentCh);

  prevPageBtn.disabled = idx === 0;
  nextPageBtn.disabled = idx >= bookPages.length - 1;
  cachedWordSentenceIdx = -1;
  highlightActiveSentence();
  try { recordReadingPage(); updateReadingInsightsUI(); } catch (e) { }
  updateBookProgressInDB(currentDocName, currentPage, currentSentenceIdx);
  updateMediaMetadata();
  updateDockProgress();

  if (pageViewDrawer && pageViewDrawer.style.display !== 'none' && pageViewAutoFollow && pageViewAutoFollow.checked) {
    const targetPdfPage = mapBookPageToPdfPage(idx);
    renderOriginalPdfPage(targetPdfPage);
  }
}

function highlightActiveSentence() {
  lastHighlightedWord = -1; // the sentence DOM is about to be (re)built
  document.querySelectorAll('.sentence').forEach(el => el.classList.remove('active-sentence'));
  document.querySelectorAll('.reader-diagram').forEach(el => el.classList.remove('active-diagram'));
  document.querySelectorAll('.word').forEach(el => el.classList.remove('active-word'));

  const target = document.getElementById(`sent-${currentSentenceIdx}`);
  if (!target) return;

  if (highlightMode !== 'none') {
    if (target.classList.contains('reader-diagram')) {
      target.classList.add('active-diagram');
    } else {
      target.classList.add('active-sentence');
    }
  }

  // Keep the sentence being read in view (even with highlighting off). Scroll only the reading
  // area, and centre within the part that is actually visible: below the header, above the player bar.
  const scroller = document.querySelector('main');
  if (!scroller) return;
  const tr = target.getBoundingClientRect();
  const mr = scroller.getBoundingClientRect();
  const bar = document.querySelector('.mobile-player-bar');
  const visibleTop = mr.top;
  const visibleBottom = bar ? Math.min(mr.bottom, bar.getBoundingClientRect().top) : mr.bottom;
  const visibleCenter = visibleTop + (visibleBottom - visibleTop) / 2;
  const delta = (tr.top + tr.height / 2) - visibleCenter;
  if (Math.abs(delta) > 4) {
    scroller.scrollTo({ top: scroller.scrollTop + delta, behavior: 'smooth' });
  }
}

let cachedWordSentenceIdx = -1;
let cachedSentenceWords = [];
function highlightActiveWord(wIdx) {
  if (cachedWordSentenceIdx !== currentSentenceIdx) {
    // Drop stale highlights from the previous sentence once, not on every frame.
    document.querySelectorAll('.word.active-word').forEach((el) => el.classList.remove('active-word'));
    const sentenceEl = document.getElementById(`sent-${currentSentenceIdx}`);
    cachedSentenceWords = sentenceEl ? Array.from(sentenceEl.querySelectorAll('.word')) : [];
    cachedWordSentenceIdx = currentSentenceIdx;
  }
  if (highlightMode !== 'word') {
    cachedSentenceWords.forEach((el) => el.classList.remove('active-word'));
    lastHighlightedWord = -1;
    return;
  }
  // The frame loop runs ~60x a second; skip work when nothing changed.
  if (wIdx === lastHighlightedWord) return;
  lastHighlightedWord = wIdx;
  cachedSentenceWords.forEach((el, index) => {
    if (index === wIdx) el.classList.add('active-word');
    else el.classList.remove('active-word');
  });
}

// --- STEM-AWARE SPEECH RULES & PRONUNCIATION DICTIONARY ---
function getPronunciationDict() {
  try {
    const raw = localStorage.getItem('marginalia_pronunciation_dict');
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function savePronunciationDict(dict) {
  try {
    localStorage.setItem('marginalia_pronunciation_dict', JSON.stringify(dict));
  } catch (e) {
    console.warn('Could not persist pronunciation dictionary:', e);
  }
}

function isDenseCodeOrTable(str) {
  if (!str || typeof str !== 'string') return false;
  const trimmed = str.trim();
  if (trimmed.startsWith('```') || trimmed.endsWith('```')) return true;
  if (trimmed.length > 40) {
    const symbols = trimmed.match(/[{}[\]()<>;:=+\-*\/\\|_~`^$%#@&]/g);
    const symbolCount = symbols ? symbols.length : 0;
    if (symbolCount / trimmed.length > 0.35) return true;
  }
  return false;
}

function normalizeForSpeech(text) {
  if (!text || typeof text !== 'string') return '';
  let s = text;

  // 1. Skip Code & Raw Tables check (toggleable in Reading Options)
  const skipCode = localStorage.getItem('marginalia_skip_code_tables') === 'on';
  if (skipCode && isDenseCodeOrTable(s)) {
    return 'Code block skipped.';
  }

  // 2. Custom pronunciation dictionary replacements (case-sensitive, word boundaries)
  const dict = getPronunciationDict();
  if (Array.isArray(dict)) {
    for (const item of dict) {
      if (item && item.word && typeof item.word === 'string' && item.spokenAs && typeof item.spokenAs === 'string') {
        const escaped = item.word.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (escaped) {
          s = s.replace(new RegExp(`\\b${escaped}\\b`, 'g'), item.spokenAs.trim());
        }
      }
    }
  }

  // 3. STEM & Academic abbreviation expansions
  // Fig. & Figs.
  s = s.replace(/\bFigs\.\s*(\d+)/gi, 'Figures $1');
  s = s.replace(/\bFig\.\s*(\d+)/gi, 'Figure $1');
  s = s.replace(/\bFigs\./gi, 'Figures');
  s = s.replace(/\bFig\./gi, 'Figure');

  // Eq. & Eqs.
  s = s.replace(/\bEqs\.\s*(\d+)/gi, 'Equations $1');
  s = s.replace(/\bEq\.\s*(\d+)/gi, 'Equation $1');
  s = s.replace(/\bEqs\./gi, 'Equations');
  s = s.replace(/\bEq\./gi, 'Equation');

  // et al.
  s = s.replace(/\bet\s+al\.(?=\s|[.,;!?]|$)/gi, 'et all');

  // e.g. & i.e.
  s = s.replace(/\be\.g\.,?/gi, 'for example');
  s = s.replace(/\bi\.e\.,?/gi, 'that is');

  // STEM units: kWh, MHz, Ω
  s = s.replace(/\b(\d+(?:\.\d+)?)\s*kWh\b/g, '$1 kilowatt hours');
  s = s.replace(/\bkWh\b/g, 'kilowatt hours');
  s = s.replace(/\b(\d+(?:\.\d+)?)\s*MHz\b/g, '$1 megahertz');
  s = s.replace(/\bMHz\b/g, 'megahertz');
  s = s.replace(/\b(\d+(?:\.\d+)?)\s*Ω\b/g, '$1 ohms');
  s = s.replace(/Ω/g, 'ohms');

  return s.replace(/\s+/g, ' ').trim();
}

function renderPronunciationDictUI() {
  if (typeof dictList === 'undefined' || !dictList) return;
  const dict = getPronunciationDict();
  dictList.innerHTML = '';
  if (!dict || dict.length === 0) {
    dictList.innerHTML = '<span style="font-size:0.75rem; color:var(--text-muted); font-style:italic;">No custom pronunciations added yet.</span>';
    return;
  }
  dict.forEach((entry, idx) => {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex; justify-content:space-between; align-items:center; background:var(--bg-main); padding:0.3rem 0.5rem; border-radius:4px; font-size:0.8rem; border:1px solid var(--border);';
    row.innerHTML = `<span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:80%;"><strong style="color:var(--text-main);">${escapeHtml(entry.word)}</strong> &rarr; <span style="color:var(--accent);">${escapeHtml(entry.spokenAs)}</span></span><button type="button" data-idx="${idx}" style="background:transparent; border:none; color:var(--danger, #e53e3e); cursor:pointer; font-size:0.9rem; padding:0 0.2rem;" title="Delete">&times;</button>`;
    const delBtn = row.querySelector('button');
    if (delBtn) {
      delBtn.addEventListener('click', () => {
        const current = getPronunciationDict();
        current.splice(idx, 1);
        savePronunciationDict(current);
        renderPronunciationDictUI();
      });
    }
    dictList.appendChild(row);
  });
}

if (typeof dictAddBtn !== 'undefined' && dictAddBtn) {
  dictAddBtn.addEventListener('click', () => {
    const word = (typeof dictWordInput !== 'undefined' && dictWordInput) ? dictWordInput.value.trim() : '';
    const spokenAs = (typeof dictSpokenInput !== 'undefined' && dictSpokenInput) ? dictSpokenInput.value.trim() : '';
    if (!word || !spokenAs) return;
    const current = getPronunciationDict();
    const existingIndex = current.findIndex(e => e.word.toLowerCase() === word.toLowerCase());
    if (existingIndex >= 0) {
      current[existingIndex] = { word, spokenAs };
    } else {
      current.push({ word, spokenAs });
    }
    savePronunciationDict(current);
    if (typeof dictWordInput !== 'undefined' && dictWordInput) dictWordInput.value = '';
    if (typeof dictSpokenInput !== 'undefined' && dictSpokenInput) dictSpokenInput.value = '';
    renderPronunciationDictUI();
  });
}

// --- PLAYBACK ENGINE ---
async function playCurrentSentence() {
  // Sleep timer: stop exactly at a sentence boundary (stays accurate even when a
  // background tab throttles the countdown interval)
  if (sleepTimerMode !== 'off' &&
    (sleepTimerExpired() || (sleepTimerMode === 'chapter' && currentPage >= sleepTimerChapterEnd))) {
    fireSleepTimerEnd();
    return;
  }

  const pageItems = bookPages[currentPage];
  if (!pageItems || pageItems.length === 0) return;

  if (currentSentenceIdx >= pageItems.length) {
    // Sleep timer (chapter mode): stop at the chapter boundary instead of flipping pages.
    if (sleepTimerMode === 'chapter' && currentPage + 1 >= sleepTimerChapterEnd) {
      fireSleepTimerEnd();
      return;
    }
    if (sleepTimerMode !== 'off' && sleepTimerExpired()) {
      fireSleepTimerEnd();
      return;
    }
    if (autoFlipCheck.checked && currentPage < bookPages.length - 1) {
      currentPage++;
      currentSentenceIdx = 0;
      renderPage(currentPage);
      playCurrentSentence();
    } else {
      stopAudio();
    }
    return;
  }

  highlightActiveSentence();
  setUiIcon(mainPlayToggle, 'pause');
  updateMediaMetadata();
  syncMediaSessionState(true);

  const currentItem = pageItems[currentSentenceIdx];

  if (typeof currentItem === 'object' && currentItem.type === 'image') {
    if (currentItem.caption && currentItem.caption.trim().length > 3) {
      const captionText = `Figure: ${currentItem.caption}`;
      if (activeEngine === 'browser') speakBrowser(captionText);
      else await speakServerless(captionText);
    } else {
      currentSentenceIdx++;
      playCurrentSentence();
    }
    return;
  }

  if (activeEngine === 'browser') {
    speakBrowser(currentItem);
  } else {
    await speakServerless(currentItem);
  }
}

// --- BROWSER VOICE: VOICE READINESS, CHUNKING, WATCHDOG ---
// A monotonic session token: every new browser utterance and every cancel bumps it, so an onend or
// onerror delivered late (Safari and Android both do this) cannot advance currentSentenceIdx or
// overwrite the state of a newer read.
let browserSpeechToken = 0;

// getVoices() is empty until the engine has loaded its list, which on Android Chrome and iOS Safari
// can happen after the first speak(). Reading it too early silently falls back to the platform
// default voice, so the first sentence waits for the list (or 1500ms, whichever comes first).
let voicesReadyPromise = null;

function voicesReady(timeoutMs = 1500) {
  if (browserSpeech.getVoices().length > 0) return Promise.resolve(true);
  if (voicesReadyPromise) return voicesReadyPromise;

  voicesReadyPromise = new Promise((resolve) => {
    let settled = false;
    const settle = (ready) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (typeof browserSpeech.removeEventListener === 'function') {
        browserSpeech.removeEventListener('voiceschanged', onVoicesChanged);
      }
      voicesReadyPromise = null; // a later call may find voices that arrived after the timeout
      resolve(ready);
    };
    const onVoicesChanged = () => { if (browserSpeech.getVoices().length > 0) settle(true); };
    const timer = setTimeout(() => settle(browserSpeech.getVoices().length > 0), timeoutMs);
    if (typeof browserSpeech.addEventListener === 'function') {
      browserSpeech.addEventListener('voiceschanged', onVoicesChanged);
    }
  });
  return voicesReadyPromise;
}

// Engines silently cut a long utterance (Android Chrome after roughly 15-30 seconds, iOS Safari on
// a long paragraph), so a page-length sentence is spoken as short chunks split at the best boundary
// available. The chunks belong to one sentence: the karaoke word index continues across them.
const SPEECH_CHUNK_MAX_CHARS = 150;
const SPEECH_CHUNK_MIN_CHARS = 30;

function splitSpeechChunks(text, maxChars = SPEECH_CHUNK_MAX_CHARS) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];

  const lastMatch = (re, haystack) => {
    let last = -1;
    let m;
    re.lastIndex = 0;
    while ((m = re.exec(haystack)) !== null) {
      last = m.index;
      if (m.index === re.lastIndex) re.lastIndex += 1;
    }
    return last;
  };

  const chunks = [];
  let rest = clean;
  while (rest.length > maxChars) {
    const window = rest.slice(0, maxChars);
    // A chunk that ends where a speaker would pause sounds natural; one that ends mid-word does not.
    // Clause punctuation first, then a sentence end, then the last space, and a hard cut only when
    // the window has no boundary at all (one unbroken token).
    let cut = -1;
    const clauseAt = lastMatch(/[,;:]|\s[—–]\s/g, window);
    const sentenceAt = lastMatch(/[.!?]["')\]]*\s/g, window);
    const spaceAt = lastMatch(/\s/g, window);
    for (const at of [clauseAt, sentenceAt, spaceAt]) {
      if (at >= SPEECH_CHUNK_MIN_CHARS) { cut = at + 1; break; }
    }
    if (cut < 0) cut = maxChars;

    const chunk = rest.slice(0, cut).trim();
    if (chunk) chunks.push(chunk);
    rest = rest.slice(cut).trim();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

// An engine that goes quiet without firing onend leaves the reader stuck on a sentence that never
// advances — the "onend wedges" failure on mobile. After two quiet polls with nothing speaking and
// nothing pending, the current chunk is abandoned and the next one starts.
let browserSpeechWatchdogTimer = null;

function stopBrowserSpeechWatchdog() {
  if (browserSpeechWatchdogTimer) {
    clearInterval(browserSpeechWatchdogTimer);
    browserSpeechWatchdogTimer = null;
  }
}

function armBrowserSpeechWatchdog(isLive, onStalled) {
  stopBrowserSpeechWatchdog();
  let quietPolls = 0;
  browserSpeechWatchdogTimer = setInterval(() => {
    if (!isLive()) { stopBrowserSpeechWatchdog(); return; }
    if (browserSpeech.speaking || browserSpeech.pending) { quietPolls = 0; return; }
    quietPolls += 1;
    if (quietPolls < 2) return;
    stopBrowserSpeechWatchdog();
    onStalled();
  }, 2000);
}

async function speakBrowser(text) {
  // Everything below belongs to this one request. Cancelling, skipping or starting a new sentence
  // bumps the token, so a late callback from the old chunk is ignored instead of advancing the read.
  const token = ++browserSpeechToken;
  const wasBusy = browserSpeech.speaking || browserSpeech.pending;
  stopBrowserSpeechWatchdog();
  // Detach first: cancel() can deliver the old utterance's onend synchronously on some engines.
  currentUtterance = null;
  browserSpeech.cancel();
  cancelWordAnimation();

  const isLive = () => token === browserSpeechToken && isPlaying;

  function finishSentence() {
    if (!isLive()) return;
    currentSentenceIdx++;
    playCurrentSentence();
  }

  const spokenText = normalizeForSpeech(text);
  const chunks = splitSpeechChunks(spokenText);
  if (chunks.length === 0) { finishSentence(); return; }

  // The cadence belongs to the voice: restore what this voice has already taught us about its pace
  learnedCadenceMultiplier = cadenceByVoice.get(voiceCadenceKey()) || learnedCadenceMultiplier;

  let wordCursor = 0;
  const planned = chunks.map((chunk) => {
    const words = chunk.split(/\s+/).filter((w) => w.length > 0);
    const plan = { text: chunk, words, wordStart: wordCursor };
    wordCursor += words.length;
    return plan;
  });

  await voicesReady();
  if (!isLive()) return;

  let chunkStartedAt = 0;
  let chunkEstimateMs = 0;

  function learnCadence() {
    if (!chunkStartedAt || !(chunkEstimateMs > 400)) return;
    const observedRatio = (performance.now() - chunkStartedAt) / chunkEstimateMs;
    if (observedRatio >= 0.65 && observedRatio <= 1.6) {
      learnedCadenceMultiplier = (learnedCadenceMultiplier * 0.6) + (observedRatio * 0.4);
      cadenceByVoice.set(voiceCadenceKey(), learnedCadenceMultiplier);
    }
  }

  function speakChunk(index) {
    if (!isLive()) return;
    const plan = planned[index];
    if (!plan) { finishSentence(); return; }

    const computed = computeWordTimeline(plan.words, playbackSpeed);
    const timeline = computed.timeline;
    chunkEstimateMs = estimatedSentenceDurationMs = computed.totalEstMs;
    chunkStartedAt = 0;

    // Divisor for elapsed time: 1 until native boundaries prove the estimate is off, then the
    // smoothed actual/estimated ratio for this voice (see nextAnchorRatio)
    let anchorRatio = 1;

    const utter = new SpeechSynthesisUtterance(plan.text);
    // A live reference: Chrome has been known to collect an utterance only its own callbacks point
    // at, which drops the rest of a long read.
    currentUtterance = utter;
    utter.rate = playbackSpeed;
    utter.volume = playbackVolume;
    applyChosenVoice(utter);

    // The chunk is abandoned without its onend: move on rather than hang on a silent sentence.
    const abandonChunk = () => {
      if (currentUtterance !== utter) return;
      currentUtterance = null;
      stopBrowserSpeechWatchdog();
      cancelWordAnimation();
      learnCadence();
      speakChunk(index + 1);
    };

    utter.onboundary = (e) => {
      if (!isLive() || currentUtterance !== utter || !e || e.name !== 'word' || !chunkStartedAt) return;
      const idx = wordIndexAtChar(plan.text, e.charIndex);
      if (timeline[idx]) {
        anchorRatio = nextAnchorRatio(anchorRatio,
          (performance.now() - chunkStartedAt) / 1000,
          timeline[idx].start);
      }
      if (highlightMode === 'word') highlightActiveWord(plan.wordStart + idx);
    };

    utter.onstart = () => {
      if (!isLive() || currentUtterance !== utter) return;
      chunkStartedAt = sentenceSpeechStartTime = performance.now();
      anchorRatio = 1;
      armBrowserSpeechWatchdog(isLive, abandonChunk);

      if (highlightMode !== 'word') return;
      highlightActiveWord(plan.wordStart);

      // The loop is never handed over to the boundary events: platforms that stop emitting them
      // mid-sentence (Android does, on several voices) would freeze the highlight where they stopped.
      // When boundaries do arrive they steer it instead, via anchorRatio.
      function renderFrame() {
        if (!isLive() || highlightMode !== 'word' || currentUtterance !== utter) return;
        const wallMs = performance.now() - chunkStartedAt;
        const elapsedSec = wallMs / 1000 / anchorRatio;

        let activeIdx = 0;
        for (let i = 0; i < timeline.length; i++) {
          if (elapsedSec >= timeline[i].start) {
            activeIdx = i;
          } else {
            break;
          }
        }
        highlightActiveWord(plan.wordStart + activeIdx);

        // Keep animating for as long as this (possibly slower) voice is still expected to be speaking
        if (wallMs < chunkEstimateMs * Math.max(1, anchorRatio) + 1500) {
          wordAnimFrameId = requestAnimationFrame(renderFrame);
        }
      }

      wordAnimFrameId = requestAnimationFrame(renderFrame);
    };

    utter.onend = () => {
      // Ignore callbacks from an utterance that was cancelled/replaced (Safari fires these late)
      if (currentUtterance !== utter) return;
      currentUtterance = null;
      stopBrowserSpeechWatchdog();
      cancelWordAnimation();
      learnCadence();
      speakChunk(index + 1); // the sentence only advances after its last chunk
    };

    utter.onerror = (e) => {
      if (currentUtterance !== utter) return;
      // cancel() reports 'interrupted'/'canceled' on iOS; that is not a real failure
      if (e && (e.error === 'interrupted' || e.error === 'canceled')) return;
      stopAudio();
    };

    // iOS drops a speak() issued immediately after cancel(); wait a beat only when we interrupted
    // something, and only for the first chunk (later chunks follow their own onend).
    const go = () => { if (isLive() && currentUtterance === utter) browserSpeech.speak(utter); };
    if (wasBusy && index === 0) setTimeout(go, 80);
    else go();
  }

  speakChunk(0);
}

// --- NEURAL AUDIO FETCH + PRELOAD ---
// The next sentences are fetched while the current one plays, so playback is gapless and the
// chain keeps running on the lock screen without waiting on the network between sentences.
const audioInflight = new Map();
const PRELOAD_AHEAD = 3;
const AUDIO_CACHE_MAX = 12;

function neuralCacheKey(text, speedOverride = null) {
  // Studio bakes the reading speed into the clip, so 1x and 2x are different recordings and need
  // different keys. The cloud voice is retimed by the media element (pitch preserved), so it is
  // always cached at 1x.
  const normalized = typeof normalizeForSpeech === 'function' ? normalizeForSpeech(text) : text;
  const speed = speedOverride != null ? speedOverride : (activeEngine === 'wasm' ? playbackSpeed : 1);
  // Studio names its clips with the voice it actually synthesized, so a leftover cloud voice id in
  // the picker maps to heart here too; otherwise the same clip would split across two keys.
  const voice = activeEngine === 'wasm' ? wasmCacheVoiceId() : voicePicker.value;
  return `${activeEngine}_${voice}_${speed}_${normalized}`;
}

// The Studio voice a clip was synthesized with: a leftover cloud voice id in the picker falls back
// to heart, exactly as getNeuralAudioSrc decides which cache entry it is looking for.
function wasmCacheVoiceId() {
  return (!voicePicker.value || !['heart', 'michael', 'emma'].includes(voicePicker.value))
    ? 'heart'
    : voicePicker.value;
}

function releaseAudioSrc(src) {
  if (src && src.startsWith('blob:')) { try { URL.revokeObjectURL(src); } catch (e) { } }
  if (src && typeof synthPcmCache !== 'undefined') { try { synthPcmCache.delete(src); } catch (e) { } }
}

function cacheAudio(key, src) {
  audioPreloadCache.set(key, { src });
  while (audioPreloadCache.size > AUDIO_CACHE_MAX) {
    const oldestKey = audioPreloadCache.keys().next().value;
    releaseAudioSrc(audioPreloadCache.get(oldestKey)?.src);
    audioPreloadCache.delete(oldestKey);
  }
}

function clearAudioCache() {
  audioPreloadCache.forEach(v => releaseAudioSrc(v.src));
  audioPreloadCache.clear();
  abortCloudPrefetch();
}

// Fallback for a server that still answers with base64 JSON
function base64ToBlobUrl(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type: 'audio/mpeg' }));
}

// --- STUDIO (ON-DEVICE) WEBASSEMBLY TTS PIPELINE ----------------------------
const modelSampleRate = 22050;
const KOKORO_CDN_URL = 'https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/+esm';
const KOKORO_MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';
// Cached clips are keyed by the model that produced them. Bumping this (with KOKORO_MODEL_ID) makes
// every older clip unreachable, and startup drops those rows instead of waiting for the LRU cap.
const STUDIO_MODEL_VERSION = 'kokoro_v1';
function wasmCacheEngine() {
  return 'wasm_' + STUDIO_MODEL_VERSION;
}
const KOKORO_VOICE_MAP = {
  heart: 'af_heart',
  michael: 'am_michael',
  emma: 'bf_emma'
};
// --- One-time model download consent ---------------------------------------
// Studio is the only engine that must download a model (~85 MB) before it can speak, so it asks
// once before spending the reader's data. The answer and the readiness of the model survive
// reloads: "ready" means the model is on the device, so the next read works offline.
const STUDIO_MODEL_READY_KEY = 'marginalia_studio_model_ready_' + STUDIO_MODEL_VERSION;
const STUDIO_MODEL_CONSENT_KEY = 'marginalia_studio_model_consent_v1';

function studioModelReady() {
  try { return localStorage.getItem(STUDIO_MODEL_READY_KEY) === '1'; } catch { return false; }
}

function setStudioModelReady(ready) {
  try {
    if (ready) localStorage.setItem(STUDIO_MODEL_READY_KEY, '1');
    else localStorage.removeItem(STUDIO_MODEL_READY_KEY);
  } catch { }
  if (typeof renderStudioStats === 'function') renderStudioStats();
}

function studioModelConsent() {
  try { return localStorage.getItem(STUDIO_MODEL_CONSENT_KEY) || ''; } catch { return ''; }
}

function setStudioModelConsent(answer) {
  try {
    if (answer) localStorage.setItem(STUDIO_MODEL_CONSENT_KEY, answer);
    else localStorage.removeItem(STUDIO_MODEL_CONSENT_KEY);
  } catch { }
}

function studioModelConsentNeeded() {
  return !studioModelReady() && studioModelConsent() !== 'granted';
}

function askStudioModelDownload() {
  // A webview or test harness may have no dialog at all: never trap the reader behind a missing
  // confirm() - treat it as consent so playback keeps working.
  if (typeof confirm !== 'function') {
    setStudioModelConsent('granted');
    return true;
  }
  const agreed = confirm(
    'Studio reads with a neural voice that runs on this device.\n\n' +
    'The first use downloads the Kokoro voice model (~85 MB) once; after that Studio reads offline. ' +
    'Download it now?'
  );
  setStudioModelConsent(agreed ? 'granted' : 'declined');
  return agreed;
}

// A declined download must not leave the reader parked on a voice that cannot speak: the browser's
// own voices are already on the device, so fall back to them and say why.
function declineStudioModelDownload() {
  activeEngine = 'browser';
  try { localStorage.setItem('marginalia_active_engine', 'browser'); } catch { }
  document.querySelectorAll('.engine-tab').forEach((t) => {
    t.classList.toggle('active', t.dataset.engine === 'browser');
  });
  populateVoices();
  renderStudioStats();
  showToast('Studio needs a one-time model download. Switched to Basic Offline voice — choose Studio in Options when you have data.');
}

// A device that cannot start the WASM model still needs to read aloud. Switch to the browser's
// built-in voice once and keep going instead of leaving playback stuck on an error.
function fallbackStudioToBrowser() {
  activeEngine = 'browser';
  try { localStorage.setItem('marginalia_active_engine', 'browser'); } catch { }
  document.querySelectorAll('.engine-tab').forEach((t) => {
    t.classList.toggle('active', t.dataset.engine === 'browser');
  });
  populateVoices();
  renderStudioStats();
  showToast('Studio neural voice could not start on this device. Switched to Basic Offline voice.');
}

// What to tell the reader when the on-device engine cannot start, which depends on whether the model
// is already on the device and whether there is a connection to fetch it.
function studioVoiceErrorMessage() {
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  if (studioModelReady()) {
    return offline
                ? 'Studio could not start its voice while offline. Switch to Basic Offline voice to keep reading.'
          : 'Studio could not start its on-device voice. Try again, or switch to Basic Offline voice.';
  }
  return 'Studio (On-Device) voice needs an internet connection once to download the model (~85 MB). Switch to Basic Offline voice for offline reading right now.';
}

function studioModelStatusText() {
  if (studioModelReady()) return 'Voice model: ready on this device — Studio reads offline.';
  if (studioModelConsent() === 'declined') return 'Voice model: not downloaded (download declined). Choose Studio again to enable it.';
  return 'Voice model: not downloaded yet — the first Studio read downloads it once (~85 MB).';
}

function renderStudioModelStatus() {
  const el = document.getElementById('studioModelStatus');
  if (el) el.textContent = studioModelStatusText();
}

let kokoroTtsPromise = null;
let wasmTtsWorker = null;
let wasmWorkerJobId = 0;
const wasmWorkerPending = new Map();
let wasmMainThreadQueue = Promise.resolve();

function getWasmTtsWorker() {
  if (typeof Worker === 'undefined' || typeof window === 'undefined') return null;
  if (!wasmTtsWorker) {
    try {
      wasmTtsWorker = new Worker('tts-worker.js', { type: 'module' });
      wasmTtsWorker.onmessage = (e) => {
        const msg = e.data || {};
        if (msg.type === 'progress') {
          if (activeEngine === 'wasm' && preloadStatus) {
            if (msg.stage === 'downloading') {
              preloadStatus.textContent = typeof msg.pct === 'number'
                ? `Downloading voice… ${msg.pct}%`
                : 'Downloading voice...';
            } else if (msg.stage === 'preparing') {
              preloadStatus.textContent = 'Preparing voice...';
            } else if (msg.stage === 'synthesizing') {
              preloadStatus.textContent = 'Synthesizing...';
            }
          }
          return;
        }

        // Which backend the worker actually settled on (WebGPU, or WASM when the GPU is unusable),
        // and why it did not take the GPU path when that was on the table.
        if (msg.type === 'backend') {
          const why = msg.reason && msg.reason !== 'webgpu-ready' ? ` — ${msg.reason}` : '';
          studioPerf.backend = 'kokoro-worker';
          studioPerf.device = `${msg.device}/${msg.dtype}`;
          studioPerf.threads = Number(msg.threads) || 1;
          const threads = studioPerf.threads > 1 ? `, ${studioPerf.threads} threads` : ', single-threaded';
          console.info(`[Studio voice] ${msg.device} backend (${msg.dtype})${threads}${why}`);
          return;
        }
        // Warm-up finished: the model is in memory, so the next Play only has to synthesize - and
        // because the browser has stored it, the next launch reads offline.
        if (msg.type === 'warmed') {
          setStudioModelReady(true);
          if (activeEngine === 'wasm' && preloadStatus && !isPlaying) preloadStatus.textContent = 'Ready';
          return;
        }
        // A warm-up failed before it ever became a job, so nothing is waiting to report it.
        if (msg.type === 'error' && (msg.id == null)) {
          if (preloadStatus) preloadStatus.textContent = 'Ready';
          return;
        }

        // A clause of a long sentence: the first one unblocks playback, the rest are scheduled
        // behind it while the sentence is still being synthesized.
        if (msg.type === 'chunk') {
          const entry = wasmWorkerPending.get(msg.id);
          if (!entry) return;
          // The worker times the inference it just ran; an arrival delta would also include any time
          // the job spent queued, which is latency rather than throughput. `firstAudioMs` stays the
          // reader's wait, measured here because only the page sees the arrival.
          const arrivedAt = studioNow();
          if (entry.firstAudioMs == null) entry.firstAudioMs = arrivedAt - (entry.queuedAt || arrivedAt);
          const chunk = {
            index: msg.index,
            count: msg.count,
            text: msg.text || '',
            pcm: new Float32Array(msg.pcmBuffer),
            sampleRate: msg.sampleRate || 24000,
            final: Boolean(msg.final),
            synthMs: msg.synthMs
          };
          if (!entry.stream) entry.stream = { chunks: [], done: false, onChunk: null, nextIndex: 1, speed: entry.speed || 1 };
          entry.stream.chunks.push(chunk);
          if (!entry.settled) {
            entry.settled = true;
            entry.resolve({ pcmData: chunk.pcm, sampleRate: chunk.sampleRate, stream: entry.stream });
          } else if (entry.stream.onChunk) {
            entry.stream.onChunk();
          }
          return;
        }

        const pending = wasmWorkerPending.get(msg.id);
        if (!pending) return;

        // A streamed job's final result carries no audio: the clauses already played or are queued.
        if (msg.type === 'result' && pending.stream) {
          pending.stream.done = true;
          wasmWorkerPending.delete(msg.id);
          // Record the whole sentence before the stitch work, which is off the playback path but
          // not free: a statement that hides a 200 ms join overstates how unnoticed synthesis is.
          let streamAudioMs = 0;
          pending.stream.chunks.forEach((c) => {
            if (c && c.pcm) streamAudioMs += (c.pcm.length / (c.sampleRate || 24000)) * 1000;
          });
          noteStudioSynth({
            backend: 'kokoro-worker',
            chars: (pending.text || '').length,
            clauses: pending.stream.chunks.length,
            clauseMs: pending.stream.chunks.map((c) => (c ? c.synthMs : 0)),
            // The worker totals its own clauses; queuedMs is the wait before the first of them ran.
            synthMs: msg.synthMs,
            waitMs: msg.queuedMs,
            audioMs: streamAudioMs,
            firstAudioMs: pending.firstAudioMs,
            speed: pending.speed || 1
          });
          // The whole sentence has arrived: join the clauses and cache the full clip for replay.
          // This runs off the message handler, so a failure must not surface as an unhandled rejection.
          stitchWasmClauseStream(pending.stream, pending.text)
            .catch((err) => console.warn('[Studio voice] could not stitch the sentence for replay:', err));
          if (pending.stream.onChunk) pending.stream.onChunk();
          return;
        }

        wasmWorkerPending.delete(msg.id);

        if (pending.settled) {
          if (pending.stream) {
            pending.stream.done = true;
            if (pending.stream.onChunk) pending.stream.onChunk();
          }
          return;
        }

        if (msg.type === 'result') {
          const pcm = new Float32Array(msg.pcmBuffer);
          const rate = msg.sampleRate || 24000;
          noteStudioSynth({
            backend: 'kokoro-worker',
            chars: (pending.text || '').length,
            clauseMs: [msg.synthMs],
            synthMs: msg.synthMs,
            waitMs: msg.queuedMs,
            audioMs: (pcm.length / rate) * 1000,
            speed: pending.speed || 1
          });
          pending.resolve({
            pcmData: pcm,
            sampleRate: rate
          });
        } else if (msg.type === 'cancelled') {
          const err = new Error('Synthesis cancelled.');
          err.name = 'AbortError';
          pending.reject(err);
        } else {
          pending.reject(new Error(msg.message || 'On-device synthesis failed.'));
        }
      };
      wasmTtsWorker.onerror = () => {
        // Fallback to main thread if module Worker fails to start (e.g. restricted origin/CSP)
        wasmWorkerPending.forEach((p) => p.reject(new Error('WASM worker failed')));
        wasmWorkerPending.clear();
        try { wasmTtsWorker.terminate(); } catch {}
        wasmTtsWorker = null;
      };
    } catch {
      wasmTtsWorker = null;
    }
  }
  return wasmTtsWorker;
}

function synthInWasmWorker(text, voice, priority = 'high', speed = 1) {
  const worker = getWasmTtsWorker();
  if (!worker) return null;
  const id = ++wasmWorkerJobId;
  return new Promise((resolve, reject) => {
    // The speed travels with the job: a streamed sentence is stitched from its clauses before the
    // awaiting caller has had a chance to record it, and that clip must be filed under the tempo it
    // was actually synthesized at.
    wasmWorkerPending.set(id, { resolve, reject, text, speed, queuedAt: studioNow() });
    worker.postMessage({
      type: 'synthesize',
      id,
      text,
      voice,
      speed,
      maxChars: studioChunkPlan().maxChars,
      sessionId: wasmSessionId,
      priority
    });
  });
}

// The last clause finishes the sentence, which until then only exists as separate clause buffers.
// Join them into the clip the un-split path would have produced (one normalization pass, 50 ms of
// silence at each end) and store it under the sentence's cache key, so a replay plays the sentence
// from memory instead of synthesizing it clause by clause again.
async function stitchWasmClauseStream(stream, text) {
  if (!stream || !stream.done) return null;
  if (stream.mergedSrc) return stream.mergedSrc;
  const chunks = stream.chunks || [];
  if (chunks.length < 2) return null;
  const last = chunks[chunks.length - 1];
  if (!last || !last.final) return null;

  const sampleRate = chunks[0].sampleRate || modelSampleRate;
  let total = 0;
  chunks.forEach((c) => { total += (c && c.pcm) ? c.pcm.length : 0; });
  if (!total) return null;

  const joined = new Float32Array(total);
  let at = 0;
  chunks.forEach((c) => {
    if (!c || !c.pcm || !c.pcm.length) return;
    joined.set(c.pcm, at);
    at += c.pcm.length;
  });

  const src = encodeWasmPcmToBlobUrl(joined, sampleRate);
  if (!src) return null;
  const speed = stream.speed || 1;
  stream.mergedSrc = src;
  cacheAudio(neuralCacheKey(text, speed), src);
  // The stitched clip is the sentence's only copy from here: with mergedSrc set nothing schedules
  // or replays the clauses, so their PCM and chunk 0's own clip are just a second copy.
  chunks.forEach((c) => { if (c) c.pcm = null; });
  if (stream.src) releaseAudioSrc(stream.src);

  try {
    const cacheKey = await computeAudioCacheKey(wasmCacheEngine(), wasmCacheVoiceId(), speed, text);
    if (src.startsWith('blob:')) {
      const blob = await (await fetch(src)).blob();
      if (blob && blob.size) saveAudioToIdbCache(cacheKey, blob, wasmCacheEngine()).catch(() => { });
    }
  } catch (e) { }

  return src;
}

// Load the model when Studio is chosen rather than on first Play: the download, session creation
// and first-inference cost all happen while the reader is still picking a voice.
const wasmWarmedVoices = new Set();
function warmWasmTtsWorker(options = {}) {
  if (activeEngine !== 'wasm') return;
  const worker = getWasmTtsWorker();
  if (!worker) return;
  // Ask before the first download, and respect an earlier no until the reader picks Studio again
  // from Options (that click is the fresh intent, so it may ask once more).
  if (studioModelConsentNeeded()) {
    const mayAsk = studioModelConsent() !== 'declined' || Boolean(options.ask);
    if (!mayAsk) return;
    if (!askStudioModelDownload()) {
      declineStudioModelDownload();
      return;
    }
  }
  const picked = (typeof voicePicker !== 'undefined' && voicePicker) ? voicePicker.value : '';
  const kokoroVoice = KOKORO_VOICE_MAP[picked] || KOKORO_VOICE_MAP.heart;
  if (wasmWarmedVoices.has(kokoroVoice)) return;
  wasmWarmedVoices.add(kokoroVoice);
  if (preloadStatus) preloadStatus.textContent = 'Preparing voice...';
  worker.postMessage({ type: 'warmup', voice: kokoroVoice });
}

async function loadKokoroOnDeviceTts() {
  if (!kokoroTtsPromise) {
    kokoroTtsPromise = (async () => {
      if (activeEngine === 'wasm' && preloadStatus) {
        preloadStatus.textContent = 'Downloading voice… 0%';
      }
      const { KokoroTTS } = await import(KOKORO_CDN_URL);
      const fileProgress = new Map();
      const tts = await KokoroTTS.from_pretrained(KOKORO_MODEL_ID, {
        dtype: 'q8',
        device: 'wasm',
        progress_callback: (info) => {
          if (activeEngine !== 'wasm' || !preloadStatus || !info) return;
          if (info.status === 'progress' && info.file) {
            fileProgress.set(info.file, { loaded: info.loaded || 0, total: info.total || 0 });
            let loadedSum = 0;
            let totalSum = 0;
            fileProgress.forEach((v) => { loadedSum += v.loaded; totalSum += v.total; });
            if (totalSum > 0) {
              const pct = Math.min(99, Math.floor((loadedSum / totalSum) * 100));
              preloadStatus.textContent = `Downloading voice… ${pct}%`;
            }
          } else if (info.status === 'ready' || info.status === 'done') {
            preloadStatus.textContent = 'Preparing voice...';
          }
        }
      });
      setStudioModelReady(true);
      return tts;
    })().catch((err) => {
      kokoroTtsPromise = null;
      throw err;
    });
  }
  return kokoroTtsPromise;
}

const synthPcmCache = new Map();
// Sentences long enough for the worker to split are delivered clause by clause, keyed by cache key.
const wasmClauseStreams = new Map();
let wasmAudioCtx = null;
let wasmGainNode = null;
let wasmMediaStream = null;
let wasmScheduledEndTime = 0;
let wasmSessionId = 0;
const wasmActiveSourceNodes = new Set();
const wasmScheduledChunks = new Map();
// Studio keeps a fixed *wall-clock* lead of audio scheduled ahead of the playhead. One sentence is
// not a fixed lead: clips are synthesized at the reading speed, so at 2x the same sentence is half
// as many seconds and the queue drains twice as fast. Measure the lead in seconds instead.
const WASM_AHEAD_SECONDS = 6;
function wasmQueuedSeconds(currentTime, scheduledEndTime) {
  return Math.max(0, scheduledEndTime - currentTime);
}

// --- Adaptive lead and clause size ------------------------------------------
// A fixed 6 s lead assumes synthesis outruns playback. On a slow device the same sentence takes
// longer to make than to hear, so the queue drains at every seam; smaller clauses start sooner. On
// a fast device bigger clauses mean fewer joins and no audible difference. Both follow the measured
// real-time factor, not the device name.
const WASM_CHUNK_CHARS = { fast: 80, steady: 60, slow: 40 };
// How many sentences may be synthesized further ahead than the one playing. On a device that is
// slower than real time every speculative sentence is work the reader will sit behind after a skip,
// so it gets none; only spare synthesis time buys a lookahead.
const WASM_LEAD_LOOKAHEAD = { fast: 2, steady: 1, slow: 0 };
const WASM_MAX_LEAD_SECONDS = 14;

// Synthesis produces 1/rtf seconds of audio per wall second while playback consumes one, so the
// spare rate is 1/rtf - 1. Spending a fixed 6 s of that on a lead would queue more audio than a slow
// device can ever fill; scaling it by the spare rate means the queue only grows when it can.
function studioLeadSeconds(rtf) {
  const spare = (1 / rtf) - 1;
  return Math.max(0, Math.min(WASM_MAX_LEAD_SECONDS, Math.round(spare * WASM_AHEAD_SECONDS)));
}

function studioChunkPlan(summary) {
  const measured = summary || (typeof studioPerfSummary === 'function' ? studioPerfSummary() : null);
  const samples = (measured && measured.samples) || 0;
  const rtf = measured && measured.rtf ? measured.rtf.median : null;
  // No measurements yet: the original fixed plan, so the opening sentences are unaffected.
  if (!samples || rtf == null || !Number.isFinite(rtf) || rtf <= 0) {
    return { maxChars: WASM_CHUNK_CHARS.fast, leadSeconds: WASM_AHEAD_SECONDS, lookahead: 1, tier: 'fast' };
  }
  if (rtf >= 1) {
    return { maxChars: WASM_CHUNK_CHARS.slow, leadSeconds: 0, lookahead: WASM_LEAD_LOOKAHEAD.slow, tier: 'slow' };
  }
  if (rtf >= 0.6) {
    return {
      maxChars: WASM_CHUNK_CHARS.steady,
      leadSeconds: studioLeadSeconds(rtf),
      lookahead: WASM_LEAD_LOOKAHEAD.steady,
      tier: 'steady'
    };
  }
  return {
    maxChars: WASM_CHUNK_CHARS.fast,
    leadSeconds: studioLeadSeconds(rtf),
    lookahead: WASM_LEAD_LOOKAHEAD.fast,
    tier: 'fast'
  };
}

// --- Studio synthesis instrumentation --------------------------------------
// Per-clause synth time, real-time factor and backend, kept small enough to leave switched on: these
// numbers answer the question a profiler cannot answer on a phone — does synthesis keep up with the
// reader, or does the queue drain and leave a gap? A real-time factor (synth seconds per second of
// audio) at or above 1 means the sentence took longer to make than it takes to hear.
// Read them with window.marginaliaStudioStats(); log one line per sentence with
// window.marginaliaStudioStats.verbose(true), which survives a reload (handy on a phone).
const STUDIO_PERF_SAMPLES = 60;
const studioPerf = { samples: [], backend: 'unknown', device: '', threads: 1 };

function studioNow() {
  return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
}

function studioPerfVerbose() {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem('marginalia_studio_perf') === '1';
  } catch { return false; }
}

function noteStudioSynth(sample) {
  if (!sample || !(sample.audioMs > 0) || !Number.isFinite(sample.synthMs)) return null;
  const entry = {
    backend: sample.backend || studioPerf.backend,
    device: studioPerf.device || '',
    chars: sample.chars || 0,
    clauses: sample.clauses || 1,
    clauseMs: Array.isArray(sample.clauseMs) ? sample.clauseMs.map((ms) => Math.round(Number(ms) || 0)) : null,
    synthMs: Math.round(sample.synthMs),
    // Queue wait is reported separately: it is what the reader waited, not what the model cost.
    waitMs: Number.isFinite(sample.waitMs) ? Math.round(sample.waitMs) : null,
    audioMs: Math.round(sample.audioMs),
    firstAudioMs: Number.isFinite(sample.firstAudioMs) ? Math.round(sample.firstAudioMs) : null,
    speed: sample.speed || 1,
    rtf: Number((sample.synthMs / sample.audioMs).toFixed(2))
  };
  studioPerf.samples.push(entry);
  while (studioPerf.samples.length > STUDIO_PERF_SAMPLES) studioPerf.samples.shift();
  if (typeof renderStudioStats === 'function') renderStudioStats();
  if (studioPerfVerbose()) {
    console.info(
      `[Studio perf] ${entry.backend}${entry.device ? ` (${entry.device})` : ''}: ${entry.chars} chars,` +
      ` ${entry.clauses} clause(s), synth ${entry.synthMs}ms for ${entry.audioMs}ms audio, rtf ${entry.rtf}` +
      (entry.waitMs == null ? '' : `, ${entry.waitMs}ms queued`) +
      (entry.firstAudioMs == null ? '' : `, first audio after ${entry.firstAudioMs}ms`)
    );
  }
  return entry;
}

function studioPerfSummary() {
  const samples = studioPerf.samples;
  const percentile = (values, fraction) => {
    if (!values.length) return null;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.floor(fraction * (sorted.length - 1)))];
  };
  const rtfs = samples.map((s) => s.rtf);
  const firsts = samples.filter((s) => s.firstAudioMs != null).map((s) => s.firstAudioMs);
  const waits = samples.filter((s) => s.waitMs != null).map((s) => s.waitMs);
  // The first clause is the first entry of the breakdown; a second field would only repeat it.
  const firstClauses = samples.filter((s) => s.clauseMs && s.clauseMs.length).map((s) => s.clauseMs[0]);
  return {
    backend: studioPerf.backend,
    device: studioPerf.device,
    samples: samples.length,
    // Under 1 the queue grows ahead of the reader; at or above 1 it drains, and a long read gaps.
    rtf: { median: percentile(rtfs, 0.5), p95: percentile(rtfs, 0.95), worst: rtfs.length ? Math.max(...rtfs) : null },
    firstAudioMs: { median: percentile(firsts, 0.5), worst: firsts.length ? Math.max(...firsts) : null },
    // Time spent behind other sentences before the first inference, and the first inference itself.
    waitMs: { median: percentile(waits, 0.5), worst: waits.length ? Math.max(...waits) : null },
    firstClauseMs: { median: percentile(firstClauses, 0.5), worst: firstClauses.length ? Math.max(...firstClauses) : null },
    slowerThanRealTime: rtfs.filter((r) => r >= 1).length,
    slowest: [...samples].sort((a, b) => b.rtf - a.rtf).slice(0, 3)
  };
}

if (typeof window !== 'undefined') {
  window.marginaliaStudioStats = studioPerfSummary;
  window.marginaliaStudioStats.reset = () => { studioPerf.samples.length = 0; };
  window.marginaliaStudioStats.verbose = (on) => {
    try {
      if (on) localStorage.setItem('marginalia_studio_perf', '1');
      else localStorage.removeItem('marginalia_studio_perf');
    } catch { }
    return studioPerfVerbose();
  };
}

// --- Studio diagnostics panel ----------------------------------------------
// The numbers a phone cannot hand a profiler (is synthesis keeping up, how long the first clause
// took) are worth pasting into a bug report, so Options shows a one-line summary and copies the
// full JSON instead of asking the reader to open a dev console on the device.
function studioStatsSnapshot() {
  return {
    capturedAt: new Date().toISOString(),
    engine: typeof activeEngine !== 'undefined' ? activeEngine : '',
    voice: typeof wasmCacheVoiceId === 'function' ? wasmCacheVoiceId() : '',
    speed: typeof playbackSpeed !== 'undefined' ? playbackSpeed : 1,
    modelVersion: typeof STUDIO_MODEL_VERSION !== 'undefined' ? STUDIO_MODEL_VERSION : '',
    // 1 means the browser could not cross-origin isolate the page, so ORT ran on one thread.
    ortThreads: studioPerf.threads || 1,
    ...studioPerfSummary()
  };
}

function studioStatsLine() {
  const snapshot = studioStatsSnapshot();
  if (!snapshot.samples) return 'No Studio audio synthesized yet on this device.';
  const rtf = snapshot.rtf.median == null ? '—' : snapshot.rtf.median.toFixed(2);
  const p95 = snapshot.rtf.p95 == null ? '—' : snapshot.rtf.p95.toFixed(2);
  const first = snapshot.firstAudioMs.median == null ? '—' : Math.round(snapshot.firstAudioMs.median) + ' ms';
  const where = snapshot.device ? `${snapshot.backend} (${snapshot.device})` : snapshot.backend;
  return `${snapshot.samples} sentence${snapshot.samples === 1 ? '' : 's'} · ${where} · ` +
    `rtf ${rtf} (p95 ${p95}) · first audio ${first} · ${snapshot.slowerThanRealTime} slower than real time`;
}

function renderStudioStats() {
  const block = document.getElementById('studioStatsBlock');
  if (!block) return;
  const show = typeof activeEngine !== 'undefined' && activeEngine === 'wasm';
  block.style.display = show ? 'block' : 'none';
  if (!show) return;
  const summaryEl = document.getElementById('studioStatsSummary');
  if (summaryEl) summaryEl.textContent = studioStatsLine();
  if (typeof renderStudioModelStatus === 'function') renderStudioModelStatus();
}

async function copyStudioStats() {
  const text = JSON.stringify(studioStatsSnapshot(), null, 2);
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
    } else if (typeof document !== 'undefined' && typeof document.execCommand === 'function') {
      // Older Safari/webviews have no async clipboard outside a secure, focused document.
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const copied = document.execCommand('copy');
      area.remove();
      if (!copied) throw new Error('copy blocked');
    } else {
      throw new Error('clipboard unavailable');
    }
    showToast('Studio stats copied — paste them into a bug report.');
  } catch (err) {
    showToast('Could not copy automatically. The summary is selectable in Options.');
  }
}

const copyStudioStatsBtn = document.getElementById('copyStudioStatsBtn');
if (copyStudioStatsBtn) {
  copyStudioStatsBtn.addEventListener('click', () => { copyStudioStats(); });
}

function getWasmAudioCtx() {
  if (typeof window === 'undefined') return null;
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return null;
  if (!wasmAudioCtx) {
    wasmAudioCtx = new AudioCtx();
    wasmGainNode = wasmAudioCtx.createGain();
    wasmGainNode.gain.value = playbackVolume;
    wasmGainNode.connect(wasmAudioCtx.destination);
    routeWasmAudioThroughMediaStream(wasmAudioCtx, wasmGainNode);
  }
  if (wasmAudioCtx.state === 'suspended') {
    wasmAudioCtx.resume().catch(() => { });
  }
  return wasmAudioCtx;
}

// --- iOS lock-screen routing ------------------------------------------------
// iOS suspends a plain AudioContext when the screen locks. Routing the same graph through a
// MediaStreamDestination and a hidden <audio> element makes it media playback the OS keeps alive,
// which is what lets a Studio chapter continue with the screen off. Only iOS takes the extra hop.
function needsMediaStreamRouting() {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && Number(navigator.maxTouchPoints) > 1);
}

function routeWasmAudioThroughMediaStream(audioCtx, gain) {
  if (!needsMediaStreamRouting()) return null;
  if (typeof MediaStream === 'undefined' || typeof document === 'undefined') return null;
  if (!audioCtx || !gain || typeof audioCtx.createMediaStreamDestination !== 'function') return null;
  if (wasmMediaStream) return wasmMediaStream;
  try {
    const destination = audioCtx.createMediaStreamDestination();
    const element = document.createElement('audio');
    element.setAttribute('playsinline', '');
    element.preload = 'auto';
    element.srcObject = destination.stream;
    gain.disconnect();
    gain.connect(destination);
    const routed = { destination, element, failed: false };
    const started = element.play();
    if (started && typeof started.catch === 'function') {
      // The media element was refused (the gesture was already spent): put the graph back on the
      // direct destination so the next sentences are audible instead of feeding a stream nobody plays.
      started.catch(() => {
        routed.failed = true;
        try { gain.disconnect(destination); } catch { }
        try { gain.connect(audioCtx.destination); } catch { }
        try { element.pause(); element.srcObject = null; } catch { }
      });
    }
    wasmMediaStream = routed;
    return routed;
  } catch {
    try { gain.connect(audioCtx.destination); } catch { }
    return null;
  }
}

// Coming back from the lock screen: the context is resumed, and the media element may have been
// paused with it. Restarting it is what keeps the route (and the session) alive.
function resumeWasmMediaStreamAudio() {
  if (!wasmMediaStream || wasmMediaStream.failed) return;
  const element = wasmMediaStream.element;
  if (!element || !element.paused) return;
  try {
    const started = element.play();
    if (started && typeof started.catch === 'function') started.catch(() => { });
  } catch { }
}

// The model's raw output varies from sentence to sentence and from clause to clause, and the
// streamed path used to play it untouched while the encoded path scaled it: the same sentence
// changed loudness depending on how it was delivered. Every Studio buffer is level-matched to one
// peak before it is scheduled, so clips join without a jump in volume.
const STUDIO_TARGET_PEAK = 0.9;
const STUDIO_SILENCE_FLOOR = 0.02;
const STUDIO_MAX_GAIN = 8;
function normalizeStudioPcm(pcm, targetPeak = STUDIO_TARGET_PEAK) {
  if (!pcm || !pcm.length) return pcm;
  let peak = 0;
  for (let i = 0; i < pcm.length; i++) {
    const a = Math.abs(pcm[i]);
    if (Number.isFinite(a) && a > peak) peak = a;
  }
  // Digital silence (padding, a pause-only clause) has no level to match, and a clipped or silent
  // stretch must not be blown up into noise.
  if (!Number.isFinite(peak) || peak < STUDIO_SILENCE_FLOOR) return pcm;
  const gain = Math.min(STUDIO_MAX_GAIN, targetPeak / peak);
  if (Math.abs(gain - 1) < 0.001) return pcm;
  const out = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) {
    const s = pcm[i];
    out[i] = Number.isFinite(s) ? Math.max(-1, Math.min(1, s * gain)) : 0;
  }
  return out;
}

function createWasmAudioBuffer(audioCtx, pcmData, rate = modelSampleRate) {
  if (!audioCtx || !pcmData) return null;
  // Match Native Model Sample Rate: ensure AudioContext.createBuffer uses modelSampleRate rather than audioCtx.sampleRate
  const audioBuffer = audioCtx.createBuffer(1, pcmData.length, rate);
  audioBuffer.getChannelData(0).set(normalizeStudioPcm(pcmData));
  return audioBuffer;
}

// Encodes Studio PCM into a 16-bit WAV blob URL with 50 ms of silence at each end so phonemes are
// not clipped, and keeps the samples beside the URL so playback can schedule them without decoding.
function encodeWasmPcmToBlobUrl(rawFloatSamples, sampleRate) {
  const padSamples = Math.round(sampleRate * 0.05); // 50ms silence padding to prevent phoneme clipping
  const totalSamples = padSamples + rawFloatSamples.length + padSamples;
  const pcmData = new Float32Array(totalSamples);

  // Same level matcher as the playback buffers, so a file export and a streamed sentence sound alike.
  const levelMatched = normalizeStudioPcm(rawFloatSamples);
  for (let i = 0; i < levelMatched.length; i++) {
    pcmData[padSamples + i] = levelMatched[i];
  }

  const buffer = (typeof encodeMonoWavBuffer === 'function')
    ? encodeMonoWavBuffer(pcmData, sampleRate)
    : (() => {
        const b = new ArrayBuffer(44 + totalSamples * 2);
        const v = new DataView(b);
        const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
        w(0, 'RIFF'); v.setUint32(4, 36 + totalSamples * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
        v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
        v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true);
        v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, totalSamples * 2, true);
        for (let i = 0; i < totalSamples; i++) {
          const s = pcmData[i];
          v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
        }
        return b;
      })();

  let srcUrl = '';
  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    srcUrl = URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
  } else {
    // No Blob URLs (very old or restricted WebViews): encode the WAV inline. This used to reach for
    // Node's Buffer, which does not exist in a browser; read the bytes with Uint8Array instead.
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
    srcUrl = 'data:audio/wav;base64,' + btoa(binary);
  }
  if (srcUrl && typeof synthPcmCache !== 'undefined') {
    try { synthPcmCache.set(srcUrl, { pcmData, sampleRate }); } catch (e) {}
  }
  return srcUrl;
}

/**
 * Synthesizes speech locally in-browser to a 16-bit PCM WAV Blob URL.
 * Uses Kokoro-82M WebAssembly neural TTS in browser runtimes (cached locally after first download),
 * and a deterministic self-contained 22050Hz PCM WAV generator in headless Node unit tests.
 */
async function synthOnDeviceSpeech(text, voiceId = 'heart') {
  const opts = (arguments.length > 2 && arguments[2]) || {};
  const trimmedText = String(text || '').trim().replace(/\s+/g, ' ');
  if (!trimmedText && typeof document !== 'undefined') return '';
  const priority = opts.priority || 'high';
  const speed = Number(opts.speed) > 0 ? Number(opts.speed) : 1;

  const finalizePcmAndEncode = encodeWasmPcmToBlobUrl;

  if (typeof window !== 'undefined' && typeof document !== 'undefined' && typeof loadKokoroOnDeviceTts === 'function') {
    const kokoroVoice = KOKORO_VOICE_MAP[voiceId] || KOKORO_VOICE_MAP.heart;

    // 1. Prefer dedicated Web Worker so neural inference never freezes the UI thread
    if (typeof synthInWasmWorker === 'function') {
      const workerPromise = synthInWasmWorker(trimmedText, kokoroVoice, priority, speed);
      if (workerPromise) {
        try {
          const { pcmData, sampleRate, stream } = await workerPromise;
          if (!pcmData || !pcmData.length) {
            throw new Error('On-device voice returned empty audio for this sentence.');
          }
          const src = finalizePcmAndEncode(pcmData, sampleRate || 24000);
          if (stream) {
            // Keep the clause run next to the first clause's clip so the player can pick up the
            // remaining clauses as the worker finishes them (and replay from memory afterwards).
            stream.src = src;
            stream.speed = speed; // replay and stitching must reuse the speed this clip was built at
            const streamKey = neuralCacheKey(trimmedText, speed);
            wasmClauseStreams.set(streamKey, stream);
            while (wasmClauseStreams.size > 8) {
              const oldest = wasmClauseStreams.keys().next().value;
              if (oldest === streamKey) break;
              wasmClauseStreams.delete(oldest);
            }
          }
          return src;
        } catch (err) {
          if (err && err.name === 'AbortError') throw err;
          if (!String(err?.message || '').includes('WASM worker failed')) {
            throw new Error(studioVoiceErrorMessage());
          }
        }
      }
    }

    // 2. Fallback: serialized main-thread execution (never overlapping multiple ORT runs)
    const runSerialized = async () => {
      await new Promise((r) => setTimeout(r, 0));
      let tts;
      try {
        tts = await loadKokoroOnDeviceTts();
      } catch (err) {
        throw new Error(studioVoiceErrorMessage());
      }
      if (activeEngine === 'wasm' && preloadStatus) {
        preloadStatus.textContent = 'Synthesizing...';
      }
      const synthStartedAt = studioNow();
      const generated = await tts.generate(trimmedText, { voice: kokoroVoice, speed });
      const rawPcm = generated && (generated.audio || generated.data);
      if (!rawPcm || !rawPcm.length) {
        throw new Error('On-device voice returned empty audio for this sentence.');
      }
      const outRate = (generated && generated.sampling_rate) || 24000;
      // The fallback path: the same synthesis, but blocking the thread the reader scrolls on.
      noteStudioSynth({
        backend: 'kokoro-main-thread',
        chars: trimmedText.length,
        synthMs: studioNow() - synthStartedAt,
        audioMs: (rawPcm.length / outRate) * 1000,
        speed
      });
      return finalizePcmAndEncode(rawPcm, outRate);
    };

    const nextJob = wasmMainThreadQueue.then(runSerialized, runSerialized);
    wasmMainThreadQueue = nextJob.catch(() => {});
    return nextJob;
  }

  // Headless Node unit-test path (deterministic 22050Hz PCM WAV with 50ms silence boundaries)
  const sampleRate = 22050;
  const profiles = {
    heart:   { baseFreq: 215, formantScale: 1.15, durScale: 1.00, gain: 0.35 },
    michael: { baseFreq: 118, formantScale: 0.95, durScale: 1.08, gain: 0.38 },
    emma:    { baseFreq: 195, formantScale: 1.10, durScale: 0.95, gain: 0.35 }
  };
  const prof = profiles[voiceId] || profiles.heart;
  const tokens = (trimmedText || '...').match(/\S+/g) || ['...'];
  const rawSamples = [];
  let phase = 0;
  for (let t = 0; t < tokens.length; t++) {
    const clean = tokens[t].toLowerCase().replace(/[^a-z]/g, '') || 'a';
    const count = Math.floor(clean.length * 0.08 * prof.durScale * sampleRate);
    for (let i = 0; i < count; i++) {
      phase += prof.baseFreq / sampleRate;
      if (phase >= 1) phase -= 1;
      rawSamples.push(Math.sin(2 * Math.PI * phase) * prof.gain);
    }
    const pauseCount = Math.floor((/[.!?]/.test(tokens[t]) ? 0.25 : 0.05) * sampleRate);
    for (let i = 0; i < pauseCount; i++) rawSamples.push(0);
  }
  return finalizePcmAndEncode(rawSamples, sampleRate);
}

async function getNeuralAudioSrc(text) {
  const opts = (arguments.length > 1 && arguments[1]) || {};
  const spokenText = normalizeForSpeech(text);

  const engine = activeEngine;
  const voiceId = engine === 'wasm' ? wasmCacheVoiceId() : voicePicker.value;
  // Studio synthesizes at the reading speed so its pitch stays natural; the cloud voice is retimed
  // at playout by the media element, so its request and cache stay at 1x.
  const speed = engine === 'wasm' ? (Number(opts.speed) > 0 ? Number(opts.speed) : playbackSpeed) : 1;

  // Keyed by the speed actually being synthesized, not the reader's current speed: an export at 1x
  // while the reader sits at 2x must not cache its clip under the 2x key.
  const key = neuralCacheKey(spokenText, speed);
  const hit = audioPreloadCache.get(key);
  if (hit && hit.src) return hit.src;
  if (audioInflight.has(key)) return audioInflight.get(key);

  // 1. Check persistent IndexedDB audio cache FIRST (cache-first playback)
  const cacheEngine = engine === 'wasm' ? wasmCacheEngine() : engine;
  const cacheKey = await computeAudioCacheKey(cacheEngine, voiceId, speed, spokenText);
  try {
    const cachedBlob = await getAudioFromIdbCache(cacheKey);
    if (cachedBlob && cachedBlob.size > 0) {
      const src = URL.createObjectURL(cachedBlob);
      if (engine === 'wasm' && typeof cachedBlob.arrayBuffer === 'function') {
        try {
          const parsedPcm = extractWavPcm(await cachedBlob.arrayBuffer());
          if (parsedPcm) synthPcmCache.set(src, parsedPcm);
        } catch {}
      }
      cacheAudio(key, src);
      return src;
    }
  } catch (err) {
    console.warn('IDB audio cache lookup error:', err);
  }

  // A 429 countdown is running: do not ask again until it ends, or the server's lockout just gets
  // longer. This mirrors the auth form, which disables its buttons for the same reason.
  // On-device synthesis (wasm) runs locally with zero API calls and is never rate-limited.
  if (activeEngine !== 'wasm' && readerLockedUntil > Date.now()) {
    const left = Math.ceil((readerLockedUntil - Date.now()) / 1000);
    const err = new Error(`AI reading is paused — try again in ${left}s.`);
    err.status = 429;
    err.code = 'RATE_LIMITED';
    err.retryAfter = left;
    throw err;
  }

  if (engine === 'wasm') {
    const job = (async () => {
      const src = await synthOnDeviceSpeech(spokenText, voiceId, { priority: opts.priority || 'high', speed });
      // A streamed clip is only the first clause: caching it would replay half a sentence.
      if (!wasmClauseStreams.has(key)) {
        try {
          if (src.startsWith('blob:') || src.startsWith('data:')) {
            const resp = await fetch(src);
            const b = await resp.blob();
            saveAudioToIdbCache(cacheKey, b, cacheEngine).catch(() => { });
          }
        } catch { }
        cacheAudio(key, src);
      }
      return src;
    })();
    audioInflight.set(key, job);
    try {
      return await job;
    } finally {
      audioInflight.delete(key);
    }
  }

  const job = (async () => {
    const customOpenAi = getByokKey('openai');
    const customEleven = getByokKey('eleven');
    const token = await getFreshAuthToken();

    // A cloud voice spends the reader's account characters unless they brought a key. Check before
    // the request so a nearly-empty balance is named clearly instead of surfacing as a 402 mid-book.
    const audioBudget = actionBudgetGate('audio', estimateAudioAction(spokenText), {
      funded: !customOpenAi && !customEleven
    });
    if (!audioBudget.ok) {
      const budgetError = new Error(audioBudget.message);
      budgetError.status = 402;
      budgetError.code = 'ACTION_CAP_REACHED';
      throw budgetError;
    }

    // Ask for the raw mp3: about a third smaller than base64 JSON and no decoding step
    const headers = { 'Content-Type': 'application/json', 'Accept': 'audio/mpeg' };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    if (customOpenAi) headers['x-custom-openai-key'] = customOpenAi;
    if (customEleven) headers['x-custom-elevenlabs-key'] = customEleven;
    if (SUPABASE_PROJECT_URL && !SUPABASE_PROJECT_URL.includes("your-project")) {
      headers['x-supabase-url'] = SUPABASE_PROJECT_URL;
      headers['x-supabase-key'] = SUPABASE_ANON_KEY;
    }

    const res = await fetch('/api/tts', {
      method: 'POST',
      headers,
      body: JSON.stringify({ text: spokenText, voiceId, engine, speed }),
      signal: opts.signal
    });
    let src = '';
    let remaining = res.headers.get('X-Remaining-Chars');

    if (res.ok && (res.headers.get('Content-Type') || '').includes('audio/')) {
      const blob = await res.blob();
      if (!blob.size) throw new Error("The voice server returned no audio.");
      saveAudioToIdbCache(cacheKey, blob, engine).catch(() => { });
      src = URL.createObjectURL(blob);
    } else {
      // errors (and older servers) answer with JSON
      const data = await res.json().catch(() => ({}));

      if (res.status === 401) {
        const err = new Error(data.error || "Session expired. Please sign in again.");
        err.status = 401;
        throw err;
      }
      if (!res.ok) {
        // Carry the status and the server's wait so the play path can answer 403/429 properly.
        const err = new Error(data.error || `Error ${res.status}`);
        err.status = res.status;
        // Prefer the server's machine code (e.g. OPENAI_TTS_RETIRED) over the human message, which
        // older servers send without a code at all.
        err.code = data.code || data.error || '';
        err.retryAfter = retryAfterSeconds(res, data);
        throw err;
      }

      if (data.audio_base64) {
        const bin = atob(data.audio_base64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const b = new Blob([bytes], { type: 'audio/mpeg' });
        saveAudioToIdbCache(cacheKey, b, engine).catch(() => { });
        src = URL.createObjectURL(b);
      } else {
        src = data.audioUrl || '';
      }
      if (!src) throw new Error("The voice server returned no audio.");
      remaining = data.remaining_chars;
    }

    if (remaining !== null && remaining !== undefined && remaining !== '') {
      const remainingNumber = Number(remaining);
      if (Number.isFinite(remainingNumber)) rememberQuota('audio', remainingNumber);
      updateAuthBadge(Number.isNaN(remainingNumber) ? remaining : remainingNumber);
    }
    recordActionUsage('audio', spokenText.length);
    cacheAudio(key, src);
    return src;
  })();

  audioInflight.set(key, job);
  try { return await job; } finally { audioInflight.delete(key); }
}

// --- CHAPTER & SUMMARY AUDIO EXPORT (.mp3) ---
async function canExportAudio() {
  if (typeof ensureSupabaseClient === 'function') await ensureSupabaseClient();
  // Studio synthesizes entirely on this device, so exporting its audio costs no provider credits
  // and is not a paid action.
  if (activeEngine === 'wasm') return true;
  const customOpenAi = getByokKey('openai');
  const customEleven = getByokKey('eleven');
  if (customOpenAi || customEleven) return true;

  if (typeof supabaseClient === 'undefined' || !supabaseClient) return false;
  let session = null;
  try {
    const { data } = await supabaseClient.auth.getSession();
    session = data?.session || null;
  } catch { return false; }
  if (!session || !session.user) return false;

  const { data: profile } = await supabaseClient
    .from('profiles')
    .select('tier, pro_expires_at')
    .eq('id', session.user.id)
    .maybeSingle();

  return Boolean(profile && isProActiveClient(profile));
}

// Export uses the same persistent and in-memory clips as playback, so it must quote only what it
// would actually synthesize. The returned blob is reused by the export loop instead of looked up
// twice. A failed read is a cache miss, not an export failure.
async function getCachedAudioBlobForExport(text, cacheKey) {
  const stored = await getAudioFromIdbCache(cacheKey);
  if (stored && stored.size > 0) return stored;
  const memoryKey = neuralCacheKey(text, 1);
  // A streamed Studio sentence holds only its first clause in memory. Reusing that would cut the
  // exported sentence short, so let the export path ask for and complete the full clip instead.
  if (typeof wasmClauseStreams !== 'undefined' && wasmClauseStreams.has(memoryKey)) return null;
  const hit = audioPreloadCache.get(memoryKey);
  if (!hit || !hit.src) return null;
  try {
    const response = await fetch(hit.src);
    const blob = await response.blob();
    return blob.size > 0 ? blob : null;
  } catch {
    return null;
  }
}

function getActiveChapterSentences() {
  if (!bookPages || bookPages.length === 0) return [];
  const currentCh = getCurrentChapter();
  const currentIdx = bookChapters.findIndex((c) => c.pageIndex === currentCh.pageIndex);
  const startPage = currentCh.pageIndex;
  const endPage = (currentIdx >= 0 && currentIdx + 1 < bookChapters.length)
    ? bookChapters[currentIdx + 1].pageIndex
    : bookPages.length;

  const pages = bookPages.slice(startPage, endPage);
  return pages.flatMap((p) => (Array.isArray(p) ? p : [p]))
    .map((b) => (typeof b === 'string' ? b : (b.text || b.caption || '')))
    .filter((s) => s && s.trim());
}

async function exportAudioForSentences(sentences, titlePrefix) {
  if (!sentences || sentences.length === 0) {
    alert("No sentences found to export.");
    return;
  }

  const allowed = await canExportAudio();
  if (!allowed) {
    openPaywall();
    return;
  }

  const engine = activeEngine;
  const cacheEngine = engine === 'wasm' ? wasmCacheEngine() : engine;
  const voiceId = (engine === 'wasm' && (!voicePicker.value || !['heart', 'michael', 'emma'].includes(voicePicker.value)))
    ? 'heart'
    : voicePicker.value;
  const speed = 1; // exports are always normal pace
  const hasByok = Boolean(localStorage.getItem('marginalia_byok_openai') || localStorage.getItem('marginalia_byok_eleven'));
  const hostedCloud = engine !== 'wasm' && engine !== 'browser' && !hasByok;

  // Quote and gate only the clips that are not already cached. Counting a cached sentence would
  // refuse an export the reader can already play, even though replaying it costs no characters.
  const preparedClips = [];
  for (const sentence of sentences) {
    const cacheKey = await computeAudioCacheKey(cacheEngine, voiceId, speed, sentence);
    preparedClips.push({ sentence, blob: await getCachedAudioBlobForExport(sentence, cacheKey) });
  }
  const cachedIndexes = new Set();
  preparedClips.forEach((clip, index) => { if (clip.blob) cachedIndexes.add(index); });
  const exportEstimate = estimateAudioExportAction(sentences, cachedIndexes);
  const exportDuration = estimateAudioAction(sentences.join(' '), speed);
  const exportBudget = actionBudgetGate('audio', exportEstimate, { funded: hostedCloud });
  if (!exportBudget.ok) {
    showToast(exportBudget.message);
    if (exportBudget.reason === 'low-balance') openPaywall();
    return;
  }

  const exportModal = document.getElementById('audioExportModal');
  const statusText = document.getElementById('audioExportStatusText');
  const progressBar = document.getElementById('audioExportProgressBar');
  const cancelBtn = document.getElementById('audioExportCancelBtn');
  const titleEl = document.getElementById('audioExportTitle');
  const preflightEl = document.getElementById('audioExportPreflight');
  if (preflightEl) {
    const creditLine = !hostedCloud
      ? (engine === 'wasm' || engine === 'browser'
        ? ' · on-device voice, no account characters'
        : ' · personal key, no account characters')
      : exportEstimate.characters > 0
        ? ` · ${exportEstimate.characters.toLocaleString()} neural characters for ${exportEstimate.uncachedSentences} new clip${exportEstimate.uncachedSentences === 1 ? '' : 's'}`
        : ' · all clips cached, no account characters';
    preflightEl.textContent = `Estimate: ${formatActionDuration(exportDuration.seconds)}${creditLine}`;
  }

  if (exportModal) exportModal.style.display = 'flex';
  if (progressBar) progressBar.style.width = '0%';

  let cancelled = false;
  // Cancel must also drop the request that is already on the wire: the loop only checks the flag
  // between sentences, so a cancelled export would otherwise still pay for the sentence it is on.
  const controller = new AbortController();
  const onCancel = () => {
    cancelled = true;
    try { controller.abort(); } catch { }
  };
  const finishCancelled = () => {
    if (statusText) statusText.textContent = "Export cancelled.";
    setTimeout(() => { if (exportModal) exportModal.style.display = 'none'; }, 800);
  };
  if (cancelBtn) cancelBtn.onclick = onCancel;

  // The dialog can also be dismissed without the Cancel button (the backdrop is a generic
  // .modal-overlay handler), which used to leave the export running and billing behind a hidden
  // dialog. Watch the modal itself so every close path reaches the same abort.
  let modalObserver = null;
  if (exportModal && typeof MutationObserver !== 'undefined') {
    modalObserver = new MutationObserver(() => {
      if (exportModal.style.display === 'none') onCancel();
    });
    modalObserver.observe(exportModal, { attributes: true, attributeFilter: ['style'] });
  }

  // Studio downloads a .wav, the cloud voice an .mp3: say which one this export is actually making.
  if (titleEl) titleEl.innerHTML = `<svg class="ui-icon" aria-hidden="true"><use href="icons/ui-sprite.svg#i-download"/></svg> Exporting Audio (${engine === 'wasm' ? '.wav' : '.mp3'})`;

  // Studio appends each clip to one growing file image as it is synthesized; the cloud voice still
  // concatenates finished frames. Either way only the finished file is downloaded.
  const wasmSink = engine === 'wasm' ? createWavExportSink() : null;
  const chunks = [];
  const total = sentences.length;

  try {
    for (let i = 0; i < total; i++) {
      if (cancelled) break;
      const clip = preparedClips[i];
      const s = clip.sentence;
      if (statusText) statusText.textContent = `Processing sentence ${i + 1} of ${total}...`;
      if (progressBar) progressBar.style.width = `${Math.round(((i) / total) * 100)}%`;

      let blob = clip.blob;

      if (!blob) {
        const src = await getNeuralAudioSrc(s, { speed, signal: controller.signal }); // exports are always normal pace
        // A long Studio sentence is resolved with its first clause only, which is right for playback
        // and would cut the sentence short in the file: wait for the rest and use the whole clip.
        const fullSrc = await completeWasmSentenceSrc(src, s, controller.signal);
        if (fullSrc.startsWith('blob:') || fullSrc.startsWith('data:')) {
          const resp = await fetch(fullSrc);
          blob = await resp.blob();
        }
      }

      if (blob) {
        if (wasmSink) await wasmSink.add(blob);
        else chunks.push(blob);
      }
    }

    if (cancelled) {
      finishCancelled();
      return;
    }

    if (wasmSink ? wasmSink.chunks === 0 : chunks.length === 0) {
      throw new Error("Could not synthesize audio chunks.");
    }

    if (statusText) statusText.textContent = "Stitching audio file...";
    if (progressBar) progressBar.style.width = '100%';

    const finalBlob = wasmSink ? wasmSink.finish() : await stitchExportChunks(chunks, engine);

    const downloadUrl = URL.createObjectURL(finalBlob);
    const a = document.createElement('a');
    a.href = downloadUrl;
    const safeTitle = (titlePrefix || 'export').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const ext = (finalBlob.type || '').includes('wav') ? '.wav' : '.mp3';
    a.download = `${safeTitle}${ext}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(downloadUrl), 5000);

    if (statusText) statusText.textContent = "Export complete!";
    setTimeout(() => {
      if (exportModal) exportModal.style.display = 'none';
    }, 800);
  } catch (err) {
    // An aborted fetch rejects here; that is the cancel button working, not an export failure.
    if (cancelled || err.name === 'AbortError') {
      finishCancelled();
      return;
    }
    if (statusText) statusText.textContent = `Error: ${err.message}`;
    alert(`Export failed: ${err.message}`);
  } finally {
    if (modalObserver) modalObserver.disconnect();
    if (cancelBtn) cancelBtn.onclick = null;
  }
}

// Every Studio clip is a complete WAV file with its own header, so gluing the blobs together would
// leave 44 stray bytes per sentence and a RIFF length describing only the first clip (players stop
// after it). Decode each clip to 16-bit samples and write one header for the whole chapter. MP3
// frames concatenate correctly as they are, so the cloud path only needs the plain Blob.
async function stitchExportChunks(chunks, engine) {
  const sourceMime = chunks[0]?.type || 'audio/mpeg';
  if (engine !== 'wasm' && !sourceMime.includes('wav')) return new Blob(chunks, { type: sourceMime });

  const parts = [];
  let sampleRate = 0;
  let totalSamples = 0;
  // shift(), not for-of: the array holds the only reference to each source blob, so consuming it
  // frees the clip before the next one is decoded. Keeping it would hold the whole chapter as WAV
  // blobs *and* 16-bit samples at once.
  while (chunks.length) {
    const chunk = chunks.shift();
    let parsed = null;
    try { parsed = extractWavPcm(await chunk.arrayBuffer()); } catch { }
    // A clip that will not decode cannot be repaired once the source is gone, and a changed rate
    // would mean two different WAVs wearing one header; both are worth failing loudly over.
    if (!parsed) throw new Error('Could not read the synthesized audio for this export.');
    if (sampleRate && parsed.sampleRate !== sampleRate) {
      throw new Error('The synthesized audio changed sample rate mid-export.');
    }
    sampleRate = parsed.sampleRate;
    const samples = parsed.pcmData;
    const int16 = new Int16Array(samples.length);
    for (let i = 0; i < samples.length; i++) {
      const sample = Number.isFinite(samples[i]) ? Math.max(-1, Math.min(1, samples[i])) : 0;
      int16[i] = sample < 0 ? sample * 0x8000 : sample * 0x7FFF;
    }
    totalSamples += int16.length;
    parts.push(int16);
  }

  // The encoder's header is exactly 44 bytes with zero-length fields, so patch the two lengths the
  // chapter now knows and let the browser lay the parts out; a Blob of buffers is not one JS array.
  const header = encodeMonoWavBuffer(new Float32Array(0), sampleRate);
  const view = new DataView(header);
  view.setUint32(4, 36 + totalSamples * 2, true);
  view.setUint32(40, totalSamples * 2, true);
  return new Blob([header, ...parts.map((part) => part.buffer)], { type: 'audio/wav' });
}

// A Studio export used to collect every sentence's WAV blob and only then decode the chapter, so a
// long book held the audio twice (WAV blobs and 16-bit samples) before the file was written. This
// sink takes each clip as it arrives: it decodes immediately, drops the blob and appends the samples
// to one growing file image. Same single header and same seam, half the peak memory.
function createWavExportSink() {
  let sampleRate = 0;
  const parts = [];
  let totalSamples = 0;
  return {
    get chunks() { return parts.length; },
    async add(blob) {
      let parsed = null;
      try { parsed = extractWavPcm(await blob.arrayBuffer()); } catch { }
      if (!parsed) throw new Error('Could not read the synthesized audio for this export.');
      if (sampleRate && parsed.sampleRate !== sampleRate) {
        throw new Error('The synthesized audio changed sample rate mid-export.');
      }
      sampleRate = parsed.sampleRate;
      const int16 = new Int16Array(parsed.pcmData.length);
      for (let i = 0; i < parsed.pcmData.length; i++) {
        const sample = Number.isFinite(parsed.pcmData[i]) ? Math.max(-1, Math.min(1, parsed.pcmData[i])) : 0;
        int16[i] = sample < 0 ? sample * 0x8000 : sample * 0x7FFF;
      }
      totalSamples += int16.length;
      parts.push(int16);
      return totalSamples;
    },
    finish() {
      if (!totalSamples) throw new Error('Could not synthesize audio chunks.');
      const header = encodeMonoWavBuffer(new Float32Array(0), sampleRate);
      const view = new DataView(header);
      view.setUint32(4, 36 + totalSamples * 2, true);
      view.setUint32(40, totalSamples * 2, true);
      return new Blob([header, ...parts.map((part) => part.buffer)], { type: 'audio/wav' });
    }
  };
}

// A sentence long enough for the worker to split resolves its request with the first clause, because
// playback starts as soon as it can. An export has to write the whole sentence, so wait for the
// remaining clauses and hand back the stitched clip. Clips that were never split are already whole.
async function completeWasmSentenceSrc(src, text, signal) {
  let stream = null;
  wasmClauseStreams.forEach((s) => { if (s && s.src === src) stream = s; });
  if (!stream) return src;
  if (stream.mergedSrc) return stream.mergedSrc; // joined by the worker while the export asked
  const deadline = Date.now() + 60000;
  while (!stream.done && !(signal && signal.aborted) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  // The export was cancelled: the loop drops the file before it is written, so the partial clip here
  // only has to be returned, not stitched.
  if (signal && signal.aborted) return src;
  const merged = stream.done ? await stitchWasmClauseStream(stream, text) : null;
  if (!merged) throw new Error('Studio could not finish synthesizing a long sentence for this export.');
  return merged;
}

const exportChapterMp3Btn = document.getElementById('exportChapterMp3Btn');
if (exportChapterMp3Btn) {
  exportChapterMp3Btn.addEventListener('click', async () => {
    const sents = getActiveChapterSentences();
    const currentCh = getCurrentChapter();
    const chIdx = bookChapters.findIndex((c) => c.pageIndex === currentCh.pageIndex);
    const chNum = chIdx >= 0 ? chIdx + 1 : 1;
    const prefix = `${currentDocName || 'book'}-chapter-${chNum}`;
    await exportAudioForSentences(sents, prefix);
  });
}

const exportSummaryMp3Btn = document.getElementById('exportSummaryMp3Btn');
if (exportSummaryMp3Btn) {
  exportSummaryMp3Btn.addEventListener('click', async () => {
    let sents = [];
    if (originalBookPages && bookPages && bookPages.length > 0) {
      sents = bookPages.flatMap((p) => (Array.isArray(p) ? p : [p]))
        .map((b) => (typeof b === 'string' ? b : (b.text || b.caption || '')))
        .filter((s) => s && s.trim());
    } else {
      const activeCh = getCurrentChapter();
      const pages = bookPages.slice(activeCh.pageIndex, Math.min(bookPages.length, activeCh.pageIndex + 5));
      sents = pages.flatMap((p) => (Array.isArray(p) ? p : [p]))
        .map((b) => (typeof b === 'string' ? b : (b.text || b.caption || '')))
        .filter((s) => s && s.trim());
    }
    const prefix = `${currentDocName || 'summary'}-audio`;
    await exportAudioForSentences(sents, prefix);
  });
}

// The next few things that will be read aloud (follows auto page-flip like playback does)
function upcomingNeuralTexts(limit) {
  const out = [];
  let page = currentPage;
  let idx = currentSentenceIdx + 1;
  while (out.length < limit) {
    const items = bookPages[page];
    if (!items) break;
    if (idx >= items.length) {
      if (autoFlipCheck.checked && page < bookPages.length - 1) { page++; idx = 0; continue; }
      break;
    }
    const it = items[idx++];
    if (typeof it === 'string') out.push(it);
    else if (it && it.type === 'image' && it.caption && it.caption.trim().length > 3) out.push(`Figure: ${it.caption}`);
  }
  return out;
}

// Speculative cloud fetches, keyed by the sentence they carry. Pausing, skipping or switching
// engines cancels them: audio nobody will hear should not be paid for.
const cloudPrefetchAborts = new Map();

function abortCloudPrefetch() {
  cloudPrefetchAborts.forEach((ctrl) => { try { ctrl.abort(); } catch (e) { } });
  cloudPrefetchAborts.clear();
}

function preloadUpcoming(myToken) {
  if (activeEngine === 'browser') return;
  upcomingNeuralTexts(PRELOAD_AHEAD).forEach(t => {
    if (myToken !== speakToken) return; // user paused/skipped
    const key = neuralCacheKey(t);
    if (audioPreloadCache.has(key)) return;
    if (audioInflight.has(key)) return; // already on the wire; the play path will adopt it
    const ctrl = new AbortController();
    cloudPrefetchAborts.set(key, ctrl);
    getNeuralAudioSrc(t, { signal: ctrl.signal })
      .catch(() => { }) // best effort; the real play path reports errors
      .finally(() => {
        if (cloudPrefetchAborts.get(key) === ctrl) cloudPrefetchAborts.delete(key);
      });
  });
}

function getNextSentencePosition(page, sIdx) {
  let p = page;
  let i = sIdx + 1;
  while (p < bookPages.length) {
    const items = bookPages[p];
    if (!items) return null;
    if (i >= items.length) {
      if (autoFlipCheck && autoFlipCheck.checked && p < bookPages.length - 1) { p++; i = 0; continue; }
      return null;
    }
    const it = items[i];
    if (typeof it === 'string') return { page: p, sentenceIdx: i, text: it };
    if (it && it.type === 'image' && it.caption && it.caption.trim().length > 3) {
      return { page: p, sentenceIdx: i, text: `Figure: ${it.caption}` };
    }
    i++;
  }
  return null;
}

function startWordKaraokeLoop(getElapsedSec, getTimeline, shouldContinue) {
  if (highlightMode !== 'word') return;
  cancelWordAnimation();
  function renderFrame() {
    if (!shouldContinue()) return;
    const tl = getTimeline();
    if (tl && tl.length > 0) {
      const cur = Math.max(0, getElapsedSec());
      let activeIdx = 0;
      for (let i = 0; i < tl.length; i++) {
        if (cur >= tl[i].start) activeIdx = i;
        else break;
      }
      highlightActiveWord(activeIdx);
    }
    wordAnimFrameId = requestAnimationFrame(renderFrame);
  }
  wordAnimFrameId = requestAnimationFrame(renderFrame);
}

// A reader must never lose a sentence to a provider decision. When the cloud voice they picked is
// gone (retired model, provider shutdown), Studio is always available, so move them onto it and
// keep reading instead of leaving them parked on a dead engine.
let didFallBackToStudio = false;
function switchToStudioVoice() {
  activeEngine = 'wasm';
  localStorage.setItem('marginalia_active_engine', 'wasm');
  document.querySelectorAll('.engine-tab').forEach(t => {
    t.classList.toggle('active', t.dataset.engine === 'wasm');
  });
  clearAudioCache();
  populateVoices();
  warmWasmTtsWorker({ ask: true }); // loads (or reuses) the on-device model now, so the next sentence can start
  if (!didFallBackToStudio) {
    didFallBackToStudio = true;
    showToast('That cloud voice has been retired — switched to Studio (on-device) voice.');
  }
  isPlaying = true;
  playCurrentSentence();
}

async function speakServerless(text, opts = {}) {
  if (typeof ensureSupabaseClient === 'function') await ensureSupabaseClient();
  const standalone = Boolean(opts.standalone);
  if (standalone) cancelAllSpeech();
  const myToken = ++speakToken;
  const sessionAtStart = wasmSessionId;
  const stale = () => myToken !== speakToken || (!standalone && !isPlaying);

  try {
    // Preloaded sentence: play immediately, no auth/network round-trip (important when locked)
    let audioSrc = audioPreloadCache.get(neuralCacheKey(text))?.src;

    if (!audioSrc) {
      // Cloud TTS requires authentication or BYOK credentials; on-device wasm speech runs completely offline
      if (activeEngine !== 'wasm') {
        const customOpenAi = getByokKey('openai');
        const customEleven = getByokKey('eleven');
        const token = await getFreshAuthToken();

        if (!token && !customOpenAi && !customEleven) {
          stopAudio();
          showAuthAlert("Please sign in or enter your custom API key in Options.", "error");
          authModal.style.display = 'flex';
          return;
        }
      }

      preloadStatus.textContent = activeEngine === 'wasm' ? "Synthesizing..." : "Connecting...";
      try {
        const pending = getNeuralAudioSrc(text, { priority: 'high' }); // start this sentence first...
        if (!standalone && activeEngine !== 'wasm') preloadUpcoming(myToken); // ...cloud voices can preload 3 in parallel; WASM synthesizes 1-ahead after start
        audioSrc = await pending;
      } catch (e) {
        if (e && e.status === 401) {
          updateAuthBadge();
          authModal.style.display = 'flex';
          showAuthAlert(e.message, "error");
          stopAudio();
          return;
        }
        throw e;
      }
    }

    preloadStatus.textContent = "Ready";

    // User hit pause / skipped / switched voice while the audio was downloading
    if (stale()) return;

    // --- Studio (On-Device) WASM AudioContext Buffer Scheduling Path ---
    // A sentence whose worker finished before playback began is already stitched into one clip;
    // its first clause alone would be only part of the sentence.
    const readyStream = (activeEngine === 'wasm') ? wasmClauseStreams.get(neuralCacheKey(text)) || null : null;
    const stitchedSrc = (readyStream && readyStream.mergedSrc && synthPcmCache.has(readyStream.mergedSrc))
      ? readyStream.mergedSrc
      : null;
    if (stitchedSrc) audioSrc = stitchedSrc;

    const audioCtx = (activeEngine === 'wasm') ? getWasmAudioCtx() : null;
    const pcmEntry = (activeEngine === 'wasm' && audioSrc) ? synthPcmCache.get(audioSrc) : null;
    const pcmData = pcmEntry ? (pcmEntry.pcmData || pcmEntry) : null;
    const pcmRate = (pcmEntry && pcmEntry.sampleRate) || modelSampleRate;

    if (activeEngine === 'wasm' && audioCtx && pcmData) {
      const schedKey = `${currentPage}:${currentSentenceIdx}:${sessionAtStart}`;
      const existingChunk = !standalone ? wasmScheduledChunks.get(schedKey) : null;
      // A long sentence arrives clause by clause: chunk 0 is the clip about to play here, and the
      // remaining clauses are scheduled behind it as the worker finishes them. A stitched stream is
      // already the whole sentence and plays from stitchedSrc above.
      const clauseStream = (readyStream && !readyStream.mergedSrc) ? readyStream : null;

      let startTime = 0;
      let bufferDuration = 0;

      if (existingChunk) {
        // Already pre-scheduled back-to-back by scheduleNextWasmChunkBackToBack — adopt cleanly without double playback
        startTime = existingChunk.startTime;
        bufferDuration = existingChunk.duration;
      } else {
        // 1. Match Native Model Sample Rate: AudioContext.createBuffer(1, pcmData.length, rate)
        const audioBuffer = createWasmAudioBuffer(audioCtx, pcmData, pcmRate);
        bufferDuration = audioBuffer.duration;

        // 2. Studio clips are synthesized at the reading speed, so playout is always real-time.
        // Retiming here would resample the buffer and raise its pitch (the chipmunk effect).
        const sourceNode = audioCtx.createBufferSource();
        sourceNode.buffer = audioBuffer;
        sourceNode.playbackRate.value = 1;
        sourceNode.connect(wasmGainNode || audioCtx.destination);

        const now = audioCtx.currentTime;
        startTime = Math.max(now + 0.02, wasmScheduledEndTime);
        wasmActiveSourceNodes.add(sourceNode);
        sourceNode.start(startTime);

        wasmScheduledEndTime = startTime + bufferDuration;
        if (!standalone) {
          wasmScheduledChunks.set(schedKey, { startTime, duration: bufferDuration });
        }

        sourceNode.onended = () => {
          wasmActiveSourceNodes.delete(sourceNode);
          cancelWordAnimation();
          // With a clause stream the last clause advances the sentence, not this first clause.
          if (clauseStream) return;
          if (sessionAtStart !== wasmSessionId || standalone || !isPlaying) return;
          currentSentenceIdx++;
          playCurrentSentence();
        };
      }

      const wordsArr = text.trim().split(/\s+/).filter(w => w.length > 0);
      let timeline = computeWordTimeline(wordsArr, 1, bufferDuration).timeline;
      // The karaoke run grows with the stream: each clause contributes its own words and duration.
      let karaokeEnd = bufferDuration;

      if (clauseStream && !existingChunk) {
        const clauseRuns = [];
        const pushChunkTimeline = (chunkText, duration, offsetSec) => {
          karaokeEnd = Math.max(karaokeEnd, offsetSec + duration);
          clauseRuns.push({
            words: String(chunkText || '').trim().split(/\s+/).filter(Boolean),
            duration,
            offset: offsetSec
          });
          timeline = buildClauseKaraokeTimeline(clauseRuns, wordsArr, 1);
        };
        pushChunkTimeline(clauseStream.chunks[0] ? clauseStream.chunks[0].text : text, bufferDuration, 0);
        scheduleWasmClauseStream(audioCtx, clauseStream, {
          sessionAtStart,
          standalone,
          firstStartTime: startTime,
          pushTimeline: pushChunkTimeline
        });
      }

      startWordKaraokeLoop(
        () => (audioCtx.currentTime - startTime), // clip time is real time: the tempo is already in the buffer
        () => timeline,
        () => myToken === speakToken && isPlaying && (audioCtx.currentTime - startTime) <= karaokeEnd + 0.5
      );

      // 4. Smooth Buffer Scheduling: Pre-synthesize the NEXT sentence chunk while the current chunk is playing
      // and schedule buffers back-to-back on AudioContext.currentTime
      if (!standalone) {
        scheduleNextWasmChunkBackToBack(audioCtx, sessionAtStart);
      }

      return;
    }

    // A streamed sentence resolves its request with the first clause only, and a media element
    // cannot schedule the clauses behind it: wait for the whole sentence so this path speaks all of
    // it instead of cutting it off at the first comma.
    if (activeEngine === 'wasm' && audioSrc) {
      audioSrc = await completeWasmSentenceSrc(audioSrc, text, null);
    }

    const wordsArr = text.trim().split(/\s+/).filter(w => w.length > 0);
    let timeline = null;

    // The timeline is shaped by the clip's real duration, so it is built as soon as the metadata
    // lands. The highlight itself is driven from requestAnimationFrame: currentTime is sampled
    // ~60 times a second, where ontimeupdate fires about four times a second and left the karaoke
    // visibly trailing the voice at 1.5x and above.
    // A Studio clip already carries its tempo; only the cloud media element needs retiming.
    const mediaRate = activeEngine === 'wasm' ? 1 : playbackSpeed;
    const buildTimeline = () => {
      if (!timeline && audioElement.duration && Number.isFinite(audioElement.duration)) {
        timeline = computeWordTimeline(wordsArr, mediaRate, audioElement.duration).timeline;
      }
      return timeline;
    };

    audioElement.onloadedmetadata = () => { buildTimeline(); };

    audioElement.onended = () => {
      cancelWordAnimation();
      if (myToken !== speakToken || standalone || !isPlaying) return;
      currentSentenceIdx++;
      playCurrentSentence();
    };

    audioElement.preload = 'auto';
    audioElement.src = audioSrc;
    audioElement.playbackRate = mediaRate;
    audioElement.volume = playbackVolume;
    await audioElement.play();

    buildTimeline(); // preloaded clips already know their duration
    startWordKaraokeLoop(
      () => audioElement.currentTime,
      buildTimeline,
      () => myToken === speakToken && !audioElement.paused && !audioElement.ended
    );

    if (!standalone) preloadUpcoming(myToken);

  } catch (err) {
    if (myToken !== speakToken) return; // we were cancelled on purpose
    stopAudio();
    if (err && err.name === 'NotAllowedError') {
      showToast("Your phone blocked audio. Tap play again to allow it.");
    } else if (err && err.name === 'AbortError') {
      // a newer load replaced this one; nothing to report
    } else if (err && explainAiRefusal(err.status, err.code, err.retryAfter,
      () => showToast('AI reading is available again — press play to continue.'))) {
      // stopAudio() above already paused playback; the notice carries the countdown and next step.
    } else if (err && err.code === 'ACTION_CAP_REACHED') {
      showToast(err.message || 'This audio action is past your daily cap.');
    } else if (err && (err.status === 402 || err.code === 'NEURAL_QUOTA_EXCEEDED')) {
      showToast(`Studio Cloud Voice trial used up. Upgrade to ${PRICING.pro.name} for ${PRO_NEURAL_CHARS.toLocaleString()} chars/month, or switch to an on-device voice.`);
      openPaywall();
    } else if (err && err.code === 'OPENAI_TTS_RETIRED' && activeEngine !== 'wasm') {
      if (standalone) {
        // A tap-to-hear selection stays on the voice the reader picked; only reading continues.
        showToast('That cloud voice has been retired. Pick Studio (on-device) to hear this sentence.');
      } else {
        // Continuous reading must never lose a sentence to a provider decision.
        switchToStudioVoice();
      }
    } else if (activeEngine === 'wasm') {
      fallbackStudioToBrowser();
      if (!standalone) {
        // stopAudio() cleared isPlaying above; resume on the fallback voice once.
        isPlaying = true;
        setTimeout(() => { if (isPlaying) playCurrentSentence(); }, 60);
      }
    } else {
      alert(err.message);
    }
  }
}

async function scheduleNextWasmChunkBackToBack(audioCtx, sessionAtStart) {
  if (sessionAtStart !== wasmSessionId || !isPlaying || activeEngine !== 'wasm') return;

  // Keep filling the queue until the scheduled audio covers the target lead. Sentences are queued
  // in order and any sentence that cannot be prepared yet ends the run, so nothing is skipped.
  let nextPos = getNextSentencePosition(currentPage, currentSentenceIdx);
  let scheduled = 0; // sentences this pass accounts for: queued now or already queued
  // One plan per pass: every sentence queued behind this one is split and led by the same
  // measurement, so the batch does not change shape halfway through.
  const plan = studioChunkPlan();
  while (nextPos) {
    // `lookahead` caps how many sentences may be prepared beyond the one playing, and `leadSeconds`
    // caps how much audio may sit ahead of the playhead. Both come from the measured real-time
    // factor: a device that cannot synthesize faster than it plays gets neither, so a skip never
    // leaves the reader queued behind sentences they are not hearing. On a fast device the lead
    // still fills the queue; on a slow one the worker only ever prepares what is being read.
    if (scheduled >= plan.lookahead) break;
    if (scheduled > 0 && wasmQueuedSeconds(audioCtx.currentTime, wasmScheduledEndTime) >= plan.leadSeconds) break;
    const schedKey = `${nextPos.page}:${nextPos.sentenceIdx}:${sessionAtStart}`;
    // Already queued by an earlier top-up. It holds its own slot at the end of wasmScheduledEndTime,
    // so skip over it and keep filling behind it: returning here stopped the top-up at the first
    // sentence it had queued last time and starved the lead the seconds target is supposed to hold.
    if (wasmScheduledChunks.has(schedKey)) {
      scheduled++;
      nextPos = getNextSentencePosition(nextPos.page, nextPos.sentenceIdx);
      continue;
    }
    // Pre-synthesize the next chunk in background while the current ones play
    const key = neuralCacheKey(nextPos.text);
    let nextSrc = audioPreloadCache.get(key)?.src;
    if (!nextSrc) {
      nextSrc = await getNeuralAudioSrc(nextPos.text, { priority: 'normal' }).catch(() => null);
    }
    if (!nextSrc || sessionAtStart !== wasmSessionId || !isPlaying) return;
    // A sentence is delivered clause by clause, and the slots after it belong to clauses that have
    // not arrived yet. Wait for all of them and queue the joined clip: jumping ahead would play the
    // sentence after this one in the middle of it, and stopping here would leave the queue at one
    // sentence no matter how much lead the reader has.
    const streamingNow = wasmClauseStreams.get(key);
    if (streamingNow && !streamingNow.mergedSrc) {
      nextSrc = await completeWasmSentenceSrc(nextSrc, nextPos.text, null).catch(() => null);
      if (!nextSrc || sessionAtStart !== wasmSessionId || !isPlaying) return;
    }
    if (wasmScheduledChunks.has(schedKey)) return;

    const nextEntry = synthPcmCache.get(nextSrc);
    const nextPcm = nextEntry ? (nextEntry.pcmData || nextEntry) : null;
    const nextRate = (nextEntry && nextEntry.sampleRate) || modelSampleRate;
    if (!nextPcm) return;

    // 1. Match Native Model Sample Rate: AudioContext.createBuffer(1, pcmData.length, rate)
    const nextBuffer = createWasmAudioBuffer(audioCtx, nextPcm, nextRate);

    // 2. The next chunk was synthesized at the reading speed too: play it at real-time.
    const nextSource = audioCtx.createBufferSource();
    nextSource.buffer = nextBuffer;
    nextSource.playbackRate.value = 1;
    nextSource.connect(wasmGainNode || audioCtx.destination);

    // 4. Smooth Buffer Scheduling: schedule back-to-back on AudioContext.currentTime at exact sample boundary
    const schedStart = Math.max(audioCtx.currentTime + 0.01, wasmScheduledEndTime);
    wasmActiveSourceNodes.add(nextSource);
    nextSource.start(schedStart);

    wasmScheduledEndTime = schedStart + nextBuffer.duration;
    wasmScheduledChunks.set(schedKey, { startTime: schedStart, duration: nextBuffer.duration });

    nextSource.onended = () => {
      wasmActiveSourceNodes.delete(nextSource);
      cancelWordAnimation();
      if (sessionAtStart !== wasmSessionId || !isPlaying) return;
      currentSentenceIdx++;
      playCurrentSentence();
    };

    scheduled++;
    nextPos = getNextSentencePosition(nextPos.page, nextPos.sentenceIdx);
  }
}

// Plays the remaining clauses of a streamed Studio sentence back to back. Chunk 0 is already
// scheduled by the caller; each later clause lands where the previous one ends, and the final
// clause carries the advance to the next sentence.
function scheduleWasmClauseStream(audioCtx, stream, opts) {
  const { sessionAtStart, standalone, firstStartTime, pushTimeline } = opts;
  let lastSource = null;

  const advance = () => {
    cancelWordAnimation();
    if (sessionAtStart !== wasmSessionId || standalone || !isPlaying) return;
    currentSentenceIdx++;
    playCurrentSentence();
  };

  const flush = () => {
    if (sessionAtStart !== wasmSessionId || activeEngine !== 'wasm') return;
    for (let i = stream.nextIndex || 1; i < stream.chunks.length; i++) {
      const chunk = stream.chunks[i];
      if (!chunk) break;
      stream.nextIndex = i + 1;
      if (!chunk.pcm || !chunk.pcm.length) {
        // Silence-only clause: nothing to schedule, but it can still be the one that ends the run.
        if (chunk.final && lastSource) lastSource.onended = advance;
        continue;
      }
      const audioBuffer = createWasmAudioBuffer(audioCtx, chunk.pcm, chunk.sampleRate);
      if (!audioBuffer) continue;
      const source = audioCtx.createBufferSource();
      source.buffer = audioBuffer;
      source.playbackRate.value = 1;
      source.connect(wasmGainNode || audioCtx.destination);
      const startAt = Math.max(audioCtx.currentTime + 0.005, wasmScheduledEndTime);
      wasmActiveSourceNodes.add(source);
      source.start(startAt);
      wasmScheduledEndTime = startAt + audioBuffer.duration;
      if (pushTimeline) {
        pushTimeline(chunk.text, audioBuffer.duration, Math.max(0, startAt - firstStartTime));
      }
      lastSource = source;
      if (chunk.final) {
        source.onended = () => {
          wasmActiveSourceNodes.delete(source);
          advance();
        };
      } else {
        source.onended = () => { wasmActiveSourceNodes.delete(source); };
      }
    }
  };

  stream.nextIndex = 1;
  stream.onChunk = flush;
  flush();
}

function stopAudio() {
  isPlaying = false;
  setUiIcon(mainPlayToggle, 'play');
  syncMediaSessionState(false);
  cancelAllSpeech();
  document.querySelectorAll('.word').forEach(el => el.classList.remove('active-word'));
  lastHighlightedWord = -1;
}

// --- CONTROLS HOOKS ---
mainPlayToggle.addEventListener('click', () => {
  if (isPlaying) stopAudio();
  else {
    if (activeEngine !== 'browser') unlockAudioForIOS();
    isPlaying = true;
    playCurrentSentence();
  }
});

function stepPage(delta) {
  const next = currentPage + delta;
  if (next < 0 || next >= bookPages.length) return;
  currentPage = next;
  currentSentenceIdx = 0;
  const wasPlaying = isPlaying;
  stopAudio();
  renderPage(currentPage);
  if (wasPlaying) { isPlaying = true; playCurrentSentence(); }
}

prevPageBtn.addEventListener('click', () => stepPage(-1));
nextPageBtn.addEventListener('click', () => stepPage(1));

speedCycleBtn.addEventListener('click', () => {
  let nextIdx = (speedSteps.indexOf(playbackSpeed) + 1) % speedSteps.length;
  playbackSpeed = speedSteps[nextIdx];
  speedCycleBtn.textContent = `${playbackSpeed.toFixed(1)}x`;
  if (isPlaying) {
    if (activeEngine === 'browser' || activeEngine === 'wasm') {
      // Studio has to re-synthesize at the new speed: retiming a scheduled buffer would shift
      // its pitch, and the pre-scheduled chunks behind it are already at the old tempo.
      cancelAllSpeech();
      playCurrentSentence();
    } else {
      audioElement.playbackRate = playbackSpeed;
    }
  }
  updateDockProgress(); // total & elapsed are expressed at the current speed
});

// --- FLOATING DOCK: TIME, SCRUBBER, SKIP & VOLUME ---
// Marginalia narrates chunked text pages rather than a single audio file, so the dock
// derives its clock from the document itself: ~400 ms per spoken word at 1.0x
// (≈150 words/min, adjusted by the chosen playback speed).
const MS_PER_WORD = 400;
const progressScrubber = document.getElementById('progressScrubber');
const volumeToggleBtn = document.getElementById('volumeToggleBtn');
const volumePop = document.getElementById('volumePop');
const volumeSlider = document.getElementById('volumeSlider');
const skipBackBtn = document.getElementById('skipBackBtn');
const skipFwdBtn = document.getElementById('skipFwdBtn');

let isScrubbing = false;
let docWordStats = null; // { pages, totalWords, wordsBeforePage[] } — recomputed when bookPages changes

function countWordsInItem(item) {
  if (!item) return 0;
  if (typeof item === 'string') {
    const t = item.trim();
    return t ? t.split(/\s+/).length : 0;
  }
  if (item.type === 'image' && item.caption) {
    const c = item.caption.trim();
    return c ? c.split(/\s+/).length : 0;
  }
  return 0;
}

function getDocWordStats() {
  if (docWordStats && docWordStats.pages === bookPages) return docWordStats;
  const wordsBeforePage = [];
  let totalWords = 0;
  (bookPages || []).forEach((items, pageIdx) => {
    wordsBeforePage[pageIdx] = totalWords;
    (items || []).forEach((item) => { totalWords += countWordsInItem(item); });
  });
  docWordStats = { pages: bookPages, wordsBeforePage, totalWords };
  return docWordStats;
}

// Words spoken before the given sentence on the given page.
function wordsAtPosition(page, sIdx) {
  const items = (bookPages && bookPages[page]) || [];
  let words = getDocWordStats().wordsBeforePage[page] || 0;
  for (let i = 0; i < sIdx && i < items.length; i++) words += countWordsInItem(items[i]);
  return words;
}

function formatDockTime(ms) {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${m}:${s < 10 ? '0' : ''}${s}`;
}

function getDocElapsedMs() {
  let ms = wordsAtPosition(currentPage, currentSentenceIdx) * MS_PER_WORD / playbackSpeed;
  // While a sentence is being read, interpolate its progress for a smooth clock.
  if (isPlaying && sentenceSpeechStartTime && estimatedSentenceDurationMs > 0) {
    const frac = Math.min(1, (performance.now() - sentenceSpeechStartTime) / estimatedSentenceDurationMs);
    const currentWords = countWordsInItem((bookPages[currentPage] || [])[currentSentenceIdx]);
    ms += frac * currentWords * MS_PER_WORD / playbackSpeed;
  }
  return ms;
}

function getDocTotalMs() {
  return getDocWordStats().totalWords * MS_PER_WORD / playbackSpeed;
}

// Refreshes the dock: elapsed (left, tappable to jump), total (right) and the scrubber.
// Looks elements up at call time so renderPage can safely call this at any point.
function updateDockProgress() {
  const elapsedEl = document.getElementById('openJumpModalBtn'); // the dock's elapsed-time button
  const totalEl = document.getElementById('totalTimeText');
  const scrubber = document.getElementById('progressScrubber');
  const total = getDocTotalMs();
  const elapsed = getDocElapsedMs();
  if (elapsedEl) elapsedEl.textContent = formatDockTime(elapsed);
  if (totalEl) totalEl.textContent = formatDockTime(total);
  if (scrubber && !isScrubbing) {
    scrubber.value = total > 0 ? Math.round(Math.min(1, elapsed / total) * 1000) : 0;
  }
}

// Jump narration to a fraction of the document (used by the scrubber).
function seekToFraction(frac) {
  if (!bookPages || bookPages.length === 0) return;
  const clamped = Math.min(1, Math.max(0, frac));
  const targetWords = clamped * getDocWordStats().totalWords;
  const before = getDocWordStats().wordsBeforePage;

  let page = 0;
  while (page < bookPages.length - 1 && before[page + 1] != null && before[page + 1] <= targetWords) page++;

  const items = bookPages[page] || [];
  let acc = before[page] || 0;
  let sIdx = 0;
  while (sIdx < items.length) {
    const w = countWordsInItem(items[sIdx]);
    if (acc + w > targetWords) break;
    acc += w;
    sIdx++;
  }
  if (sIdx >= items.length) sIdx = Math.max(0, items.length - 1);

  const wasPlaying = isPlaying;
  stopAudio();
  currentPage = page;
  currentSentenceIdx = sIdx;
  renderPage(currentPage);
  if (wasPlaying) { isPlaying = true; playCurrentSentence(); }
}

// Skip ±N seconds of narration at the current speed (≈N seconds of speech).
function skipBySeconds(seconds) {
  if (!bookPages || bookPages.length === 0) return;
  if (currentPage < 0) currentPage = 0;
  if (currentPage >= bookPages.length) currentPage = bookPages.length - 1;
  document.querySelectorAll('.word.active-word').forEach(el => el.classList.remove('active-word'));
  if (typeof lastHighlightedWord !== 'undefined') lastHighlightedWord = -1;
  try { cancelWordAnimation(); } catch (e) {}
  let wordsToMove = Math.abs(seconds) * 1000 * playbackSpeed / MS_PER_WORD;
  let page = currentPage;
  let sIdx = currentSentenceIdx;
  let guard = 0;

  if (seconds > 0) {
    while (wordsToMove > 0 && guard++ < 100000) {
      const items = bookPages[page] || [];
      if (sIdx < items.length) {
        wordsToMove -= countWordsInItem(items[sIdx]);
        sIdx++;
        if (wordsToMove <= 0) {
          if (sIdx >= items.length) {
            if (page < bookPages.length - 1) { page++; sIdx = 0; }
            else sIdx = Math.max(0, items.length - 1);
          }
          break;
        }
      } else if (page < bookPages.length - 1) {
        page++;
        sIdx = 0;
      } else {
        break;
      }
    }
  } else {
    while (wordsToMove > 0 && guard++ < 100000 && (page > 0 || sIdx > 0)) {
      if (sIdx > 0) {
        sIdx--;
      } else {
        page--;
        sIdx = Math.max(0, (bookPages[page] || []).length - 1);
      }
      wordsToMove -= countWordsInItem((bookPages[page] || [])[sIdx]);
    }
  }

  // Never land past the last sentence of the page (forward skips can run off the
  // end of the document while words remain to be consumed).
  const pageItems = bookPages[page] || [];
  if (sIdx >= pageItems.length) sIdx = Math.max(0, pageItems.length - 1);

  const wasPlaying = isPlaying;
  stopAudio();
  currentPage = page;
  currentSentenceIdx = sIdx;
  renderPage(currentPage);
  if (wasPlaying) { isPlaying = true; playCurrentSentence(); }
}

// Scrubber: preview the time while dragging, seek on release.
progressScrubber.addEventListener('input', () => {
  isScrubbing = true;
  const frac = Number(progressScrubber.value) / 1000;
  const elapsedEl = document.getElementById('openJumpModalBtn');
  if (elapsedEl) elapsedEl.textContent = formatDockTime(frac * getDocTotalMs());
});

progressScrubber.addEventListener('change', () => {
  const frac = Number(progressScrubber.value) / 1000;
  isScrubbing = false;
  seekToFraction(frac);
});

skipBackBtn.addEventListener('click', () => skipBySeconds(-15));
skipFwdBtn.addEventListener('click', () => skipBySeconds(15));

// Volume popup above the dock.
volumeToggleBtn.addEventListener('click', () => {
  volumePop.style.display = volumePop.style.display === 'block' ? 'none' : 'block';
});

volumeSlider.addEventListener('input', () => {
  playbackVolume = Math.min(1, Math.max(0, Number(volumeSlider.value) / 100));
  localStorage.setItem('marginalia_volume', String(playbackVolume));
  audioElement.volume = playbackVolume;
  if (typeof wasmGainNode !== 'undefined' && wasmGainNode && wasmGainNode.gain) {
    wasmGainNode.gain.value = playbackVolume;
  }
  setUiIcon(volumeToggleBtn, playbackVolume === 0 ? 'mute' : 'volume');
});

// The clock advances during playback; background tabs throttle timers, so 1s is plenty.
setInterval(() => {
  if (isPlaying && !isScrubbing) updateDockProgress();
}, 1000);

// --- SLEEP TIMER ---
// Stops narration after a set number of minutes or at the end of the current chapter.
// Minute timers are also checked at every sentence boundary, because background tabs can
// throttle timers to once a minute and a sleep timer must still fire on time.
const sleepTimerBtn = document.getElementById('sleepTimerBtn');
const sleepTimerModal = document.getElementById('sleepTimerModal');
const sleepTimerStatus = document.getElementById('sleepTimerStatus');

let sleepTimerMode = 'off';            // 'off' | 'minutes' | 'chapter'
let sleepTimerEndsAt = 0;              // epoch ms when a minute timer expires
let sleepTimerMinutesActive = null;    // chosen minutes, for the modal's active state
let sleepTimerChapterEnd = Infinity;   // pageIndex at which a chapter timer stops playback
let sleepTimerIntervalId = null;

function formatClock(ms) {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function updateSleepTimerUI() {
  if (sleepTimerMode === 'minutes') {
    const left = formatClock(sleepTimerEndsAt - Date.now());
    setUiIcon(sleepTimerBtn, 'moon', left);
    sleepTimerBtn.classList.add('active');
    sleepTimerStatus.textContent = `Timer running — playback stops in ${left}.`;
  } else if (sleepTimerMode === 'chapter') {
    setUiIcon(sleepTimerBtn, 'moon', 'Ch.');
    sleepTimerBtn.classList.add('active');
    sleepTimerStatus.textContent = 'Timer running — playback stops at the end of the current chapter.';
  } else {
    setUiIcon(sleepTimerBtn, 'moon');
    sleepTimerBtn.classList.remove('active');
    sleepTimerStatus.textContent = 'No sleep timer set.';
  }

  document.querySelectorAll('.sleep-option').forEach(btn => {
    const active =
      (sleepTimerMode === 'minutes' && btn.dataset.minutes && Number(btn.dataset.minutes) === sleepTimerMinutesActive) ||
      (sleepTimerMode === 'chapter' && btn.dataset.mode === 'chapter') ||
      (sleepTimerMode === 'off' && btn.dataset.mode === 'off');
    btn.classList.toggle('active', Boolean(active));
  });
}

function clearSleepTimer() {
  if (sleepTimerIntervalId) { clearInterval(sleepTimerIntervalId); sleepTimerIntervalId = null; }
  sleepTimerMode = 'off';
  sleepTimerEndsAt = 0;
  sleepTimerMinutesActive = null;
  sleepTimerChapterEnd = Infinity;
  updateSleepTimerUI();
}

function sleepTimerExpired() {
  return sleepTimerMode === 'minutes' && Date.now() >= sleepTimerEndsAt;
}

// Both the countdown interval and the sentence-boundary check watch this timer, so a boundary that
// lands on the same tick used to stop playback and announce it twice.
let sleepTimerFiring = false;

function fireSleepTimerEnd() {
  if (sleepTimerFiring) return;
  sleepTimerFiring = true;
  try {
    const wasChapter = sleepTimerMode === 'chapter';
    clearSleepTimer();
    stopAudio();
    showToast(wasChapter
      ? '🌙 End of chapter reached — playback stopped.'
      : '🌙 Sleep timer finished — playback stopped.');
  } finally {
    sleepTimerFiring = false;
  }
}

function startMinuteSleepTimer(minutes) {
  clearSleepTimer();
  sleepTimerMode = 'minutes';
  sleepTimerMinutesActive = minutes;
  sleepTimerEndsAt = Date.now() + minutes * 60 * 1000;
  sleepTimerIntervalId = setInterval(() => {
    if (sleepTimerExpired()) fireSleepTimerEnd();   // clears its own interval
    else updateSleepTimerUI();
  }, 1000);
  updateSleepTimerUI();
  showToast(`🌙 Sleep timer set for ${minutes} minutes.`);
}

function startChapterSleepTimer() {
  clearSleepTimer();
  sleepTimerMode = 'chapter';
  // The chapter ends where the next chapter begins (or at the end of the book)
  const ch = getCurrentChapter();
  const idx = bookChapters.indexOf(ch);
  sleepTimerChapterEnd = (idx >= 0 && idx < bookChapters.length - 1)
    ? bookChapters[idx + 1].pageIndex
    : Infinity;
  updateSleepTimerUI();
  showToast('🌙 Sleep timer set: playback stops at the end of this chapter.');
}

window.addEventListener('focus', () => {
  if (sleepTimerMode !== 'off') {
    if (sleepTimerExpired()) fireSleepTimerEnd();
    else updateSleepTimerUI();
  }
});

sleepTimerBtn.addEventListener('click', () => {
  updateSleepTimerUI();
  sleepTimerModal.style.display = 'flex';
});

document.querySelectorAll('.sleep-option').forEach(btn => {
  btn.addEventListener('click', () => {
    if (btn.dataset.mode === 'off') {
      clearSleepTimer();
      showToast('Sleep timer cancelled.');
    } else if (btn.dataset.mode === 'chapter') {
      startChapterSleepTimer();
    } else {
      const minutes = Number(btn.dataset.minutes);
      if (Number.isFinite(minutes) && minutes > 0) startMinuteSleepTimer(minutes);
    }
  });
});

// --- ACTION PREFLIGHT & DAILY CAPS ---
// A long summary or a chapter export can spend real money. The reader sees an estimate before the
// action starts and can set a daily ceiling; the same gate runs on automatic cloud playback so a
// nearly-empty balance is named instead of turning into a stream of provider failures.
const ACTION_CAPS_KEY = 'marginalia_action_caps';
const ACTION_QUOTA_KEY = 'marginalia_quota_cache';
const ACTION_USAGE_PREFIX = 'marginalia_action_usage_';
const ACTION_CAP_DEFAULTS = { aiOpsPerDay: 0, audioCharsPerDay: 0 };
const MS_PER_WORD_ESTIMATE = 400;

function normalizeActionCaps(value) {
  const source = value && typeof value === 'object' ? value : {};
  const clamp = (n, max) => {
    const parsed = Number(n);
    if (!Number.isFinite(parsed) || parsed <= 0) return 0;
    return Math.min(max, Math.floor(parsed));
  };
  return {
    aiOpsPerDay: clamp(source.aiOpsPerDay, 1000),
    audioCharsPerDay: clamp(source.audioCharsPerDay, 5000000)
  };
}

function readActionCaps() {
  try {
    return normalizeActionCaps(JSON.parse(localStorage.getItem(ACTION_CAPS_KEY) || '{}'));
  } catch {
    return { ...ACTION_CAP_DEFAULTS };
  }
}

function saveActionCaps(caps) {
  const normalized = normalizeActionCaps(caps);
  try { localStorage.setItem(ACTION_CAPS_KEY, JSON.stringify(normalized)); } catch { }
  return normalized;
}

function actionUsageDayKey(now = Date.now()) {
  const d = new Date(now);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function readActionUsage(now = Date.now()) {
  const key = ACTION_USAGE_PREFIX + actionUsageDayKey(now);
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || '{}');
    return {
      aiOps: Math.max(0, Number(parsed.aiOps) || 0),
      audioChars: Math.max(0, Number(parsed.audioChars) || 0)
    };
  } catch {
    return { aiOps: 0, audioChars: 0 };
  }
}

function recordActionUsage(kind, amount, now = Date.now()) {
  const add = Math.max(0, Math.floor(Number(amount) || 0));
  if (!add) return readActionUsage(now);
  const usage = readActionUsage(now);
  if (kind === 'ai') usage.aiOps += add;
  else if (kind === 'audio') usage.audioChars += add;
  try {
    localStorage.setItem(ACTION_USAGE_PREFIX + actionUsageDayKey(now), JSON.stringify(usage));
  } catch { }
  try { renderActionCapUsage(); } catch { }
  return usage;
}

function readRememberedQuota(kind) {
  try {
    const raw = JSON.parse(localStorage.getItem(ACTION_QUOTA_KEY) || '{}');
    return raw && typeof raw[kind] === 'number' ? raw[kind] : null;
  } catch {
    return null;
  }
}

function rememberQuota(kind, value) {
  if (value === null || value === undefined || value === '') return;
  const n = Number(value);
  if (!Number.isFinite(n)) return;
  try {
    let cache = {};
    try { cache = JSON.parse(localStorage.getItem(ACTION_QUOTA_KEY) || '{}') || {}; } catch { cache = {}; }
    cache[kind] = Math.max(0, Math.floor(n));
    localStorage.setItem(ACTION_QUOTA_KEY, JSON.stringify(cache));
  } catch { }
}

function estimateAiAction(chars = 0) {
  const length = Math.max(0, Number(chars) || 0);
  return {
    kind: 'ai',
    ops: 1,
    characters: length,
    seconds: Math.max(3, Math.min(90, Math.ceil(length / 900)))
  };
}

function estimateAudioAction(text = '', speed = 1) {
  const value = String(text || '');
  const words = (value.trim().match(/\S+/g) || []).length;
  const rate = Number(speed) > 0 ? Number(speed) : 1;
  return {
    kind: 'audio',
    characters: value.length,
    words,
    seconds: Math.ceil((words * MS_PER_WORD_ESTIMATE) / 1000 / rate)
  };
}

function estimateAudioExportAction(sentences, cachedIndexes) {
  const list = Array.isArray(sentences) ? sentences : [];
  const cached = cachedIndexes instanceof Set ? cachedIndexes : new Set(Array.isArray(cachedIndexes) ? cachedIndexes : []);
  const billable = list.filter((_sentence, index) => !cached.has(index));
  return {
    ...estimateAudioAction(billable.join(' '), 1),
    uncachedSentences: billable.length,
    cachedSentences: list.length - billable.length
  };
}

function formatActionDuration(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  if (total < 60) return `${Math.max(1, total)}s`;
  const minutes = Math.round(total / 60);
  if (minutes < 60) return `~${minutes} min`;
  return `~${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

function checkActionBudget(input) {
  const { kind, estimate, caps, usage, remaining, funded = true } = input || {};
  const normalizedCaps = normalizeActionCaps(caps);
  const used = usage && typeof usage === 'object' ? usage : { aiOps: 0, audioChars: 0 };
  const required = kind === 'audio'
    ? Math.max(0, Math.floor(Number(estimate && estimate.characters) || 0))
    : Math.max(0, Math.floor(Number(estimate && estimate.ops) || 0));
  const already = kind === 'audio'
    ? Math.max(0, Number(used.audioChars) || 0)
    : Math.max(0, Number(used.aiOps) || 0);
  const cap = kind === 'audio' ? normalizedCaps.audioCharsPerDay : normalizedCaps.aiOpsPerDay;

  if (cap > 0 && already + required > cap) {
    return {
      ok: false,
      reason: 'cap',
      required,
      already,
      cap,
      message: kind === 'audio'
        ? `This would pass today's ${cap.toLocaleString()}-character audio cap. Raise it in Options or wait until tomorrow.`
        : `This would pass today's ${cap.toLocaleString()}-action AI cap. Raise it in Options or wait until tomorrow.`
    };
  }

  if (funded && remaining !== null && remaining !== undefined && Number.isFinite(Number(remaining)) && Number(remaining) < required) {
    return {
      ok: false,
      reason: 'low-balance',
      required,
      already,
      cap,
      remaining: Math.max(0, Number(remaining) || 0),
      message: kind === 'audio'
        ? `Not enough neural voice characters left for this (${Math.max(0, Number(remaining) || 0).toLocaleString()} available). Add a refill, use a personal key, or switch to Studio on-device voice.`
        : `Not enough AI credits left for this (${Math.max(0, Number(remaining) || 0).toLocaleString()} available). Add a refill, use a personal key, or upgrade.`
    };
  }

  return { ok: true, required, already, cap, remaining: remaining === undefined ? null : remaining };
}

function actionBudgetGate(kind, estimate, options = {}) {
  const funded = options.funded !== false;
  const remaining = options.remaining !== undefined
    ? options.remaining
    : readRememberedQuota(kind === 'audio' ? 'audio' : 'ai');
  return checkActionBudget({
    kind,
    estimate,
    caps: readActionCaps(),
    usage: readActionUsage(),
    remaining,
    funded
  });
}

function renderActionCapUsage() {
  const el = document.getElementById('actionCapUsage');
  if (!el) return;
  const usage = readActionUsage();
  el.textContent = `Today: ${usage.aiOps.toLocaleString()} AI action${usage.aiOps === 1 ? '' : 's'} · ${usage.audioChars.toLocaleString()} audio characters`;
}

// --- OFFLINE LIBRARY SEARCH INDEX ---
// Books, annotations, bookmarks and saved summaries are flattened into search_index. The index is
// derived data: a signature over the source rows says when it is stale, so a search never returns a
// deleted book or a note edited on another day without rebuilding first.
const SEARCH_INDEX_META_KEY = '__library_meta__';
const SEARCH_INDEX_SCHEMA = 1;
const SEARCH_MAX_RESULTS = 100;
const LIBRARY_SEARCH_MAX_RESULTS = 60;

function librarySearchTextForItem(item) {
  if (!item) return '';
  if (typeof item === 'string') return item;
  if (item.type === 'image') return item.caption || '';
  return item.text || item.caption || '';
}

function libraryPageText(page) {
  return (Array.isArray(page) ? page : [])
    .map(librarySearchTextForItem)
    .filter((text) => text && text.trim())
    .join(' ');
}

function buildLibrarySearchEntries(sources) {
  const { books = [], annotations = [], bookmarks = [], summaries = [] } = sources || {};
  const entries = [];
  for (const book of books) {
    if (!book || typeof book.title !== 'string') continue;
    const pages = Array.isArray(book.pages) ? book.pages : [];
    const bookKey = book.id === undefined || book.id === null ? book.title : book.id;
    pages.forEach((page, pageIdx) => {
      const text = libraryPageText(page);
      if (!text.trim()) return;
      entries.push({
        key: `book:${bookKey}:${pageIdx}`,
        type: 'book',
        bookId: book.id === undefined ? null : book.id,
        bookTitle: book.title,
        title: book.title,
        page: pageIdx,
        sentenceIdx: 0,
        text,
        searchText: text.toLowerCase(),
        updatedAt: Number(book.updatedAt) || 0
      });
    });
  }

  for (const ann of annotations) {
    if (!ann || typeof ann.bookTitle !== 'string') continue;
    const text = [ann.quoteText, ann.noteText].filter(Boolean).join(' ');
    if (!text.trim()) continue;
    entries.push({
      key: `annotation:${ann.id === undefined ? `${ann.bookTitle}:${ann.page}:${ann.sentenceIdx}` : ann.id}`,
      type: 'annotation',
      id: ann.id === undefined ? null : ann.id,
      bookTitle: ann.bookTitle,
      title: ann.noteText || ann.quoteText || ann.bookTitle,
      page: Number(ann.page) || 0,
      sentenceIdx: Number(ann.sentenceIdx) || 0,
      text,
      searchText: text.toLowerCase(),
      updatedAt: Number(ann.updatedAt) || Number(ann.createdAt) || 0
    });
  }

  for (const mark of bookmarks) {
    if (!mark || typeof mark.bookTitle !== 'string') continue;
    const text = String(mark.snippet || '');
    if (!text.trim()) continue;
    entries.push({
      key: `bookmark:${mark.id === undefined ? `${mark.bookTitle}:${mark.page}:${mark.sentenceIdx}` : mark.id}`,
      type: 'bookmark',
      id: mark.id === undefined ? null : mark.id,
      bookTitle: mark.bookTitle,
      title: text,
      page: Number(mark.page) || 0,
      sentenceIdx: Number(mark.sentenceIdx) || 0,
      text,
      searchText: text.toLowerCase(),
      updatedAt: Number(mark.updatedAt) || Number(mark.createdAt) || 0
    });
  }

  for (const summary of summaries) {
    if (!summary || typeof summary.bookTitle !== 'string' || typeof summary.text !== 'string') continue;
    const text = summary.text;
    if (!text.trim()) continue;
    entries.push({
      key: `summary:${summary.key}`,
      type: 'summary',
      summaryKey: summary.key,
      bookTitle: summary.bookTitle,
      title: summary.label || 'Saved summary',
      page: 0,
      sentenceIdx: 0,
      text,
      searchText: text.toLowerCase(),
      updatedAt: Number(summary.updatedAt) || Number(summary.createdAt) || 0
    });
  }

  entries.sort((a, b) => a.key.localeCompare(b.key));
  return entries;
}

function librarySearchSignature(sources) {
  const { books = [], annotations = [], bookmarks = [], summaries = [] } = sources || {};
  const parts = [];
  for (const book of books) {
    if (!book || typeof book.title !== 'string') continue;
    const pageCount = Array.isArray(book.pages) ? book.pages.length : 0;
    parts.push(`b:${book.id === undefined ? book.title : book.id}:${Number(book.updatedAt) || 0}:${pageCount}:${book.title.length}`);
  }
  for (const ann of annotations) {
    if (!ann) continue;
    parts.push(`a:${ann.id === undefined ? `${ann.bookTitle}:${ann.page}:${ann.sentenceIdx}` : ann.id}:${Number(ann.updatedAt) || Number(ann.createdAt) || 0}:${String(ann.quoteText || '').length + String(ann.noteText || '').length}`);
  }
  for (const mark of bookmarks) {
    if (!mark) continue;
    parts.push(`m:${mark.id === undefined ? `${mark.bookTitle}:${mark.page}:${mark.sentenceIdx}` : mark.id}:${Number(mark.updatedAt) || Number(mark.createdAt) || 0}:${String(mark.snippet || '').length}`);
  }
  for (const summary of summaries) {
    if (!summary) continue;
    parts.push(`s:${summary.key}:${Number(summary.updatedAt) || Number(summary.createdAt) || 0}:${String(summary.text || '').length}`);
  }
  parts.sort();
  let hash = 2166136261;
  for (const part of parts) {
    for (let i = 0; i < part.length; i++) {
      hash ^= part.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    hash ^= 0x1f;
    hash = Math.imul(hash, 16777619);
  }
  return `${parts.length}:${(hash >>> 0).toString(16)}`;
}

function libraryIndexIsStale(meta, signature) {
  if (!meta || meta.key !== SEARCH_INDEX_META_KEY) return true;
  if (Number(meta.schema) !== SEARCH_INDEX_SCHEMA) return true;
  return String(meta.signature || '') !== String(signature || '');
}

async function readLibraryIndexEntries() {
  return withIdbStore('search_index', 'readonly', (store, _tx, resolve) => {
    const req = store.getAll();
    req.onsuccess = () => resolve((req.result || []).filter((entry) => entry && entry.key !== SEARCH_INDEX_META_KEY));
    req.onerror = () => resolve([]);
  }, []);
}

async function ensureLibrarySearchIndex(options = {}) {
  const force = Boolean(options.force);
  const [books, annotations, bookmarks, allSummaries] = await Promise.all([
    getAllBooksFromShelf(),
    getAnnotationsFromDB(null),
    getBookmarksFromDB(),
    withIdbStore('summaries', 'readonly', (store, _tx, resolve) => {
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => resolve([]);
    }, [])
  ]);
  const summaries = (allSummaries || []).filter((summary) => recordOwnerId(summary) === activeSyncOwnerId);
  const signature = librarySearchSignature({ books, annotations, bookmarks, summaries });
  const existingEntries = force ? [] : await readLibraryIndexEntries();
  const meta = existingEntries.length
    ? await withIdbStore('search_index', 'readonly', (store, _tx, resolve) => {
      const req = store.get(SEARCH_INDEX_META_KEY);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    }, null)
    : null;

  if (!force && existingEntries.length && !libraryIndexIsStale(meta, signature)) {
    return { entries: existingEntries, rebuilt: false, signature, indexedAt: Number(meta && meta.builtAt) || 0 };
  }

  const entries = buildLibrarySearchEntries({ books, annotations, bookmarks, summaries });
  const builtAt = Date.now();
  await withIdbStore('search_index', 'readwrite', (store, tx, resolve) => {
    store.clear();
    for (const entry of entries) store.put(entry);
    store.put({
      key: SEARCH_INDEX_META_KEY,
      schema: SEARCH_INDEX_SCHEMA,
      signature,
      count: entries.length,
      builtAt
    });
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => resolve(false);
    tx.onabort = () => resolve(false);
  }, false);
  return { entries, rebuilt: true, signature, indexedAt: builtAt };
}

async function invalidateLibrarySearchIndex() {
  await withIdbStore('search_index', 'readwrite', (store, tx, resolve) => {
    store.delete(SEARCH_INDEX_META_KEY);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => resolve(false);
  }, false);
}

function searchSnippetFor(text, query, radius = 70) {
  const source = String(text || '');
  const q = String(query || '').trim().toLowerCase();
  const at = q ? source.toLowerCase().indexOf(q) : -1;
  if (at === -1) return source.length > radius * 2 ? `${source.slice(0, radius * 2)}…` : source;
  const start = Math.max(0, at - radius);
  const end = Math.min(source.length, at + q.length + radius);
  return `${start > 0 ? '…' : ''}${source.slice(start, end)}${end < source.length ? '…' : ''}`;
}

function scoreLibrarySearchEntry(entry, tokens, phrase, now = Date.now()) {
  const text = String(entry.searchText || entry.text || '').toLowerCase();
  const title = String(entry.title || entry.bookTitle || '').toLowerCase();
  let score = 0;
  if (phrase && text.includes(phrase)) score += 26;
  if (phrase && title.includes(phrase)) score += 34;
  for (const token of tokens) {
    let hits = 0;
    let at = text.indexOf(token);
    while (at !== -1 && hits < 8) { hits += 1; at = text.indexOf(token, at + token.length); }
    score += hits * 2;
    if (title.includes(token)) score += 9;
  }
  const typeWeight = { annotation: 15, summary: 14, bookmark: 8, book: 1 };
  score += typeWeight[entry.type] || 0;
  const updatedAt = Number(entry.updatedAt) || 0;
  if (updatedAt > 0) {
    const ageDays = Math.max(0, (now - updatedAt) / 86400000);
    score += Math.max(0, 2.5 - ageDays / 45);
  }
  return score;
}

function searchLibraryEntries(entries, query, options) {
  const opts = options || {};
  const phrase = String(query || '').trim().toLowerCase();
  const tokens = phrase.split(/\s+/).filter(Boolean);
  if (!tokens.length) return [];
  const limit = Math.max(1, Math.min(LIBRARY_SEARCH_MAX_RESULTS, Number(opts.limit) || LIBRARY_SEARCH_MAX_RESULTS));
  const now = Number(opts.now) || Date.now();
  const results = [];
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!entry || entry.key === SEARCH_INDEX_META_KEY) continue;
    const text = String(entry.searchText || entry.text || '').toLowerCase();
    if (!tokens.every((token) => text.includes(token))) continue;
    results.push({
      entry,
      score: scoreLibrarySearchEntry(entry, tokens, phrase, now),
      snippet: searchSnippetFor(entry.text, phrase)
    });
  }
  results.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if ((Number(b.entry.updatedAt) || 0) !== (Number(a.entry.updatedAt) || 0)) {
      return (Number(b.entry.updatedAt) || 0) - (Number(a.entry.updatedAt) || 0);
    }
    return String(a.entry.title || '').localeCompare(String(b.entry.title || ''));
  });
  return results.slice(0, limit);
}

async function searchLibrary(query) {
  const index = await ensureLibrarySearchIndex();
  return {
    results: searchLibraryEntries(index.entries, query),
    rebuilt: index.rebuilt,
    indexedAt: index.indexedAt,
    count: index.entries.length
  };
}

// The account comes first so two readers summarizing the same book and mode keep separate rows.
function savedSummaryKey(bookTitle, mode, ownerId) {
  return `${String(ownerId || 'local')}::${bookTitle}::${mode || 'summary'}`;
}

async function saveSummaryToDB({ bookTitle, mode, label, text, createdAt }) {
  if (!bookTitle || !text) return false;
  const key = savedSummaryKey(bookTitle, mode, activeSyncOwnerId);
  const now = Number(createdAt) || Date.now();
  const ok = await withIdbStore('summaries', 'readwrite', (store, tx, resolve) => {
    store.put({
      key,
      bookTitle,
      mode: mode || 'summary',
      label: label || 'Summary',
      text,
      ownerId: activeSyncOwnerId,
      createdAt: now,
      updatedAt: now
    });
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => resolve(false);
    tx.onabort = () => resolve(false);
  }, false);
  if (ok) invalidateLibrarySearchIndex().catch(() => { });
  return ok;
}

async function getSavedSummary(key) {
  if (!key) return null;
  return withIdbStore('summaries', 'readonly', (store, _tx, resolve) => {
    const req = store.get(key);
    req.onsuccess = () => {
      const saved = req.result || null;
      resolve(saved && recordOwnerId(saved) === activeSyncOwnerId ? saved : null);
    };
    req.onerror = () => resolve(null);
  }, null);
}

// --- IN-BOOK SEARCH + LIBRARY COMMAND PALETTE ---
const searchModal = document.getElementById('searchModal');
const openSearchBtn = document.getElementById('openSearchBtn');
const searchInput = document.getElementById('searchInput');
const searchStatus = document.getElementById('searchStatus');
const searchResultsList = document.getElementById('searchResultsList');
const searchDocTab = document.getElementById('searchDocTab');
const searchLibraryTab = document.getElementById('searchLibraryTab');

let searchDebounceTimer = null;
let searchFlashTimer = null;
let searchMode = 'document';
let librarySearchToken = 0;

function getChapterTitleForPage(pageIdx) {
  if (!bookChapters || bookChapters.length === 0) return '';
  return getCurrentChapter(pageIdx).title || '';
}

function flashSearchHit(sentenceIdx) {
  const el = document.getElementById(`sent-${sentenceIdx}`);
  if (!el) return;
  el.classList.add('search-hit');
  if (searchFlashTimer) clearTimeout(searchFlashTimer);
  searchFlashTimer = setTimeout(() => el.classList.remove('search-hit'), 2800);
}

function jumpToSearchMatch(m) {
  const items = bookPages[m.page];
  if (!items) return;
  stopAudio();
  currentPage = m.page;
  currentSentenceIdx = Math.min(m.sentence, Math.max(0, items.length - 1));
  closeModalById('searchModal');
  renderPage(currentPage);   // re-centres and highlights the matched sentence
  flashSearchHit(currentSentenceIdx);
}

// Pure function (no DOM access) so it can be tested on its own: case-insensitive matches of
// `query` across the book's pages. One result per sentence; image blocks are searched by caption.
function findSearchMatches(pages, query, maxResults = SEARCH_MAX_RESULTS) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [];
  const matches = [];
  for (let p = 0; p < pages.length && matches.length < maxResults; p++) {
    const items = pages[p] || [];
    for (let s = 0; s < items.length && matches.length < maxResults; s++) {
      const item = items[s];
      const text = typeof item === 'string' ? item : (item && item.type === 'image' ? item.caption : '');
      if (!text) continue;
      const at = text.toLowerCase().indexOf(q);
      if (at === -1) continue;
      const start = Math.max(0, at - 32);
      const end = Math.min(text.length, at + q.length + 48);
      matches.push({
        page: p,
        sentence: s,
        before: (start > 0 ? '…' : '') + text.slice(start, at),
        match: text.slice(at, at + q.length),
        after: text.slice(at + q.length, end) + (end < text.length ? '…' : '')
      });
    }
  }
  return matches;
}

function renderDocumentSearchResults(query) {
  const q = String(query || '').trim();
  searchResultsList.innerHTML = '';

  if (!q) {
    searchStatus.textContent = `Type to search "${currentDocName}".`;
    return;
  }

  const matches = findSearchMatches(bookPages, q);
  if (matches.length === 0) {
    searchStatus.textContent = `No matches for "${q}" in this document. Try Whole library.`;
    return;
  }

  searchStatus.textContent = `${matches.length}${matches.length >= SEARCH_MAX_RESULTS ? '+' : ''} match${matches.length === 1 ? '' : 'es'} — tap to jump.`;

  matches.forEach(m => {
    const card = document.createElement('div');
    card.className = 'shelf-card search-result-item';
    const chapterTitle = getChapterTitleForPage(m.page);
    card.innerHTML = `
      <div class="shelf-card-info">
        <span class="shelf-card-title">Page ${m.page + 1}${chapterTitle ? ` · ${escapeHtml(chapterTitle)}` : ''}</span>
        <span class="shelf-card-sub search-result-snippet">${escapeHtml(m.before)}<mark>${escapeHtml(m.match)}</mark>${escapeHtml(m.after)}</span>
      </div>
      <div class="shelf-action-group">
        <span style="font-size:0.8rem; color:var(--accent); font-weight:600;">Jump →</span>
      </div>
    `;
    card.addEventListener('click', () => jumpToSearchMatch(m));
    searchResultsList.appendChild(card);
  });
}

function highlightSearchText(text, query) {
  const q = String(query || '').trim();
  const source = String(text || '');
  if (!q) return escapeHtml(source);
  const at = source.toLowerCase().indexOf(q.toLowerCase());
  if (at === -1) return escapeHtml(source);
  return escapeHtml(source.slice(0, at)) + '<mark>' + escapeHtml(source.slice(at, at + q.length)) + '</mark>' + escapeHtml(source.slice(at + q.length));
}

const LIBRARY_COMMANDS = [
  { id: 'shelf', label: 'Open My Shelf', hint: 'Browse and resume saved books', run: () => showShelfModal('shelf') },
  { id: 'import', label: 'Open a document', hint: 'Import EPUB, PDF, DOCX, text or markdown', run: () => openImportModal() },
  { id: 'bookmarks', label: 'Open Bookmarks', hint: 'Jump to saved passages', run: () => showBookmarksModal() },
  { id: 'annotations', label: 'Open Margin Notes & Highlights', hint: 'Review notes from this library', run: () => showAnnotationsModal() },
  { id: 'study', label: 'Export Study Kit', hint: 'Markdown and Anki cards from notes', run: () => showStudyKitModal() },
  { id: 'drill', label: 'Start Audio Drill', hint: 'Active recall from your notes', run: () => openAudioDrillModal() },
  { id: 'summary', label: 'Generate a summary', hint: 'Summarize the current section or document', run: () => summarizeBtn.click() },
  { id: 'companion', label: 'Open Reading Companion', hint: 'Explain, question and discuss the current passage', run: () => openCompanionDrawer() },
  { id: 'jump', label: 'Jump to a page or chapter', hint: 'Navigate the open document', run: () => openJumpModal() },
  { id: 'options', label: 'Open Reading Options', hint: 'Voice, typography, caps and custom keys', run: () => openOptionsModal() }
];

function libraryCommandMatches(query) {
  const q = String(query || '').replace(/^>/, '').trim().toLowerCase();
  return LIBRARY_COMMANDS.filter((command) => {
    if (!q) return true;
    return `${command.label} ${command.hint}`.toLowerCase().includes(q);
  });
}

function appendLibraryCommandCard(command) {
  const card = document.createElement('div');
  card.className = 'shelf-card search-result-item command-result';
  card.innerHTML = `
    <div class="shelf-card-info">
      <span class="library-result-type">Command</span>
      <span class="shelf-card-title">${escapeHtml(command.label)}</span>
      <span class="shelf-card-sub">${escapeHtml(command.hint)}</span>
    </div>
    <div class="shelf-action-group"><span style="font-size:0.8rem; color:var(--accent); font-weight:600;">Run →</span></div>
  `;
  card.addEventListener('click', () => {
    closeModalById('searchModal');
    command.run();
  });
  searchResultsList.appendChild(card);
}

function renderLibraryCommands(query) {
  const matches = libraryCommandMatches(query);
  searchResultsList.innerHTML = '';
  searchStatus.textContent = matches.length
    ? `${matches.length} command${matches.length === 1 ? '' : 's'} — type to search books, notes, bookmarks and summaries.`
    : 'No command matches. Type to search the whole library.';
  matches.forEach(appendLibraryCommandCard);
}

async function openLibrarySearchResult(result) {
  const entry = result && result.entry;
  if (!entry) return;
  const books = await getAllBooksFromShelf();
  const book = books.find((candidate) => candidate && candidate.title === entry.bookTitle);
  if (!book) {
    showToast('That book is no longer on this device. Open My Shelf to re-import it.');
    return;
  }

  closeModalById('searchModal');
  await openShelfBook(book);

  if (entry.type === 'summary') {
    const saved = await getSavedSummary(entry.summaryKey);
    if (!saved) {
      showToast('That saved summary is no longer on this device.');
      return;
    }
    presentSummaryText(saved.text, saved.label, saved.bookTitle);
    return;
  }

  const page = Math.max(0, Math.min(Number(entry.page) || 0, Math.max(0, bookPages.length - 1)));
  const items = bookPages[page] || [];
  currentPage = page;
  currentSentenceIdx = Math.max(0, Math.min(Number(entry.sentenceIdx) || 0, Math.max(0, items.length - 1)));
  renderPage(currentPage);
}

function buildLibraryResultCard(result, query) {
  const entry = result.entry;
  const card = document.createElement('div');
  card.className = 'shelf-card search-result-item library-result';
  const labels = { book: 'Book', annotation: 'Note', bookmark: 'Bookmark', summary: 'Summary' };
  const detail = entry.type === 'book'
    ? `Page ${entry.page + 1}`
    : entry.type === 'summary'
      ? 'Saved summary'
      : `Page ${entry.page + 1}`;
  card.innerHTML = `
    <div class="shelf-card-info">
      <span class="library-result-type">${labels[entry.type] || 'Result'}</span>
      <span class="shelf-card-title">${escapeHtml(entry.title || entry.bookTitle)}</span>
      <span class="shelf-card-sub">${escapeHtml(entry.bookTitle)} · ${escapeHtml(detail)}</span>
      <span class="shelf-card-sub library-result-snippet">${highlightSearchText(result.snippet, query)}</span>
    </div>
    <div class="shelf-action-group"><span style="font-size:0.8rem; color:var(--accent); font-weight:600;">Open →</span></div>
  `;
  card.addEventListener('click', () => openLibrarySearchResult(result));
  return card;
}

async function renderLibrarySearchResults(query) {
  if (typeof ensureSupabaseClient === 'function') await ensureSupabaseClient();
  const q = String(query || '').trim();
  const token = ++librarySearchToken;
  if (!q || q.startsWith('>')) {
    renderLibraryCommands(q);
    return;
  }

  const commandMatches = libraryCommandMatches(q);
  const commandLabel = `${commandMatches.length} command${commandMatches.length === 1 ? '' : 's'}`;
  searchResultsList.innerHTML = '';
  searchStatus.textContent = commandMatches.length
    ? `${commandLabel} · Searching books, notes, bookmarks and summaries…`
    : 'Searching books, notes, bookmarks and summaries…';
  commandMatches.forEach(appendLibraryCommandCard);
  try {
    const payload = await searchLibrary(q);
    if (token !== librarySearchToken || searchMode !== 'library') return;
    const parts = [];
    if (commandMatches.length) parts.push(commandLabel);
    if (payload.results.length) {
      parts.push(`${payload.results.length}${payload.results.length >= LIBRARY_SEARCH_MAX_RESULTS ? '+' : ''} result${payload.results.length === 1 ? '' : 's'} · ${payload.count} indexed passages`);
    } else {
      parts.push(`No library matches for "${q}"`);
    }
    searchStatus.textContent = parts.join(' · ');
    payload.results.forEach((result) => searchResultsList.appendChild(buildLibraryResultCard(result, q)));
  } catch (err) {
    if (token !== librarySearchToken) return;
    searchStatus.textContent = commandMatches.length
      ? `${commandLabel} · library search is unavailable right now.`
      : 'The library index could not be read. Try again.';
    console.warn('Library search failed:', err);
  }
}

function setSearchMode(mode) {
  searchMode = mode === 'library' ? 'library' : 'document';
  const library = searchMode === 'library';
  if (searchDocTab) {
    searchDocTab.classList.toggle('active', !library);
    searchDocTab.setAttribute('aria-selected', String(!library));
  }
  if (searchLibraryTab) {
    searchLibraryTab.classList.toggle('active', library);
    searchLibraryTab.setAttribute('aria-selected', String(library));
  }
  if (searchInput) {
    searchInput.placeholder = library
      ? 'Search books, notes, bookmarks, summaries…'
      : 'Search this document...';
  }
  if (searchResultsList) searchResultsList.innerHTML = '';
  renderSearchResults(searchInput ? searchInput.value : '');
}

function renderSearchResults(query) {
  if (searchMode === 'library') {
    renderLibrarySearchResults(query);
    return;
  }
  renderDocumentSearchResults(query);
}

function openSearchModal(mode = 'document') {
  searchModal.style.display = 'flex';
  if (searchInput) searchInput.value = '';
  setSearchMode(mode);
  setTimeout(() => searchInput && searchInput.focus(), 60);
}

if (openSearchBtn) openSearchBtn.addEventListener('click', () => openSearchModal('document'));
if (searchDocTab) searchDocTab.addEventListener('click', () => setSearchMode('document'));
if (searchLibraryTab) searchLibraryTab.addEventListener('click', () => setSearchMode('library'));

const navLibrarySearch = document.getElementById('navLibrarySearch');
if (navLibrarySearch) {
  navLibrarySearch.addEventListener('click', () => {
    closeDrawer();
    openSearchModal('library');
  });
}

if (searchInput) {
  searchInput.addEventListener('input', () => {
    if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
    searchDebounceTimer = setTimeout(() => renderSearchResults(searchInput.value), 180);
  });

  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const first = searchResultsList.querySelector('.search-result-item');
      if (first) first.click();
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const items = Array.from(searchResultsList.querySelectorAll('.search-result-item'));
      if (!items.length) return;
      e.preventDefault();
      const active = items.findIndex((item) => item.classList.contains('search-result-active'));
      let next = e.key === 'ArrowDown' ? active + 1 : active - 1;
      if (next < 0) next = items.length - 1;
      if (next >= items.length) next = 0;
      items.forEach((item, idx) => item.classList.toggle('search-result-active', idx === next));
      items[next].scrollIntoView({ block: 'nearest' });
    }
  });
}

// Esc closes the new modals; "/" opens document search and Cmd/Ctrl+K opens the library palette
// from anywhere, including while a field is focused.
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    return;
  }
  if ((e.metaKey || e.ctrlKey) && !e.altKey && String(e.key).toLowerCase() === 'k') {
    e.preventDefault();
    openSearchModal('library');
    return;
  }
  if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey &&
    !/^(input|textarea|select)$/i.test(e.target?.tagName || '')) {
    e.preventDefault();
    openSearchModal('document');
  }
});

// --- VOICES & ENGINES ---
const voicePresets = {
  browser: [],
  wasm: [
    { id: 'heart', name: 'Heart (Expressive Female · On-Device)' },
    { id: 'michael', name: 'Michael (Narrator Male · On-Device)' },
    { id: 'emma', name: 'Emma (British Academic · On-Device)' }
  ],
  elevenlabs: [
    { id: '21m00Tcm4TlvDq8ikWAM', name: 'Rachel (Calm & Natural)' },
    { id: 'AZnzlk1XvdvUeBnXmlld', name: 'Domi (Empathetic)' },
    { id: 'EXAVITQu4vr4xnSDxMaL', name: 'Bella (Expressive)' },
    { id: 'ErXwobaYiN019PkySvjV', name: 'Antoni (Well-rounded)' },
    { id: 'pNInz6obpgDQGcFmaJgB', name: 'Adam (Deep Baritone)' }
  ],
  openai: [
    { id: 'alloy', name: 'Alloy (Balanced)' },
    { id: 'echo', name: 'Echo (Warm)' },
    { id: 'fable', name: 'Fable (British Accent)' },
    { id: 'onyx', name: 'Onyx (Deep Authoritative)' },
    { id: 'nova', name: 'Nova (Energetic)' },
    { id: 'shimmer', name: 'Shimmer (Clear)' }
  ]
};

// Azure voices were removed: take its tab out of the page if the HTML still has one
document.querySelectorAll('.engine-tab[data-engine="azure"]').forEach(t => t.remove());

// Restore the engine tab from last visit (each engine remembers its own saved neural voice,
// so returning to the tab also returns to the reader's chosen voice)
const savedEngine = localStorage.getItem('marginalia_active_engine') || '';
if (savedEngine && voicePresets[savedEngine] && savedEngine !== activeEngine) {
  activeEngine = savedEngine;
  document.querySelectorAll('.engine-tab').forEach(t => t.classList.toggle('active', t.dataset.engine === savedEngine));
}
// No WebAssembly means the on-device neural engine cannot run at all: start on Basic Offline.
if (typeof WebAssembly === 'undefined') {
  activeEngine = 'browser';
  document.querySelectorAll('.engine-tab').forEach(t => t.classList.toggle('active', t.dataset.engine === 'browser'));
}

if (activeEngine === 'wasm' && typeof window !== 'undefined') {
  // A returning Studio reader already opted in, but don't start the model download on a passive
  // page load: wait for the first tap. By then the model is usually already cached.
  window.addEventListener('pointerdown', () => warmWasmTtsWorker(), { once: true });
}
renderStudioStats();

function populateVoices() {
  const prevChoice = voicePicker.value;
  voicePicker.innerHTML = '';

  if (activeEngine === 'browser') {
    const voices = browserSpeech.getVoices();
    if (!voices || voices.length === 0) {
      const opt = document.createElement('option');
      opt.value = "default";
      opt.textContent = "System Default Voice";
      voicePicker.appendChild(opt);
      activeVoiceBadge.textContent = "🎙️ System Default";
      return;
    }

    const userLang = (navigator.language || 'en').toLowerCase().split('-')[0];

    // Apple ships novelty + legacy robotic voices alongside the good ones. Hide them.
    const NOVELTY = new Set(['albert', 'bad news', 'bahh', 'bells', 'boing', 'bubbles', 'cellos', 'deranged',
      'good news', 'hysterical', 'jester', 'organ', 'pipe organ', 'superstar', 'trinoids', 'whisper', 'wobble',
      'zarvox', 'fred', 'junior', 'kathy', 'ralph', 'agnes', 'bruce', 'vicki', 'victoria', 'princess']);
    const baseName = v => v.name.replace(/\s*\(.*\)\s*$/, '').trim().toLowerCase();
    const quality = v => {
      const n = v.name.toLowerCase();
      if (/premium|siri/.test(n)) return 3;
      if (/enhanced|neural|natural/.test(n)) return 2;
      return 1;
    };

    let pool = voices.filter(v => !NOVELTY.has(baseName(v)));
    if (pool.length === 0) pool = voices.slice(); // never leave the list empty

    const indexed = pool.slice();
    indexed.sort((a, b) => {
      const aL = a.lang.toLowerCase();
      const bL = b.lang.toLowerCase();
      const aU = aL.startsWith(userLang);
      const bU = bL.startsWith(userLang);
      const aE = aL.startsWith('en');
      const bE = bL.startsWith('en');
      if (aU && !bU) return -1;
      if (!aU && bU) return 1;
      if (aE && !bE) return -1;
      if (!aE && bE) return 1;
      const qd = quality(b) - quality(a); // best-sounding first
      if (qd) return qd;
      return a.name.localeCompare(b.name);
    });

    const savedKey = localStorage.getItem('marginalia_browser_voice') || '';
    const keyOf = v => v.voiceURI || `${v.name}:::${v.lang}`;
    const wanted = [prevChoice, savedKey].find(k => k && k !== 'default' && indexed.some(v => keyOf(v) === k));
    const defVoice = wanted ? indexed.find(v => keyOf(v) === wanted) : indexed[0];

    indexed.forEach(v => {
      const opt = document.createElement('option');
      const vKey = keyOf(v);
      opt.value = vKey;
      opt.textContent = `${quality(v) >= 2 ? '★ ' : ''}${v.name} (${v.lang})`;
      if (defVoice && vKey === keyOf(defVoice)) opt.selected = true;
      voicePicker.appendChild(opt);
    });

    const selectedOption = voicePicker.options[voicePicker.selectedIndex];
    activeVoiceBadge.textContent = `🎙️ ${selectedOption ? selectedOption.text.split('(')[0].trim() : 'Native Voice'}`;
  } else {
    const list = voicePresets[activeEngine] || [];
    // Restore this reader's saved neural voice for the engine; falls back to the in-session
    // choice, then the first preset, so the list is never empty.
    const savedChoice = localStorage.getItem(`marginalia_neural_voice_${activeEngine}`) || '';
    const wanted = [prevChoice, savedChoice].find(k => k && list.some(item => item.id === k)) || (list[0] ? list[0].id : '');
    list.forEach(item => {
      const opt = document.createElement('option');
      opt.value = item.id;
      opt.textContent = item.name;
      if (item.id === wanted) opt.selected = true;
      voicePicker.appendChild(opt);
    });
    if (!voicePicker.value && list.length > 0) {
      voicePicker.selectedIndex = 0;
    }
    const selectedOption = voicePicker.options[voicePicker.selectedIndex];
    if (activeEngine === 'wasm') {
      activeVoiceBadge.textContent = `🎙️ ${selectedOption ? selectedOption.text.split('(')[0].trim() : 'Studio Voice'}`;
    } else {
      activeVoiceBadge.textContent = `⚡ ${selectedOption ? selectedOption.text : activeEngine}`;
    }
  }
}

if (typeof speechSynthesis !== 'undefined') {
  speechSynthesis.onvoiceschanged = populateVoices;
}
['touchstart', 'click'].forEach(evt => {
  document.body.addEventListener(evt, () => {
    if (voicePicker.children.length <= 1) populateVoices();
  }, { once: true });
});

voicePicker.addEventListener('change', () => {
  if (activeEngine === 'browser') {
    localStorage.setItem('marginalia_browser_voice', voicePicker.value);
  } else {
    // Neural voices are fixed presets, so the chosen one can be remembered exactly (per engine)
    localStorage.setItem(`marginalia_neural_voice_${activeEngine}`, voicePicker.value);
  }
  clearAudioCache();
  learnedCadenceMultiplier = cadenceByVoice.get(voiceCadenceKey()) || 1.0;
  const selectedOption = voicePicker.options[voicePicker.selectedIndex];
  const badgeIcon = (activeEngine === 'browser' || activeEngine === 'wasm') ? '🎙️' : '⚡';
  activeVoiceBadge.textContent = `${badgeIcon} ${selectedOption ? selectedOption.text.split('(')[0].trim() : 'Voice'}`;
  warmWasmTtsWorker(); // a different Studio voice carries its own embeddings: fetch them now
  renderStudioStats(); // the summary names the voice and speed the samples were taken at

  if (isPlaying) {
    stopAudio();
    if (activeEngine !== 'browser') unlockAudioForIOS();
    isPlaying = true;
    setTimeout(() => { playCurrentSentence(); }, 60);
  }
});

document.querySelectorAll('.engine-tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.engine-tab').forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
    activeEngine = tab.dataset.engine;
    localStorage.setItem('marginalia_active_engine', activeEngine); // return to this engine next visit
    clearAudioCache();
    learnedCadenceMultiplier = cadenceByVoice.get(voiceCadenceKey()) || 1.0;
    populateVoices();
    warmWasmTtsWorker({ ask: true }); // Studio was just chosen: load the model now, not on the first Play
    renderStudioStats();
    if (isPlaying) {
      stopAudio();
      if (activeEngine !== 'browser') unlockAudioForIOS();
      isPlaying = true;
      playCurrentSentence();
    }
  });
});

// --- AI VISION: EXPLAIN DIAGRAM ---
async function explainDiagram(imgSrc, captionText = "") {
  stopAudio();
  const customOpenAi = getByokKey('openai');
  const token = await getFreshAuthToken();

  if (!token && !customOpenAi) {
    showAuthAlert("Please sign in or enter your OpenAI key in Options to analyze diagrams.", "error");
    authModal.style.display = 'flex';
    return;
  }

  if (imgSrc.length > MAX_IMAGE_BASE64_CHARS) {
    showToast(FIGURE_TOO_LARGE_MSG);
    return;
  }

  preloadStatus.textContent = "Analyzing figure...";
  contentPane.innerHTML = `<div style="text-align:center; padding:3rem; color:var(--text-muted); font-style:italic;">Analyzing diagram with Vision AI...</div>`;

  try {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    if (customOpenAi) headers['x-custom-openai-key'] = customOpenAi;

    if (SUPABASE_PROJECT_URL && !SUPABASE_PROJECT_URL.includes("your-project")) {
      headers['x-supabase-url'] = SUPABASE_PROJECT_URL;
      headers['x-supabase-key'] = SUPABASE_ANON_KEY;
    }

    const res = await fetch('/api/describe-image', {
      method: 'POST',
      headers,
      body: JSON.stringify({ imageBase64: imgSrc })
    });

    const data = await res.json().catch(() => ({}));

    if (res.status === 401) {
      updateAuthBadge();
      authModal.style.display = 'flex';
      showAuthAlert(data.error || "Session authentication expired. Please sign in again.", "error");
      renderPage(currentPage);
      return;
    }

    if (res.status === 402 || data.trialExhausted) {
      // Vision AI is on the same two-bucket AI-ops model as /api/summarize.
      openPaywall();
      renderPage(currentPage);
      return;
    }

    if (res.status === 413) {
      // The figure is past the endpoint's 2 MB image cap. Put the reader back on the page they came
      // from and say why, instead of failing with the server's raw message.
      renderPage(currentPage);
      showToast(FIGURE_TOO_LARGE_MSG);
      return;
    }

    if (!res.ok) throw new Error(data.error || "Failed to analyze diagram.");

    if (!originalBookPages) {
      originalBookPages = bookPages;
      originalDocName = currentDocName;
      originalPage = currentPage;
    }

    const descSentences = splitIntoSentences(data.explanation);
    bookPages = [];
    for (let i = 0; i < descSentences.length; i += 3) {
      bookPages.push(descSentences.slice(i, i + 3));
    }

    currentDocName = `Figure Explanation: ${captionText || 'Diagram'}`;
    docTitle.textContent = currentDocName;
    summaryReturnSpan.style.display = 'inline-block';

    currentPage = 0;
    currentSentenceIdx = 0;
    renderPage(0);

    isPlaying = true;
    playCurrentSentence();

  } catch (err) {
    alert(err.message);
    renderPage(currentPage);
  } finally {
    preloadStatus.textContent = "Ready";
  }
}

// --- MULTIMODAL UTILITIES ---
function normalizeZipPath(basePath, relativePath) {
  const combined = basePath ? `${basePath}/${relativePath}` : relativePath;
  const parts = combined.replace(/\\/g, '/').split('/');
  const stack = [];
  for (const part of parts) {
    if (part === '.' || part === '') continue;
    if (part === '..') { if (stack.length > 0) stack.pop(); }
    else { stack.push(part); }
  }
  return stack.join('/');
}

function parseHtmlToBlocks(htmlString) {
  const doc = new DOMParser().parseFromString(htmlString, 'text/html');
  doc.querySelectorAll('script, style, head, nav, [role="doc-toc"]').forEach(el => el.remove());

  const blocks = [];
  if (!doc.body || doc.body.children.length === 0) {
    const rawText = (doc.body ? doc.body.textContent : doc.documentElement.textContent) || '';
    return splitIntoSentences(rawText);
  }

  const BLOCK_TAGS = new Set(['p', 'div', 'section', 'article', 'main', 'aside', 'header', 'footer', 'ul', 'ol', 'li', 'table', 'tbody', 'thead', 'tr', 'td', 'th', 'blockquote', 'figure', 'pre', 'dl', 'dt', 'dd', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr']);

  const pushText = (raw) => {
    const t = (raw || '').replace(/\s+/g, ' ').trim();
    if (t) splitIntoSentences(t).forEach(s => blocks.push(s));
  };

  const pushImage = (imgEl) => {
    const src = imgEl.getAttribute('src');
    if (!src || !src.startsWith('data:')) return;
    const fig = imgEl.closest ? imgEl.closest('figure') : null;
    const caption = imgEl.getAttribute('alt') || fig?.querySelector('figcaption')?.textContent || '';
    blocks.push({ type: 'image', src, caption: caption.trim() });
  };

  // Reads one inline-level element in document order: text becomes sentences, images become image blocks
  const readInline = (el) => {
    let buf = '';
    const flush = () => { pushText(buf); buf = ''; };
    const visit = (n) => {
      if (n.nodeType === 3) { buf += n.textContent; return; }
      if (n.nodeType !== 1) return;
      const tag = n.tagName.toLowerCase();
      if (tag === 'img' || tag === 'image') { flush(); pushImage(n); return; }
      if (tag === 'figcaption') return; // used as the image caption instead of being read twice
      if (tag === 'br') { buf += ' '; return; }
      n.childNodes.forEach(visit);
    };
    visit(el);
    flush();
  };

  // Wrapper elements (divs/sections around the real paragraphs) are walked into, not flattened
  const walk = (parent) => {
    Array.from(parent.children).forEach(el => {
      const tag = el.tagName.toLowerCase();
      const hasBlockChild = Array.from(el.children).some(c => BLOCK_TAGS.has(c.tagName.toLowerCase()));
      if (tag !== 'figure' && hasBlockChild) walk(el);
      else readInline(el);
    });
  };
  walk(doc.body);

  return blocks.length > 0 ? blocks : splitIntoSentences(doc.body.textContent || '');
}

// --- EPUB EXTRACTOR WITH TABLE OF CONTENTS ---
// Real-world EPUBs bend the packaging rules in ways that silently empty the reading order:
// hrefs that climb out of the OPF folder (../Text/...), namespace-prefixed manifest tags
// (<opf:item>), percent-encoded entry names, backslash-separated zip paths, and documents
// that are not UTF-8. So every path is resolved through a normalized index of the archive,
// every package document is tried before falling back to a filename scan, and each file is
// decoded with the charset it declares.

const EPUB_CONTENT_EXT = /\.(xhtml|html|htm|xht|xml|zhtml)$/i;

function safeDecodeURIComponent(value) {
  try { return decodeURIComponent(value); } catch (e) { return value; }
}

// Lower-cased, slash-normalized view of the archive so lookups survive case differences,
// backslash zip paths, and leading "./" segments.
function buildZipKeyIndex(allKeys) {
  const index = new Map();
  for (const key of allKeys) {
    const normalized = normalizeZipPath('', key.replace(/\\/g, '/')).toLowerCase();
    if (normalized && !index.has(normalized)) index.set(normalized, key);
  }
  return index;
}

function findZipKey(keyIndex, relativePath) {
  if (!relativePath) return null;
  return keyIndex.get(normalizeZipPath('', relativePath.replace(/\\/g, '/')).toLowerCase()) || null;
}

// Decodes a document using its UTF-16 BOM or declared charset, falling back to the
// UTF-8/latin1 heuristic used for plain text files.
function decodeEpubText(bytes) {
  if (bytes.length >= 2 && bytes[0] === 0xFF && bytes[1] === 0xFE) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes.length >= 2 && bytes[0] === 0xFE && bytes[1] === 0xFF) return new TextDecoder('utf-16be').decode(bytes);

  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 400));
  const declared = head.match(/encoding=["']([\w-]+)["']/i) || head.match(/charset=["']?([\w-]+)/i);
  if (declared && !/^utf-?8$/i.test(declared[1])) {
    try {
      const replacementCount = (s) => (s.match(/\uFFFD/g) || []).length;
      const asDeclared = new TextDecoder(declared[1]).decode(bytes);
      if (replacementCount(asDeclared) < replacementCount(new TextDecoder('utf-8').decode(bytes))) return repairMojibake(asDeclared);
    } catch (e) { /* unknown label — keep the UTF-8 reading */ }
  }
  return decodeTextRobustly(bytes);
}

// DRM-scraped chapters decode to binary noise: C0 control characters and replacement marks that
// never appear in real XHTML (CJK text included). A chapter whose decoded text is mostly this is
// encrypted, not empty - counting it as unreadable keeps DRM files from rendering walls of mojibake.
function garbageTextRatio(text) {
  if (!text) return 1;
  const bad = text.match(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFD]/g) || [];
  return bad.length / text.length;
}

async function parseEpubArchive(zip) {
  const allKeys = Object.keys(zip.files);
  const keyIndex = buildZipKeyIndex(allKeys);

  // Readium LCP files keep the container readable but AES-encrypt every chapter
  const hasLcpLicense = allKeys.some(k => /(^|\/)license\.lcpl$/i.test(k.replace(/\\/g, '/')));

  // 1. Find the package document(s): container.xml first, then anything ending in .opf
  const opfCandidates = [];
  const containerKey = allKeys.find(k => /(^|\/)container\.xml$/i.test(k.replace(/\\/g, '/')));
  if (containerKey) {
    const containerXml = decodeEpubText(await zip.files[containerKey].async('uint8array'));
    const m = containerXml.match(/full-path=["']([^"']+)["']/i);
    if (m) {
      const key = findZipKey(keyIndex, m[1].trim());
      if (key) opfCandidates.push(key);
    }
  }
  allKeys.forEach(k => { if (/\.opf$/i.test(k) && !opfCandidates.includes(k)) opfCandidates.push(k); });

  // 2. Reading order from the spine of the first package document that has a usable one,
  //    plus Table of Contents labels from EPUB 3 nav or EPUB 2 NCX when available.
  const spineFiles = [];
  const tocTitlesByKey = new Map();
  let packageBookTitle = '';

  const recordTocTitle = (baseDir, hrefRaw, titleRaw) => {
    if (!hrefRaw || !titleRaw) return;
    const cleanTitle = repairMojibake(String(titleRaw).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim());
    if (!cleanTitle) return;
    const hrefPath = safeDecodeURIComponent(hrefRaw.split('#')[0]);
    const key = findZipKey(keyIndex, normalizeZipPath(baseDir, hrefPath));
    if (key && !tocTitlesByFileOrFirst(tocTitlesByKey, key)) {
      tocTitlesByKey.set(key, cleanTitle);
    }
  };
  function tocTitlesByFileOrFirst(map, key) { return map.has(key); }

  const ncxKeys = [];
  const navKeys = [];

  for (const opfKey of opfCandidates) {
    const opfXml = decodeEpubText(await zip.files[opfKey].async('uint8array'));
    const opfDir = opfKey.includes('/') ? opfKey.substring(0, opfKey.lastIndexOf('/')) : '';
    const manifest = {};

    const dcTitleMatch = opfXml.match(/<(?:[\w-]+:)?title\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?title>/i);
    if (!packageBookTitle && dcTitleMatch) {
      packageBookTitle = repairMojibake(dcTitleMatch[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim());
    }

    const itemRegex = /<(?:[\w-]+:)?item\b[^>]*>/gi;
    let match;
    while ((match = itemRegex.exec(opfXml)) !== null) {
      const tag = match[0];
      const idMatch = tag.match(/\bid=["']([^"']+)["']/i);
      const hrefMatch = tag.match(/\bhref=["']([^"']+)["']/i);
      if (!idMatch || !hrefMatch) continue;
      // Resolves ../ climbs, ./ prefixes, and percent-encoding against the archive index
      const href = safeDecodeURIComponent(hrefMatch[1].split('#')[0]);
      const resolvedKey = findZipKey(keyIndex, normalizeZipPath(opfDir, href));
      manifest[idMatch[1]] = resolvedKey;
      if (resolvedKey) {
        if (/\bproperties=["'][^"']*\bnav\b[^"']*["']/i.test(tag)) navKeys.push(resolvedKey);
        if (/application\/x-dtbncx\+xml/i.test(tag) || /\.ncx$/i.test(resolvedKey)) ncxKeys.push(resolvedKey);
      }
    }

    const spineRegex = /<(?:[\w-]+:)?itemref\b[^>]*\bidref=["']([^"']+)["']/gi;
    while ((match = spineRegex.exec(opfXml)) !== null) {
      const key = manifest[match[1]];
      if (key && zip.files[key] && !zip.files[key].dir) spineFiles.push(key);
    }
    if (spineFiles.length > 0) break;
  }

  // Pick up any fallback .ncx file in the archive if not listed in manifest
  allKeys.forEach(k => { if (/\.ncx$/i.test(k) && !ncxKeys.includes(k)) ncxKeys.push(k); });

  for (const navKey of navKeys) {
    if (!zip.files[navKey] || zip.files[navKey].dir) continue;
    try {
      const navHtml = decodeEpubText(await zip.files[navKey].async('uint8array'));
      const navDir = navKey.includes('/') ? navKey.substring(0, navKey.lastIndexOf('/')) : '';
      const navDoc = new DOMParser().parseFromString(navHtml, 'text/html');
      const tocNav = Array.from(navDoc.querySelectorAll('nav')).find((n) => {
        const t = (n.getAttribute('epub:type') || n.getAttribute('type') || n.getAttribute('role') || '').toLowerCase();
        return t.includes('toc') || t.includes('doc-toc');
      }) || navDoc.querySelector('nav');
      if (tocNav) {
        tocNav.querySelectorAll('a[href]').forEach((a) => {
          recordTocTitle(navDir, a.getAttribute('href'), a.textContent);
        });
      }
    } catch { }
  }

  for (const ncxKey of ncxKeys) {
    if (!zip.files[ncxKey] || zip.files[ncxKey].dir) continue;
    try {
      const ncxXml = decodeEpubText(await zip.files[ncxKey].async('uint8array'));
      const ncxDir = ncxKey.includes('/') ? ncxKey.substring(0, ncxKey.lastIndexOf('/')) : '';
      const navPointRegex = /<(?:[\w-]+:)?navPoint\b[^>]*>[\s\S]*?<(?:[\w-]+:)?text\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?text>[\s\S]*?<(?:[\w-]+:)?content\b[^>]*\bsrc=["']([^"']+)["'][^>]*\/?>/gi;
      let m;
      while ((m = navPointRegex.exec(ncxXml)) !== null) {
        recordTocTitle(ncxDir, m[2], m[1]);
      }
    } catch { }
  }

  // 3. Candidate passes, in order: the spine, a filename scan that skips navigation pages,
  //    then a scan that keeps them. A pass only matters if it yields readable pages.
  const isNavigationDoc = (key) => {
    const base = key.replace(/\\/g, '/').split('/').pop();
    return /(^|[\/.\-_])(toc|nav|navdoc|navigation|contents)([\/.\-_]|$)/i.test(base);
  };
  const filenameScan = (includeNavigation) => allKeys
    .filter(key => EPUB_CONTENT_EXT.test(key) && (includeNavigation || !isNavigationDoc(key)))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));

  const passes = [spineFiles, filenameScan(false), filenameScan(true)];

  // 4. Turn a candidate list into pages, inlining each chapter's images as data URIs
  let sawImages = false;
  let sawEncryptedChapter = false;

  const buildPages = async (fileKeys) => {
    const chaptersList = [];
    const extractedPages = [];
    const perPage = 5;

    for (let fIdx = 0; fIdx < fileKeys.length; fIdx++) {
      const chapterKey = fileKeys[fIdx];
      if (!zip.files[chapterKey] || zip.files[chapterKey].dir) continue;

      const rawHtml = decodeEpubText(await zip.files[chapterKey].async('uint8array'));
      // Skip package bookkeeping (OPF/NCX/container) that the scan may have picked up
      if (/<(package|container|ncx)\b[^>]*(version=|unique-identifier|urn:oasis)/i.test(rawHtml.slice(0, 1500))) continue;
      // DRM-encrypted content decodes to noise; record it and move on
      if (garbageTextRatio(rawHtml) > 0.05) { sawEncryptedChapter = true; continue; }

      const chapterDir = chapterKey.includes('/') ? chapterKey.substring(0, chapterKey.lastIndexOf('/') + 1) : '';

      let chapTitle = tocTitlesByKey.get(chapterKey) || "";
      if (!chapTitle) {
        const headingMatch = rawHtml.match(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/i);
        const headTitleMatch = rawHtml.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
        if (headingMatch) {
          chapTitle = repairMojibake(headingMatch[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim());
        } else if (headTitleMatch) {
          const candidate = repairMojibake(headTitleMatch[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim());
          if (candidate && (!packageBookTitle || candidate.toLowerCase() !== packageBookTitle.toLowerCase() || fileKeys.length === 1)) {
            chapTitle = candidate;
          }
        }
      }
      if (!chapTitle || chapTitle.length < 2) {
        chapTitle = `Section ${fIdx + 1}`;
      }

      const doc = new DOMParser().parseFromString(rawHtml, 'text/html');
      const images = Array.from(doc.querySelectorAll('img, image'));

      for (const img of images) {
        const srcAttr = img.getAttribute('src') || img.getAttribute('xlink:href');
        if (!srcAttr || srcAttr.startsWith('data:') || srcAttr.startsWith('http')) continue;

        const resolved = findZipKey(keyIndex, normalizeZipPath(chapterDir, safeDecodeURIComponent(srcAttr.split('#')[0])));
        if (resolved && zip.files[resolved] && !zip.files[resolved].dir) {
          const ext = resolved.split('.').pop().toLowerCase();
          const mime = ext === 'png' ? 'image/png' : ext === 'svg' ? 'image/svg+xml' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
          const base64Data = await zip.files[resolved].async('base64');
          img.setAttribute('src', `data:${mime};base64,${base64Data}`);
        }
      }
      if (images.length > 0) sawImages = true;

      const chapterBlocks = parseHtmlToBlocks(doc.body ? doc.body.innerHTML : rawHtml);
      if (chapterBlocks.length === 0) continue;

      chaptersList.push({ title: chapTitle, pageIndex: extractedPages.length });
      for (let i = 0; i < chapterBlocks.length; i += perPage) {
        extractedPages.push(chapterBlocks.slice(i, i + perPage));
      }
    }

    return { pages: extractedPages, chapters: chaptersList, sawImages };
  };

  for (const candidates of passes) {
    if (!candidates || candidates.length === 0) continue;
    const built = await buildPages(candidates);
    if (built.pages.length > 0) return { pages: built.pages, chapters: built.chapters };
  }

  if (hasLcpLicense || sawEncryptedChapter) {
    throw new Error("This EPUB is DRM-protected, so its chapters can't be read here. Use an unlocked copy - for example, a file that is not an LCP or Adobe DRM download.");
  }
  if (sawImages) {
    throw new Error("This EPUB contains only images (likely a scanned book) with no readable text.");
  }

  throw new Error("No readable text found in EPUB. The book may be a scanned image-only file, DRM-protected, or missing its content files.");
}

// --- PDF ENGINE (ES module, loaded by index.html) ---
// pdf.js v4+ is distributed as an ES module, so index.html imports it in a module script and
// exposes it as window.pdfjsLib. Classic scripts run before that deferred module finishes, so wait
// for it instead of failing on a slow library load.
async function getPdfJs() {
  if (window.pdfjsLib) return window.pdfjsLib;
  if (window.__pdfjsReady) {
    const lib = await window.__pdfjsReady;
    if (lib) return lib;
  }
  return null;
}

// --- OCR FALLBACK FOR FLAT IMAGE SCANS ---
// A scanned PDF has no text layer, so extractPdfTexts comes back empty. Instead of refusing the
// file, render each page to an image and transcribe it with /api/ocr. Returns the same
// [{ pageNumber, text }] shape the normal branch builds its chapters from.
async function ocrScannedPdf(lib, uint8) {
  if (typeof window.renderPdfPages !== 'function') {
    throw new Error("This PDF has no digital text (it looks like a flat image scan) and the page renderer did not load. Check your connection and try again.");
  }

  const customOpenAi = getByokKey('openai');
  const token = await getFreshAuthToken();
  if (!token && !customOpenAi) {
    throw new Error("This PDF is a flat image scan, so AI is needed to read it. Sign in, or add your OpenAI key in Options, then try again.");
  }

  const images = await window.renderPdfPages(lib, uint8, (done, total) => {
    preloadStatus.textContent = `Preparing scan ${done}/${total}...`;
  });

  const pages = [];
  const skippedPageNote = (pageNumber) =>
    `Page ${pageNumber} could not be read because its scanned image is too large. The document continues below.`;

  // A dense page can render past the endpoint's 2 MB image cap at the default 1600px / 0.78. Re-render
  // just that page once at 1100px / 0.6, which measured at a quarter to a half of the bytes for a page
  // that is still legible: OpenAI's vision step rescales the short side to 768px anyway, so anything
  // wider is detail the model never sees. Returns '' when the retry cannot get under the cap.
  const fitScanPage = async ({ pageNumber, dataUrl }) => {
    if (dataUrl.length <= MAX_IMAGE_BASE64_CHARS) return dataUrl;
    preloadStatus.textContent = `Re-reading scan ${pageNumber}/${images.length}...`;
    try {
      const [small] = await window.renderPdfPages(lib, uint8, null, { maxWidth: 1100, quality: 0.6, onlyPage: pageNumber });
      const fits = small && small.dataUrl && small.dataUrl.length <= MAX_IMAGE_BASE64_CHARS;
      return fits ? small.dataUrl : '';
    } catch (e) {
      return '';
    }
  };

  for (let i = 0; i < images.length; i++) {
    preloadStatus.textContent = `Reading scan ${i + 1}/${images.length}...`;

    const dataUrl = await fitScanPage(images[i]);
    if (!dataUrl) {
      // Still too large after the retry: name the page and keep the rest of the scan.
      pages.push({ pageNumber: images[i].pageNumber, text: skippedPageNote(images[i].pageNumber) });
      continue;
    }

    const headers = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    if (customOpenAi) headers['x-custom-openai-key'] = customOpenAi;

    const res = await fetch('/api/ocr', {
      method: 'POST',
      headers,
      body: JSON.stringify({ imageBase64: dataUrl })
    });
    const data = await res.json().catch(() => ({}));

    if (res.status === 413) {
      // Backstop: the server cap and the one above should agree, but if they ever drift the scan still
      // keeps the pages it has and names the one that was refused.
      pages.push({ pageNumber: images[i].pageNumber, text: skippedPageNote(images[i].pageNumber) });
      continue;
    }
    if (res.status === 402) {
      // Out of free credits: show the Upgrade modal, keep the pages already read and say where it stopped.
      if (typeof openPaywall === 'function') openPaywall();
      const reason = data.error || 'AI credits ran out.';
      if (pages.length === 0) throw new Error(reason);
      pages.push({
        pageNumber: images.length + 1,
        text: `Reading stopped at page ${i + 1} of ${images.length}: ${reason}`
      });
      break;
    }
    if (!res.ok) throw new Error(data.error || `Could not read this scan (error ${res.status}).`);

    const text = (data.text || '').trim();
    if (text) pages.push({ pageNumber: images[i].pageNumber, text });
  }

  if (pages.length === 0) {
    throw new Error("No readable text was found on this scan. The pages may be blank, too blurry, or too faint to read.");
  }
  return pages;
}

// --- SECURE MULTI-FORMAT DOCUMENT DISPATCHER ---
async function processUploadedDocument(file) {
  const buffer = await file.arrayBuffer();
  const uint8 = new Uint8Array(buffer);

  const isZip = uint8.length > 4 && uint8[0] === 0x50 && uint8[1] === 0x4B && (uint8[2] === 0x03 || uint8[2] === 0x05);
  const isPdf = uint8.length > 4 && uint8[0] === 0x25 && uint8[1] === 0x50 && uint8[2] === 0x44 && uint8[3] === 0x46;
  const lowerName = (file.name || "").toLowerCase();

  if (isZip || lowerName.endsWith('.epub') || lowerName.endsWith('.docx')) {
    if (typeof JSZip === 'undefined') {
      await loadScriptOnce('https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js', 'sha384-+mbV2IY1Zk/X1p/nWllGySJSUN8uMs+gUAN10Or95UBH0fpj6GfKgPmgC5EXieXG');
    }
    const zip = await JSZip.loadAsync(buffer);

    if (zip.files['word/document.xml']) {
      if (typeof mammoth === 'undefined') {
        await loadScriptOnce('https://cdnjs.cloudflare.com/ajax/libs/mammoth/1.6.0/mammoth.browser.min.js', 'sha384-nFoSjZIoH3CCp8W639jJyQkuPHinJ2NHe7on1xvlUA7SuGfJAfvMldrsoAVm6ECz');
      }
      if (typeof mammoth === 'undefined') throw new Error("Word reader engine is still loading. Please try again.");
      const res = await mammoth.convertToHtml(
        { arrayBuffer: buffer },
        {
          convertImage: mammoth.images.imgElement(async (img) => {
            const b64 = await img.read("base64");
            return { src: `data:${img.contentType};base64,${b64}` };
          })
        }
      );
      const blocks = parseHtmlToBlocks(res.value || "");
      const pages = [];
      for (let i = 0; i < blocks.length; i += 5) pages.push(blocks.slice(i, i + 5));
      return { pages, chapters: [{ title: "Start of Document", pageIndex: 0 }] };
    }

    return await parseEpubArchive(zip);
  }

  if (isPdf || lowerName.endsWith('.pdf')) {
    const lib = await getPdfJs();
    if (!lib || typeof window.extractPdfTexts !== 'function') {
      throw new Error("The PDF engine could not be loaded. Check your connection and try again.");
    }

    let pageTexts = await window.extractPdfTexts(lib, uint8);
    if (pageTexts.length === 0) {
      // Flat image scan: no text layer at all, so read the pages as images instead.
      pageTexts = await ocrScannedPdf(lib, uint8);
    }
    const pages = [];
    const chapters = [];

    pageTexts.forEach(({ pageNumber, text }) => {
      const sents = splitIntoSentences(text);
      if (sents.length === 0) return;
      chapters.push({ title: `PDF Page ${pageNumber}`, pageIndex: pages.length });
      for (let s = 0; s < sents.length; s += 5) {
        pages.push(sents.slice(s, s + 5));
      }
    });

    if (pages.length === 0) throw new Error("No readable digital text found. This PDF may be a flat image scan.");
    return { pages, chapters };
  }

  if (lowerName.endsWith('.html') || lowerName.endsWith('.htm')) {
    const raw = decodeTextRobustly(uint8);
    const blocks = parseHtmlToBlocks(raw);
    const pages = [];
    for (let i = 0; i < blocks.length; i += 5) pages.push(blocks.slice(i, i + 5));
    return { pages, chapters: [{ title: "HTML Document", pageIndex: 0 }] };
  }

  let nonPrintable = 0;
  const sampleLen = Math.min(uint8.length, 1000);
  for (let i = 0; i < sampleLen; i++) {
    if (uint8[i] === 0 || (uint8[i] < 32 && uint8[i] !== 9 && uint8[i] !== 10 && uint8[i] !== 13)) {
      nonPrintable++;
    }
  }
  if (nonPrintable > 15) {
    throw new Error("Unable to read file: The file contains binary or DRM-protected data. Please ensure it is an unlocked EPUB, PDF, Word, or TXT file.");
  }

  const raw = decodeTextRobustly(uint8);
  const sents = splitIntoSentences(raw);
  if (sents.length === 0) throw new Error("Document is empty.");
  const pages = [];
  for (let i = 0; i < sents.length; i += 5) pages.push(sents.slice(i, i + 5));
  return { pages, chapters: [{ title: "Beginning", pageIndex: 0 }] };
}

// Freemium teaser: extract only page 1 for unauthenticated users
async function processUploadedDocumentFreemium(file) {
  const result = await processUploadedDocument(file);
  const firstPage = result.pages.length > 0 ? [result.pages[0]] : [];
  const firstChapter = result.chapters && result.chapters.length > 0
    ? [{ ...result.chapters[0], pageIndex: 0 }]
    : [{ title: "Beginning", pageIndex: 0 }];
  return { pages: firstPage, chapters: firstChapter };
}

function splitIntoSentences(text) {
  return MarginaliaText.splitIntoSentences(text);
}

// Decodes bytes explicitly as UTF-8, which is what EPUB, DOCX, HTML and text files are supposed to
// be. Only bytes that are not valid UTF-8 fall back to latin1, and text that still looks like a
// UTF-8 file mislabeled as windows-1252 is repaired here before the reader ever sees it.
function decodeTextRobustly(uint8) {
  return MarginaliaText.decodeTextRobustly(uint8);
}

// --- MOJIBAKE REPAIR ---
// A UTF-8 file that declares (or is guessed to be) windows-1252 shows every smart quote, dash and
// accent as noise: "donâ€™t" instead of "don’t", "Ã©" instead of "é". Repairing it happens in two
// layers: re-reading the bytes as UTF-8 when they round-trip cleanly, and otherwise a fixed table.

// Replacement table for damage a byte round-trip cannot undo. Three-character sequences must come
// first: a bare "â€" would otherwise swallow the prefix of "â€“" (en dash) and "â€”" (em dash).
// Right quotes lose their third byte because 0x9D is undefined in cp1252, hence the bare "â€".

// Delegates to the ES module in lib/text-utils.js (loaded before app.js). The module is the single
// source of truth and is imported directly by the tests; this wrapper keeps the existing call sites
// and the browser's global scope working.
function cleanMojibake(text) {
  return MarginaliaText.cleanMojibake(text);
}

// Rebuilds the bytes behind a wrong decode and reads them back as UTF-8, which repairs what a fixed
// table cannot cover ("Ã©" -> "é", "Â£" -> "£"). Falls back to the table when the text mixes
// encodings, so a genuine "Ã" or "Â" in the original is never destroyed.
function repairMojibake(text) {
  return MarginaliaText.repairMojibake(text);
}

// Documents imported before this fix were saved with mojibake already in their sentences, so the
// library repairs them again when one is reopened instead of asking the reader to re-import.
function repairSavedPages(pages) {
  return MarginaliaText.repairSavedPages(pages);
}

async function persistLoadedBook(signedIn, options = {}) {
  requestPersistentStorage();
  const ok = await saveBookToShelf(currentDocName, bookPages, bookChapters, options);
  if (!ok) {
    // A failed or partial save must not leave a dead entry on My Shelf.
    try { await deleteBookFromShelfByTitle(currentDocName); } catch (e) { }
    try { await deletePdfBinaryFromDB(currentDocName); } catch (e) { }
    showToast('Could not save that book to My Shelf.');
    return false;
  }
  if (signedIn) showFullAccessNotice();
  else showTeaserAccessNotice();
  return true;
}

// PRIMARY FILE IMPORT AND DOCUMENT LOADER
async function loadDocumentFile(file) {
  if (!file) return;
  const loadToken = ++documentLoadToken;

  stopAudio();
  currentDocName = file.name;
  docTitle.textContent = currentDocName;
  preloadStatus.textContent = "Opening...";
  contentPane.innerHTML = `<div style="text-align:center; padding:3rem; color:var(--text-muted); font-style:italic;">Processing "${escapeHtml(file.name)}"...</div>`;

  try {
    const signedIn = await isUserSignedIn();
    if (loadToken !== documentLoadToken) return; // a newer document load superseded this one
    const result = signedIn
      ? await processUploadedDocument(file)
      : await processUploadedDocumentFreemium(file);
    if (loadToken !== documentLoadToken) return;

    bookPages = result.pages;
    bookChapters = result.chapters || [{ title: "Beginning", pageIndex: 0 }];
    if (sleepTimerMode === 'chapter') clearSleepTimer(); // saved chapter boundary belongs to the old document

    currentPage = 0;
    currentSentenceIdx = 0;
    learnedCadenceMultiplier = cadenceByVoice.get(voiceCadenceKey()) || 1.0;
    preloadStatus.textContent = "Ready";

    const isPdfDoc = (file.name || '').toLowerCase().endsWith('.pdf') || file.type === 'application/pdf';
    let pdfBuf = null;
    if (isPdfDoc) {
      try {
        pdfBuf = await file.arrayBuffer();
        currentPdfBinary = pdfBuf;
        pageViewPdfDoc = null;
        if (pageViewToggleBtn) pageViewToggleBtn.style.display = 'inline-flex';
      } catch (e) {
        console.warn('Could not retain PDF binary for Page View:', e);
      }
    } else {
      currentPdfBinary = null;
      pageViewPdfDoc = null;
      if (pageViewToggleBtn) pageViewToggleBtn.style.display = 'none';
      closePageViewDrawer();
    }

    if (loadToken !== documentLoadToken) return;
    await refreshCurrentDocAnnotations();
    if (loadToken !== documentLoadToken) return;
    renderPage(0);
    await persistLoadedBook(signedIn, { originalPdf: pdfBuf });
    markDocumentRead();
  } catch (err) {
    preloadStatus.textContent = "Error";
    // Roll back any partially written shelf entry or orphaned PDF binary so My Shelf never
    // shows a dead, unopenable book after a failed or interrupted import.
    try { await deleteBookFromShelfByTitle(currentDocName); } catch (e) { }
    try { await deletePdfBinaryFromDB(currentDocName); } catch (e) { }
    alert(err.message);
    renderPage(currentPage);
  } finally {
    fileInput.value = '';
  }
}

async function importWebArticle(url) {
  if (!url || typeof url !== 'string') return;
  url = url.trim();
  if (!/^https?:\/\//i.test(url)) {
    alert('Please enter a valid HTTP or HTTPS article URL.');
    return;
  }

  stopAudio();
  preloadStatus.textContent = 'Fetching article...';
  contentPane.innerHTML = `<div style="text-align:center; padding:3rem; color:var(--text-muted); font-style:italic;">Extracting article from ${escapeHtml(url)}...</div>`;

  try {
    const res = await fetch('/api/extract-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url })
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Failed to extract article from URL.');
    }

    const title = data.title || 'Web Article';
    const contentText = data.contentText || '';
    if (!contentText.trim()) {
      throw new Error('No readable article text found at this URL.');
    }

    currentDocName = title;
    docTitle.textContent = currentDocName;

    const sents = splitIntoSentences(contentText);
    if (sents.length === 0) throw new Error('Document is empty.');

    const pages = [];
    for (let i = 0; i < sents.length; i += 5) {
      pages.push(sents.slice(i, i + 5));
    }
    bookPages = pages;
    bookChapters = [{ title: title, pageIndex: 0 }];
    if (sleepTimerMode === 'chapter') clearSleepTimer();

    currentPage = 0;
    currentSentenceIdx = 0;
    learnedCadenceMultiplier = cadenceByVoice.get(voiceCadenceKey()) || 1.0;
    preloadStatus.textContent = 'Ready';
    await refreshCurrentDocAnnotations();
    renderPage(0);

    const signedIn = await isUserSignedIn();
    await persistLoadedBook(signedIn);
    markDocumentRead();
  } catch (err) {
    preloadStatus.textContent = 'Error';
    alert(err.message);
    renderPage(currentPage);
  }
}

fileInput.addEventListener('change', async (event) => {
  const file = event.target.files && event.target.files[0];
  if (file) await loadDocumentFile(file);
});

// PWA SHARE TARGET HANDOFF
function readAndClearShareHandoff() {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(null);
    try {
      const openReq = indexedDB.open('MarginaliaShareHandoff', 1);
      openReq.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains('handoff')) {
          db.createObjectStore('handoff');
        }
      };
      openReq.onsuccess = (e) => {
        const db = e.target.result;
        const tx = db.transaction('handoff', 'readwrite');
        const store = tx.objectStore('handoff');
        const getReq = store.get('latest');
        getReq.onsuccess = () => {
          const result = getReq.result;
          store.delete('latest');
          tx.oncomplete = () => { db.close(); resolve(result); };
        };
        getReq.onerror = () => { db.close(); resolve(null); };
      };
      openReq.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function checkShareHandoff() {
  try {
    if (typeof window === 'undefined' || !window.location) return;
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.get('shared') !== '1') return;

    if (window.history && window.history.replaceState) {
      const cleanSearch = window.location.search
        .replace(/([?&])shared=1(&|$)/, '$1')
        .replace(/[?&]$/, '');
      const newUrl = window.location.pathname + (cleanSearch ? (cleanSearch.startsWith('?') ? cleanSearch : '?' + cleanSearch) : '');
      window.history.replaceState({}, '', newUrl || '/');
    }

    const handoff = await readAndClearShareHandoff();
    if (!handoff) return;

    if (handoff.file && handoff.file.buffer) {
      const file = new File([handoff.file.buffer], handoff.file.name || 'Shared Document', {
        type: handoff.file.type || 'application/octet-stream'
      });
      await loadDocumentFile(file);
    } else if (handoff.url) {
      await importWebArticle(handoff.url);
    } else if (handoff.text) {
      const rawUrlMatch = handoff.text.match(/https?:\/\/[^\s]+/i);
      if (rawUrlMatch) {
        await importWebArticle(rawUrlMatch[0]);
      } else {
        const blob = new Blob([handoff.text], { type: 'text/plain' });
        const file = new File([blob], (handoff.title || 'Shared Note') + '.txt', { type: 'text/plain' });
        await loadDocumentFile(file);
      }
    }
  } catch (err) {
    console.error('Failed to process shared handoff:', err);
  }
}

// STARTUP PREFERENCES RESTORATION
applyReaderPreferences({
  theme: localStorage.getItem('marginalia_theme') || 'parchment',
  font: localStorage.getItem('marginalia_font_face') || 'serif',
  fontSize: localStorage.getItem('marginalia_font_size') || '1.15rem',
  highlight: localStorage.getItem('marginalia_highlight_mode') || 'word',
  bionic: localStorage.getItem('marginalia_bionic_mode') || 'off',
  pacing: localStorage.getItem('marginalia_pacing_ruler') || 'off',
  smartCleanup: localStorage.getItem('marginalia_smart_pdf_cleanup') !== 'off',
  skipCode: localStorage.getItem('marginalia_skip_code_tables') || 'off',
  calibration: localStorage.getItem('marginalia_sync_calibration') || undefined
});

// Bottom dock: restore the saved volume and prime the time display.
volumeSlider.value = String(Math.round(playbackVolume * 100));
setUiIcon(volumeToggleBtn, playbackVolume === 0 ? 'mute' : 'volume');
audioElement.volume = playbackVolume;

initIndexedDB()
  .then(() => loadByokKeys().catch(() => {}))
  .then(() => refreshCurrentDocAnnotations().catch(() => {}))
  .catch(() => {})
  .finally(() => {
    renderPage(0);
    // Seed in the background so a slow IndexedDB open never delays the first page paint.
    seedSampleDocumentIfNeeded().then(() => renderContinueReading()).catch(() => {});
    checkShareHandoff();
    checkSharedStudyPack();
    captureReferralCode();
    redeemPendingReferral();
  });
populateVoices();
updateSleepTimerUI();
refreshProPriceLabels();
confirmCheckoutReturn();

// Background sync triggers: the device coming back online, and the page becoming visible again (a
// phone that slept through a reconnect never fires 'online'). Debounced so switching tabs does not
// hammer the API. Both reading positions and bookmarks catch up here.
let backgroundSyncTimer = null;
function scheduleBackgroundSync(delay = 0) {
  if (backgroundSyncTimer) return;
  backgroundSyncTimer = setTimeout(() => {
    backgroundSyncTimer = null;
    flushPendingProgress();
    syncAllCloudData();
  }, delay);
}
window.addEventListener('online', () => scheduleBackgroundSync());
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) scheduleBackgroundSync(5000);
});

// Pull the account's reading positions once the local shelf is readable. Deliberately not awaited:
// IndexedDB may never open, and sync is never allowed to hold up the first render. The flush runs
// after the pull so a position written offline last session reaches the cloud on this launch.
initIndexedDB().then(() => {
  // Defer cloud sync so it never blocks or appears in the first paint.
  setTimeout(() => {
    restoreProgressFromCloud().then(() => { flushPendingProgress(); });
    syncAllCloudData();
  }, 0);
  // Clips from an older Studio model can never be looked up again: drop them now rather than
  // leaving them to occupy the 100 MB cache until the LRU cap notices.
  pruneStaleStudioCache().catch(() => { });
});

// --- RETURN FROM PAYSTACK ---
// Checkout sends the buyer back to "/" with ?trxref=…&reference=…. The webhook is what grants the
// plan and it can land a second or two after the redirect, so confirm the payment arrived and then
// watch the profile until the upgrade appears, rather than dropping them on an unchanged page.
async function confirmCheckoutReturn() {
  if (typeof ensureSupabaseClient === 'function') await ensureSupabaseClient();
  if (!supabaseClient) return;
  const params = new URLSearchParams(window.location.search);
  const reference = params.get('reference') || params.get('trxref');
  if (!reference) return;

  // One announcement per payment: strip the params so a reload or a shared link cannot replay it
  history.replaceState(null, '', window.location.pathname + window.location.hash);

  const { data: { session } } = await supabaseClient.auth.getSession();
  if (!session?.user) {
    showToast('Payment received — sign in with the address you paid with to see your plan.');
    return;
  }

  showToast('Payment received — activating your plan…');

  // Poll rather than wait on the webhook: it is the thing that credits the account, and this is
  // only watching for the result.
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    const { data: profile } = await supabaseClient
      .from('profiles')
      .select('tier, pro_expires_at')
      .eq('id', session.user.id)
      .maybeSingle();
    if (profile && isProActiveClient(profile)) {
      const name = PRICING.pro.name;
      const until = new Date(profile.pro_expires_at)
        .toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
      showToast(`✅ Payment confirmed — you are on ${name} until ${until}.`);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
  showToast('Payment received. If your plan is not showing yet, refresh in a minute — your charge is safe.');
}

// Privacy-safe, opt-in client error reporting. The endpoint stores nothing; it only logs a minimal,
// non-identifying record to the platform logs. Opt out with localStorage 'marginalia_error_reporting' = '0'.
const ERROR_REPORTING_KEY = 'marginalia_error_reporting';
const reportedErrors = new Set();

function errorReportingEnabled() {
  try { return localStorage.getItem(ERROR_REPORTING_KEY) !== '0'; } catch (e) { return true; }
}

async function reportClientError(err) {
  if (!errorReportingEnabled()) return;
  const message = String(err && (err.message || err) || 'Unknown error').slice(0, 500);
  const key = message + '|' + String(err && err.stack || '').slice(0, 120);
  if (reportedErrors.has(key)) return;
  reportedErrors.add(key);
  try {
    await fetch('/api/report-error', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message,
        stack: String(err && err.stack || '').slice(0, 2000),
        path: window.location.pathname,
        version: 'marginalia'
      })
    });
  } catch (e) { /* reporting must never throw */ }
}

window.addEventListener('error', (e) => { reportClientError(e.error || e.message); });
window.addEventListener('unhandledrejection', (e) => { reportClientError(e.reason); });

// public/lib/sync-plan.js
//
// Pure sync-planning helpers: they decide which side of each key is newer and how rows map between
// the local record shape and the cloud row shape. None of them touch IndexedDB, the network or globals.
//
// app.js keeps thin wrappers with the same names that delegate here (loaded as a module before
// app.js), so existing call sites and the browser's global scope keep working. `collapseDuplicateAnnotations`
// stays in app.js because it purges rows from IndexedDB.

export function rowRemoteTime(row) {
  const at = Date.parse((row && (row.updated_at || row.created_at)) || '');
  return Number.isFinite(at) ? at : 0;
}

// The local clock of a record: an edit and a deletion are both "a change at this time".
export function recordTime(entry) {
  return Math.max(Number(entry && entry.updatedAt) || 0, Number(entry && entry.deletedAt) || 0);
}

// Same key plus same content means both devices already agree; a tombstone only agrees with another.
export function sameSyncFields(a, b, fields) {
  const aDeleted = Boolean(a && a.deletedAt);
  const bDeleted = Boolean(b && b.deletedAt);
  if (aDeleted || bDeleted) return aDeleted === bDeleted;
  return (Array.isArray(fields) ? fields : []).every(([name, fallback]) => (
    (a[name] || fallback) === (b[name] || fallback)
  ));
}

// Conflict copies belong to one device; the account already holds the version that won.
export function syncableRows(list) {
  return (Array.isArray(list) ? list : []).filter((row) => row && !row.conflictOf);
}

// Pure: decides which side of each key is newer. Local tombstones travel up, remote tombstones remove
// the local row, and a tie keeps the local copy so a device never silently discards its own edit.
export function planSync(entity, localList, remoteRows) {
  const localByKey = new Map();
  for (const row of syncableRows(localList)) {
    const key = entity.key(row);
    if (key) localByKey.set(key, row);
  }
  const remoteByKey = new Map();
  for (const row of Array.isArray(remoteRows) ? remoteRows : []) {
    const entry = entity.fromRow(row);
    const key = entity.key(entry);
    if (key) remoteByKey.set(key, entry);
  }

  const toLocal = [];
  const toRemote = [];
  const settled = [];
  const conflicts = [];
  const keys = new Set([...localByKey.keys(), ...remoteByKey.keys()]);
  for (const key of keys) {
    const local = localByKey.get(key);
    const remote = remoteByKey.get(key);
    if (!local) {
      if (remote && !remote.deletedAt) toLocal.push({ remote });
      continue;
    }
    if (!remote) {
      toRemote.push(local);
      continue;
    }
    if (sameSyncFields(local, remote, entity.fields)) {
      // Both sides agree. The caller records the reconciliation (and drops an agreed tombstone).
      settled.push({ id: local.id, at: remote.updatedAt, deleted: Boolean(local.deletedAt) });
      continue;
    }
    const localTime = recordTime(local);
    const remoteTime = remote.updatedAt;
    const syncedAt = Number(local.lastSyncedAt) || 0;
    if (localTime <= syncedAt && remoteTime <= syncedAt) continue;
    if (localTime > syncedAt && remoteTime > syncedAt) {
      conflicts.push({ key, local, remote });
    }
    if (remoteTime > localTime) {
      if (remote.deletedAt) toLocal.push({ removeId: local.id });
      else toLocal.push({ remote, localId: local.id });
    } else {
      toRemote.push(local);
    }
  }
  return { toLocal, toRemote, settled, conflicts };
}

// Pure: a sync that failed after the copy was kept sees the same conflict again next time, so one
// copy per lost version is enough.
export function hasSameConflictCopy(existingCopies, copy, fields) {
  if (!copy || !copy.conflictOf) return false;
  return (Array.isArray(existingCopies) ? existingCopies : []).some((existing) => (
    existing && existing.conflictOf === copy.conflictOf && sameSyncFields(existing, copy, fields)
  ));
}

export function annotationFromCloudRow(row) {
  if (!row || typeof row.book_title !== 'string') return null;
  const updatedAt = rowRemoteTime(row);
  const deletedAt = Date.parse((row.deleted_at || '')) || 0;
  const createdAt = Date.parse((row.created_at || '')) || updatedAt || Date.now();
  return {
    bookTitle: row.book_title,
    page: Math.max(0, Math.floor(Number(row.page) || 0)),
    sentenceIdx: Math.max(0, Math.floor(Number(row.sentence_idx) || 0)),
    quoteText: row.text || '',
    noteText: row.note_text || '',
    color: row.color || 'amber',
    createdAt,
    updatedAt: updatedAt || Date.now(),
    deletedAt,
    lastSyncedAt: updatedAt || 0
  };
}

// A note is identified by where it sits in the book, never by its current content.
export function annotationKey(ann) {
  if (!ann || typeof ann.bookTitle !== 'string') return '';
  return [
    ann.bookTitle,
    Math.max(0, Math.floor(Number(ann.page) || 0)),
    Math.max(0, Math.floor(Number(ann.sentenceIdx) || 0))
  ].join('\u0000');
}

// Pure: both devices edited a note since the last reconciliation, so the newer side wins. The side
// that loses becomes a copy that stays on this device, so an edit is never dropped silently. A losing
// deletion has no text to show and is not copied.
export function annotationConflictCopy(local, remote) {
  if (!local || !remote) return null;
  if (annotationKey(local) !== annotationKey(remote)) return null;
  const localTime = recordTime(local);
  const remoteTime = Math.max(Number(remote.updatedAt) || 0, Number(remote.deletedAt) || 0);
  if (!localTime || !remoteTime) return null;
  const remoteWins = remoteTime > localTime;
  const kept = remoteWins ? local : remote;
  if (kept.deletedAt) return null;
  const now = Date.now();
  return {
    bookTitle: kept.bookTitle,
    page: Math.max(0, Math.floor(Number(kept.page) || 0)),
    sentenceIdx: Math.max(0, Math.floor(Number(kept.sentenceIdx) || 0)),
    quoteText: kept.quoteText || '',
    noteText: kept.noteText || '',
    color: kept.color || 'amber',
    createdAt: Number(kept.createdAt) || now,
    updatedAt: now,
    deletedAt: 0,
    lastSyncedAt: now,
    conflictOf: annotationKey(local),
    conflictFrom: remoteWins ? 'device' : 'account',
    conflictAt: now
  };
}

// Identity is the location now, so keep the row that carries the note (live beats deleted, then a
// note with text, then the newest) and drop the other locally.
export function compareDuplicateAnnotations(a, b) {
  const live = (row) => (row && row.deletedAt ? 0 : 1);
  if (live(a) !== live(b)) return live(b) - live(a);
  const noted = (row) => (row && row.noteText ? 1 : 0);
  if (noted(a) !== noted(b)) return noted(b) - noted(a);
  return (Number(b && b.updatedAt) || 0) - (Number(a && a.updatedAt) || 0);
}

export function vocabularyFromCloudRow(row) {
  if (!row || typeof row.word !== 'string' || !row.word.trim()) return null;
  const updatedAt = rowRemoteTime(row);
  const deletedAt = Date.parse((row.deleted_at || '')) || 0;
  const createdAt = Date.parse((row.created_at || '')) || updatedAt || Date.now();
  return {
    word: row.word.trim().toLowerCase(),
    partOfSpeech: row.part_of_speech || '',
    definition: row.definition || '',
    bookTitle: row.book_title || '',
    context: row.context || '',
    createdAt,
    updatedAt: updatedAt || Date.now(),
    deletedAt,
    lastSyncedAt: updatedAt || 0
  };
}

export function vocabularyKey(entry) {
  return entry && typeof entry.word === 'string' ? entry.word.trim().toLowerCase() : '';
}

export function vocabularyConflictCopy(local, remote) {
  if (!local || !remote) return null;
  if (vocabularyKey(local) !== vocabularyKey(remote)) return null;
  const localTime = recordTime(local);
  const remoteTime = Math.max(Number(remote.updatedAt) || 0, Number(remote.deletedAt) || 0);
  if (!localTime || !remoteTime) return null;
  const remoteWins = remoteTime > localTime;
  const kept = remoteWins ? local : remote;
  if (kept.deletedAt) return null;
  const now = Date.now();
  return {
    word: vocabularyKey(kept),
    partOfSpeech: kept.partOfSpeech || '',
    definition: kept.definition || '',
    bookTitle: kept.bookTitle || '',
    context: kept.context || '',
    createdAt: Number(kept.createdAt) || now,
    updatedAt: now,
    deletedAt: 0,
    lastSyncedAt: now,
    conflictOf: vocabularyKey(local),
    conflictFrom: remoteWins ? 'device' : 'account',
    conflictAt: now
  };
}

export function vocabularyCloudRow(entry, userId) {
  return {
    user_id: userId,
    word: vocabularyKey(entry),
    part_of_speech: entry.partOfSpeech || '',
    definition: entry.definition || '',
    book_title: entry.bookTitle || '',
    context: entry.context || '',
    created_at: new Date(Number(entry.createdAt) || Date.now()).toISOString(),
    updated_at: new Date(Number(entry.updatedAt) || Date.now()).toISOString(),
    deleted_at: entry.deletedAt ? new Date(entry.deletedAt).toISOString() : null
  };
}

// Expose the module to the classic app.js. Both this module and app.js are deferred and execute in
// document order (this file first), so the assignment is in place before app.js runs its startup.
if (typeof window !== 'undefined') {
  window.SyncPlan = {
    rowRemoteTime,
    recordTime,
    sameSyncFields,
    syncableRows,
    planSync,
    hasSameConflictCopy,
    annotationFromCloudRow,
    annotationKey,
    annotationConflictCopy,
    compareDuplicateAnnotations,
    vocabularyFromCloudRow,
    vocabularyKey,
    vocabularyCloudRow,
    vocabularyConflictCopy
  };
}

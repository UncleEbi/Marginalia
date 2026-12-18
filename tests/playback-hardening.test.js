// tests/playback-hardening.test.js
//
// Browser speech is the least reliable part of playback: voices arrive late, long utterances are cut
// off, and mobile engines deliver onend late or not at all. These tests pin the three pieces that
// make that survivable, pulled straight out of public/app.js:
//   - splitSpeechChunks keeps every chunk short and cut at a natural boundary,
//   - voicesReady waits for the voice list (with a timeout) instead of reading it empty,
//   - speakBrowser walks a long sentence chunk by chunk and ignores callbacks from a cancelled run.
import test from 'node:test';
import assert from 'node:assert/strict';

import { extractFunction } from './helpers/extract-function.mjs';

const splitSpeechChunks = extractFunction('splitSpeechChunks');

// The chunk limits are module constants in app.js; the extracted function reads them as globals.
globalThis.SPEECH_CHUNK_MAX_CHARS = 150;
globalThis.SPEECH_CHUNK_MIN_CHARS = 30;
const voicesReady = extractFunction('voicesReady');
const speakBrowser = extractFunction('speakBrowser');
const computeWordTimeline = extractFunction('computeWordTimeline');
const wordIndexAtChar = extractFunction('wordIndexAtChar');
const nextAnchorRatio = extractFunction('nextAnchorRatio');

function restoreAll(saved) {
  for (const [key, descriptor] of saved) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else delete globalThis[key];
  }
}

// --- splitSpeechChunks ---------------------------------------------------------------------

test('short text is spoken as a single chunk', () => {
  assert.deepEqual(splitSpeechChunks('A short sentence.'), ['A short sentence.']);
  assert.deepEqual(splitSpeechChunks('   '), [], 'nothing to say');
  assert.deepEqual(splitSpeechChunks(null), []);
});

test('a long paragraph is cut into chunks under the limit', () => {
  const text = 'The reader keeps every note, highlight and bookmark in one place, ' +
    'and the library remembers where each book was left, which page was open and which ' +
    'sentence was being read aloud when the tab was closed.';
  const chunks = splitSpeechChunks(text, 150);

  assert.ok(chunks.length > 1, 'the paragraph is split');
  for (const chunk of chunks) {
    assert.ok(chunk.length <= 150, `"${chunk}" must fit the limit`);
    assert.ok(chunk.length > 0);
  }
  assert.equal(chunks.join(' '), text.replace(/\s+/g, ' ').trim(), 'no words are lost or reordered');
});

test('chunks never end in the middle of a word', () => {
  const text = 'One two three four five six seven eight nine ten eleven twelve thirteen fourteen ' +
    'fifteen sixteen seventeen eighteen nineteen twenty twentyone twentytwo twentythree.';
  for (const chunk of splitSpeechChunks(text, 60)) {
    for (const word of chunk.split(' ')) {
      assert.ok(text.includes(word), `"${word}" is a whole word from the original text`);
    }
  }
});

test('a clause boundary is preferred over an arbitrary cut', () => {
  const text = 'The first clause is long enough to be worth its own chunk, and the rest follows it.';
  const [first] = splitSpeechChunks(text, 60);
  assert.ok(first.endsWith(','), `expected the cut after the comma, got "${first}"`);
});

test('text with no boundary at all is still chunked, not dropped', () => {
  const text = 'x'.repeat(400);
  const chunks = splitSpeechChunks(text, 150);
  assert.equal(chunks.length, 3);
  assert.equal(chunks.join(''), text);
});

// --- voicesReady ---------------------------------------------------------------------------

test('voicesReady resolves when the voice list arrives late', async () => {
  const saved = new Map();
  const set = (key, value) => {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  };
  let listeners = [];
  let voices = [];
  set('browserSpeech', {
    getVoices: () => voices,
    addEventListener: (name, fn) => { if (name === 'voiceschanged') listeners.push(fn); },
    removeEventListener: (name, fn) => { listeners = listeners.filter((l) => l !== fn); }
  });
  set('voicesReadyPromise', null);

  try {
    const pending = voicesReady(1500);
    voices = [{ name: 'Reader', lang: 'en-US' }];
    listeners.forEach((fn) => fn());
    assert.equal(await pending, true, 'the late list is used rather than the empty one');

    // Once voices exist the call is synchronous and does not wait again.
    assert.equal(await voicesReady(1500), true);
  } finally {
    restoreAll(saved);
  }
});

test('voicesReady gives up after its timeout instead of blocking playback', async () => {
  const saved = new Map();
  const set = (key, value) => {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  };
  set('browserSpeech', {
    getVoices: () => [],
    addEventListener: () => {},
    removeEventListener: () => {}
  });
  set('voicesReadyPromise', null);

  try {
    assert.equal(await voicesReady(20), false, 'an engine that never reports voices still speaks');
  } finally {
    restoreAll(saved);
  }
});

// --- speakBrowser --------------------------------------------------------------------------

const LONG_TEXT = 'The first clause of a deliberately long sentence carries the opening thought, ' +
  'and the second clause keeps going until the chunk limit is passed, so the reader hears it whole.';

function speechHarness() {
  const saved = new Map();
  const set = (key, value) => {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  };

  const calls = { spoken: [], highlighted: [], plays: 0, stops: 0 };
  const utterances = [];
  const transport = { speaking: false, pending: false };

  class FakeUtterance {
    constructor(text) {
      this.text = text;
      utterances.push(this);
    }
  }

  const browserSpeech = {
    getVoices: () => [{ name: 'Reader', lang: 'en-US', voiceURI: 'reader' }],
    cancel: () => { transport.speaking = false; },
    speak: (utter) => { calls.spoken.push(utter.text); transport.speaking = true; },
    addEventListener: () => {},
    removeEventListener: () => {},
    get speaking() { return transport.speaking; },
    get pending() { return transport.pending; }
  };

  set('browserSpeech', browserSpeech);
  set('SpeechSynthesisUtterance', FakeUtterance);
  set('browserSpeechToken', 0);
  set('currentUtterance', null);
  set('voicesReadyPromise', null);
  set('isPlaying', true);
  set('currentSentenceIdx', 0);
  set('playbackSpeed', 1);
  set('playbackVolume', 1);
  set('highlightMode', 'word');
  set('learnedCadenceMultiplier', 1);
  set('userManualCalibration', 1);
  set('cadenceByVoice', new Map());
  set('voiceCadenceKey', () => 'reader');
  set('applyChosenVoice', () => {});
  set('normalizeForSpeech', (text) => text);
  set('splitSpeechChunks', splitSpeechChunks);
  set('voicesReady', async () => true);
  set('computeWordTimeline', computeWordTimeline);
  set('wordIndexAtChar', wordIndexAtChar);
  set('nextAnchorRatio', nextAnchorRatio);
  set('estimatedSentenceDurationMs', 0);
  set('sentenceSpeechStartTime', 0);
  set('wordAnimFrameId', null);
  set('highlightActiveWord', (idx) => { calls.highlighted.push(idx); });
  set('cancelWordAnimation', () => {});
  set('requestAnimationFrame', () => 1);
  set('armBrowserSpeechWatchdog', () => {});
  set('stopBrowserSpeechWatchdog', () => {});
  set('playCurrentSentence', () => { calls.plays += 1; });
  set('stopAudio', () => { calls.stops += 1; });

  return { calls, utterances, browserSpeech, restore: () => restoreAll(saved) };
}

test('a long sentence is spoken chunk by chunk and advances only after the last one', async () => {
  const harness = speechHarness();
  try {
    await speakBrowser(LONG_TEXT);
    assert.equal(harness.calls.spoken.length, 1, 'only the first chunk is handed to the engine');

    const [first] = harness.utterances;
    assert.ok(first.text.length <= 150, 'each utterance stays short enough for mobile engines');
    first.onstart();
    first.onboundary({ name: 'word', charIndex: 0 });
    assert.ok(harness.calls.highlighted.includes(0), 'the first word of the sentence is highlighted');

    first.onend();
    assert.equal(harness.calls.spoken.length, 2, 'the next chunk follows the first');
    assert.equal(harness.calls.plays, 0, 'the sentence is not finished yet');
    assert.equal(globalThis.currentSentenceIdx, 0);

    const second = harness.utterances[1];
    second.onstart();
    second.onend();
    assert.equal(globalThis.currentSentenceIdx, 1, 'the sentence advances once, after the last chunk');
    assert.equal(harness.calls.plays, 1, 'and playback moves on exactly once');
  } finally {
    harness.restore();
  }
});

test('a late onend from a cancelled run cannot advance the sentence', async () => {
  const harness = speechHarness();
  try {
    await speakBrowser(LONG_TEXT);
    const [first] = harness.utterances;

    // What a skip, stop or sleep timer does: bump the session token and detach the utterance.
    globalThis.browserSpeechToken += 1;
    globalThis.currentUtterance = null;

    first.onstart();
    first.onend();
    assert.equal(globalThis.currentSentenceIdx, 0, 'the cancelled sentence is not advanced');
    assert.equal(harness.calls.plays, 0, 'and no new sentence is started');
    assert.equal(harness.calls.spoken.length, 1, 'no further chunk is spoken');
  } finally {
    harness.restore();
  }
});

test('pausing detaches the utterance so a stale callback is ignored, not queued', async () => {
  const harness = speechHarness();
  try {
    await speakBrowser(LONG_TEXT);
    const [first] = harness.utterances;
    first.onstart();

    // stopAudio() -> cancelAllSpeech(): token bumps, utterance detaches, playing goes false.
    globalThis.browserSpeechToken += 1;
    globalThis.currentUtterance = null;
    globalThis.isPlaying = false;

    first.onend();
    assert.equal(harness.calls.plays, 0, 'no new sentence is started after the stop');
    assert.equal(harness.calls.stops, 0, 'a cancelled utterance does not stop playback again');
  } finally {
    harness.restore();
  }
});

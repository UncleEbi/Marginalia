// tests/action-budget.test.js
//
// Preflight has to answer two different questions before an action starts: would this cross the
// reader's own daily cap, and is there enough account balance left? They are separate refusals with
// separate fixes, so they are tested separately, including the boundary where the action exactly
// fills the cap.
import test from 'node:test';
import assert from 'node:assert/strict';

import { extractFunction } from './helpers/extract-function.mjs';

const normalizeActionCaps = extractFunction('normalizeActionCaps');
const estimateAiAction = extractFunction('estimateAiAction');
const estimateAudioAction = extractFunction('estimateAudioAction');
const estimateAudioExportAction = extractFunction('estimateAudioExportAction');
const formatActionDuration = extractFunction('formatActionDuration');
const checkActionBudget = extractFunction('checkActionBudget');

globalThis.normalizeActionCaps = normalizeActionCaps;
globalThis.estimateAudioAction = estimateAudioAction;
globalThis.MS_PER_WORD_ESTIMATE = 400;

test('AI and audio estimates expose a credit amount and a time the reader can judge', () => {
  const short = estimateAiAction(0);
  const long = estimateAiAction(90_000);

  assert.equal(short.ops, 1);
  assert.ok(short.seconds >= 3 && short.seconds < long.seconds, 'longer text estimates longer');
  assert.ok(long.seconds <= 90, 'the estimate stays bounded');

  const audio = estimateAudioAction('one two three four five six', 1);
  assert.equal(audio.characters, 'one two three four five six'.length);
  assert.equal(audio.words, 6);
  assert.ok(audio.seconds >= 2, 'six words take at least a couple of seconds');
  assert.ok(estimateAudioAction('one two three four five six', 2).seconds < audio.seconds, 'faster playback is quicker');

  assert.match(formatActionDuration(30), /30s/);
  assert.match(formatActionDuration(120), /2 min/);
  assert.match(formatActionDuration(3_900), /1h 5m/);
});

test('an audio export quotes only the clips it still has to synthesize', () => {
  const sentences = ['one two three', 'four five six', 'seven eight nine'];
  const partial = estimateAudioExportAction(sentences, new Set([0, 2]));

  assert.equal(partial.characters, 'four five six'.length);
  assert.equal(partial.uncachedSentences, 1);
  assert.equal(partial.cachedSentences, 2);

  const allCached = estimateAudioExportAction(sentences, [0, 1, 2]);
  assert.equal(allCached.characters, 0, 'fully cached exports need no account characters');
  assert.equal(allCached.uncachedSentences, 0);

  const noneCached = estimateAudioExportAction(sentences, []);
  assert.equal(noneCached.characters, sentences.join(' ').length);
  assert.equal(noneCached.uncachedSentences, 3);
});

test('caps normalise negative, fractional and oversized values without throwing', () => {
  assert.deepEqual(normalizeActionCaps(null), { aiOpsPerDay: 0, audioCharsPerDay: 0 });
  assert.deepEqual(normalizeActionCaps({ aiOpsPerDay: -4, audioCharsPerDay: 'abc' }), { aiOpsPerDay: 0, audioCharsPerDay: 0 });
  assert.deepEqual(normalizeActionCaps({ aiOpsPerDay: 2.9, audioCharsPerDay: 1500.7 }), { aiOpsPerDay: 2, audioCharsPerDay: 1500 });
  assert.equal(normalizeActionCaps({ aiOpsPerDay: 999999 }).aiOpsPerDay, 1000);
  assert.equal(normalizeActionCaps({ audioCharsPerDay: 999999999 }).audioCharsPerDay, 5000000);
});

test('a daily AI cap refuses the action that would cross it', () => {
  const caps = { aiOpsPerDay: 2, audioCharsPerDay: 0 };
  const estimate = estimateAiAction(1_000);

  const atCap = checkActionBudget({
    kind: 'ai', estimate, caps, usage: { aiOps: 2, audioChars: 0 }, remaining: 10, funded: true
  });
  assert.equal(atCap.ok, false);
  assert.equal(atCap.reason, 'cap');
  assert.match(atCap.message, /AI cap/);

  const roomLeft = checkActionBudget({
    kind: 'ai', estimate, caps, usage: { aiOps: 1, audioChars: 0 }, remaining: 10, funded: true
  });
  assert.equal(roomLeft.ok, true, 'the second of two actions is still allowed');

  const noCap = checkActionBudget({
    kind: 'ai', estimate, caps: { aiOpsPerDay: 0, audioCharsPerDay: 0 }, usage: { aiOps: 50, audioChars: 0 }, remaining: 10, funded: true
  });
  assert.equal(noCap.ok, true, 'zero means no cap');
});

test('a daily audio cap counts characters, not sentences', () => {
  const caps = { aiOpsPerDay: 0, audioCharsPerDay: 100 };
  const estimate = estimateAudioAction('x'.repeat(40));
  const usage = { aiOps: 0, audioChars: 70 };

  const blocked = checkActionBudget({ kind: 'audio', estimate, caps, usage, remaining: 500, funded: true });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, 'cap');
  assert.match(blocked.message, /100-character audio cap/);

  const allowed = checkActionBudget({ kind: 'audio', estimate, caps, usage: { aiOps: 0, audioChars: 60 }, remaining: 500, funded: true });
  assert.equal(allowed.ok, true, '60 + 40 exactly fills the cap');
});

test('a low host-funded balance is a named refusal, while BYOK and on-device work continue', () => {
  const estimate = estimateAiAction(1_000);

  const low = checkActionBudget({
    kind: 'ai', estimate, caps: { aiOpsPerDay: 0 }, usage: { aiOps: 0 }, remaining: 0, funded: true
  });
  assert.equal(low.ok, false);
  assert.equal(low.reason, 'low-balance');
  assert.match(low.message, /Not enough AI credits/);

  const byok = checkActionBudget({
    kind: 'ai', estimate, caps: { aiOpsPerDay: 0 }, usage: { aiOps: 0 }, remaining: 0, funded: false
  });
  assert.equal(byok.ok, true, 'a personal key does not spend the account balance');

  const unknown = checkActionBudget({
    kind: 'ai', estimate, caps: { aiOpsPerDay: 0 }, usage: { aiOps: 0 }, remaining: null, funded: true
  });
  assert.equal(unknown.ok, true, 'an unknown balance is checked by the server, not guessed here');

  const audioLow = checkActionBudget({
    kind: 'audio',
    estimate: estimateAudioAction('hello world'),
    caps: { aiOpsPerDay: 0, audioCharsPerDay: 0 },
    usage: { aiOps: 0, audioChars: 0 },
    remaining: 3,
    funded: true
  });
  assert.equal(audioLow.ok, false);
  assert.equal(audioLow.reason, 'low-balance');
  assert.match(audioLow.message, /neural voice characters/);
});

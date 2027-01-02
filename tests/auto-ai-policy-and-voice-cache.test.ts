import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAllAutoAiDefaultsPatch,
  buildAllAutoAiOffPatch,
  getAutoAiPolicySummary,
  isAutoActiveMemoryAllowed,
  isAutoDiaryAllowed,
  isAutoHomeCheckInsAllowed,
  isAutoPassiveMemoryAllowed,
  isAutoPersonaTriggersAllowed,
  isAutoTranscribeAllowed,
  isAutoWatchNudgesAllowed,
  isAutoYesterdayFreezeAllowed,
  isSearchGroundingAllowed,
} from '../utils/autoAiPolicy';
import {
  DEFAULT_PART_CACHE_MAX_PLAYS,
  _clearVoicePartMemoryCacheForTests,
  buildVoiceCacheKey,
  computeVoicePartMatchPlan,
  deleteCachedVoiceParts,
  getCachedPartsMap,
  hashVoiceChunkText,
  loadCachedVoiceEntry,
  recordVoiceBookPlayCompleted,
  saveCachedVoicePart,
  saveStitchedVoiceParts,
} from '../utils/diaryPartCache';

test('autoAiPolicy defaults allow normal automation and Search Grounding stays opt-in', () => {
  const s = getAutoAiPolicySummary({});
  assert.equal(s.pausedAll, false);
  assert.equal(s.activeCount, 8);
  assert.equal(s.totalCount, 9);
  assert.equal(isSearchGroundingAllowed({}), false);
  assert.equal(isAutoActiveMemoryAllowed({}), true);
  assert.equal(isAutoYesterdayFreezeAllowed({}), true);
  assert.equal(isAutoPassiveMemoryAllowed({}), true);
  assert.equal(isAutoDiaryAllowed({}), true);
  assert.equal(isAutoPersonaTriggersAllowed({}), true);
  assert.equal(isAutoHomeCheckInsAllowed({}), true);
  assert.equal(isAutoWatchNudgesAllowed({}), true);
  assert.equal(isAutoTranscribeAllowed({}), true);
});

test('Dev Saver master switch hard-stops all background AI calls without wiping individual prefs', () => {
  const settings = { disableAutoAiUsage: true, useSearchGrounding: true };
  const s = getAutoAiPolicySummary(settings);
  assert.equal(s.pausedAll, true);
  assert.equal(s.activeCount, 0);
  assert.equal(isAutoActiveMemoryAllowed(settings), false);
  assert.equal(isAutoYesterdayFreezeAllowed(settings), false);
  assert.equal(isAutoPassiveMemoryAllowed(settings), false);
  assert.equal(isAutoDiaryAllowed(settings), false);
  assert.equal(isAutoPersonaTriggersAllowed(settings), false);
  assert.equal(isAutoHomeCheckInsAllowed(settings), false);
  assert.equal(isAutoWatchNudgesAllowed(settings), false);
  assert.equal(isAutoTranscribeAllowed(settings), false);
  assert.equal(isSearchGroundingAllowed(settings), false);

  // Turning Dev Saver off restores saved preferences cleanly.
  const restored = getAutoAiPolicySummary({ ...settings, disableAutoAiUsage: false });
  assert.equal(restored.activeCount, 9);
});

test('Granular auto AI toggles isolate individual pipelines and patches turn all off/defaults cleanly', () => {
  assert.equal(isAutoActiveMemoryAllowed({ autoActiveMemoryEnabled: false }), false);
  assert.equal(isAutoYesterdayFreezeAllowed({ autoActiveMemoryEnabled: false }), true);
  assert.equal(isAutoPassiveMemoryAllowed({ autoPassiveMemoryEnabled: false }), false);
  assert.equal(isAutoTranscribeAllowed({ autoTranscribeLongAudioEnabled: false }), false);
  assert.equal(isAutoWatchNudgesAllowed({ autoWatchNudgesEnabled: false }), false);
  assert.equal(isAutoHomeCheckInsAllowed({ autoHomeCheckInsEnabled: false }), false);
  assert.equal(isAutoPersonaTriggersAllowed({ autoPersonaTriggersEnabled: false }), false);

  assert.equal(getAutoAiPolicySummary(buildAllAutoAiOffPatch()).activeCount, 0);
  assert.equal(getAutoAiPolicySummary(buildAllAutoAiDefaultsPatch()).activeCount, 8);
});

test('Voice Book part cache retains 10 parts, selectively matches 9/10 after edit, and handles shifted indices', async () => {
  _clearVoicePartMemoryCacheForTests();
  const entryId = 'entry_ten_parts';
  const voiceKey = buildVoiceCacheKey('Aoede', 'gemini-3.8-flash-tts');
  const originalTexts = Array.from({ length: 10 }, (_, i) => `Paragraph ${i + 1}: quiet evening tea on the balcony.`);
  const pcmFor = (i: number) => new Int16Array([i + 1, i + 2, i + 3]);

  await saveStitchedVoiceParts({
    entryId,
    voiceKey,
    chunks: originalTexts.map((text, i) => ({ text, pcm: pcmFor(i) })),
  });

  // Edit only part 5 (index 4).
  const editedTexts = [...originalTexts];
  editedTexts[4] = 'Paragraph 5: corrected line about the blue notebook.';
  const rec = await loadCachedVoiceEntry(entryId);
  assert.ok(rec);
  assert.equal(rec.maxPlays, DEFAULT_PART_CACHE_MAX_PLAYS);
  assert.equal(rec.playCount, 0);

  const plan = computeVoicePartMatchPlan(rec, voiceKey, editedTexts);
  assert.equal(plan.total, 10);
  assert.equal(plan.cachedCount, 9);
  assert.equal(plan.changedCount, 1);
  assert.deepEqual(plan.changedIndices, [4]);
  assert.equal(plan.playsLeft, 7);

  // Inserting a new paragraph shifts indices — unchanged text hashes still reuse cleanly.
  const shiftedTexts = ['New opening line.', ...originalTexts];
  const shiftedPlan = computeVoicePartMatchPlan(rec, voiceKey, shiftedTexts);
  assert.equal(shiftedPlan.cachedCount, 10);
  assert.equal(shiftedPlan.changedCount, 1);
  assert.deepEqual(shiftedPlan.changedIndices, [0]);

  // Changing voice model/speaker must not mix cached PCM.
  const otherVoicePlan = computeVoicePartMatchPlan(rec, buildVoiceCacheKey('Kore', 'gemini-3.8-flash-tts'), originalTexts);
  assert.equal(otherVoicePlan.cachedCount, 0);
  assert.equal(getCachedPartsMap(rec, buildVoiceCacheKey('Kore', 'gemini-3.8-flash-tts')).size, 0);

  // Re-stitching after updating part 5 prunes obsolete old part 5 and keeps new active parts.
  await saveCachedVoicePart({ entryId, voiceKey, chunkText: editedTexts[4], pcm: new Int16Array([99, 100]) });
  await saveStitchedVoiceParts({
    entryId,
    voiceKey,
    chunks: editedTexts.map((text, i) => ({ text, pcm: i === 4 ? new Int16Array([99, 100]) : pcmFor(i) })),
  });
  const afterResync = await loadCachedVoiceEntry(entryId);
  assert.ok(afterResync);
  assert.equal(afterResync.parts.length, 10);
  assert.equal(afterResync.playCount, 0);
  assert.equal(getCachedPartsMap(afterResync, voiceKey).has(hashVoiceChunkText(originalTexts[4])), false);
  assert.equal(getCachedPartsMap(afterResync, voiceKey).has(hashVoiceChunkText(editedTexts[4])), true);
});

test('Voice Book part cache auto-purges after 7 completed plays and deletes cleanly on demand', async () => {
  _clearVoicePartMemoryCacheForTests();
  const entryId = 'entry_seven_plays';
  const voiceKey = buildVoiceCacheKey('Aoede', 'gemini-3.8-flash-tts');
  await saveStitchedVoiceParts({
    entryId,
    voiceKey,
    chunks: [{ text: 'Hello diary.', pcm: new Int16Array([10, 20, 30]) }],
  });

  for (let play = 1; play <= 6; play += 1) {
    const res = await recordVoiceBookPlayCompleted(entryId);
    assert.ok(res);
    assert.equal(res.playCount, play);
    assert.equal(res.purged, false);
    assert.ok(await loadCachedVoiceEntry(entryId));
  }

  const seventh = await recordVoiceBookPlayCompleted(entryId);
  assert.ok(seventh);
  assert.equal(seventh.playCount, 7);
  assert.equal(seventh.purged, true);
  assert.equal(await loadCachedVoiceEntry(entryId), null);

  // Manual delete clears cache immediately.
  await saveCachedVoicePart({ entryId: 'entry_del', voiceKey, chunkText: 'Temp part', pcm: new Int16Array([1]) });
  assert.ok(await loadCachedVoiceEntry('entry_del'));
  await deleteCachedVoiceParts('entry_del');
  assert.equal(await loadCachedVoiceEntry('entry_del'), null);
});

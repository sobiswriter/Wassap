import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Message } from '../types';
import { resolveRetrySelection, buildRetryHintContext } from '../utils/retryTurn';

const msg = (partial: Partial<Message> & { id: string; sender: 'me' | 'other' }): Message => ({
  text: '',
  timestamp: '10:00',
  ...partial,
});

test('resolveRetrySelection allows retrying failed user messages anywhere in chat', () => {
  const history = [
    msg({ id: 'm1', sender: 'me', text: 'failed one', status: 'failed', deliveryGroupId: 'g1' }),
    msg({ id: 'm2', sender: 'me', text: 'failed two', status: 'failed', deliveryGroupId: 'g1' }),
    msg({ id: 'm3', sender: 'other', text: 'later reply' }),
  ];
  const res = resolveRetrySelection(history, ['m1']);
  assert.equal(res.eligible, true);
  assert.equal(res.mode, 'failed-user');
  assert.equal(res.editableMessage?.id, 'm1');
  assert.deepEqual(res.targetUserMessages.map(m => m.id), ['m1', 'm2']);
  assert.deepEqual(res.aiMessageIdsToRemove, []);
});

test('resolveRetrySelection supports regenerating trailing multi-bubble AI turn', () => {
  const history = [
    msg({ id: 'u1', sender: 'me', text: 'older', status: 'read' }),
    msg({ id: 'a1', sender: 'other', text: 'older reply' }),
    msg({ id: 'u2', sender: 'me', text: 'hey', status: 'read' }),
    msg({ id: 'u3', sender: 'me', text: 'you free?', status: 'read' }),
    msg({ id: 'a2', sender: 'other', text: 'wait' }),
    msg({ id: 'a3', sender: 'other', text: 'maybe in 5' }),
  ];
  const res = resolveRetrySelection(history, ['a3']);
  assert.equal(res.eligible, true);
  assert.equal(res.mode, 'regenerate-ai');
  assert.equal(res.editableMessage, undefined);
  assert.deepEqual(res.targetUserMessages.map(m => m.id), ['u2', 'u3']);
  assert.deepEqual(res.aiMessageIdsToRemove, ['a2', 'a3']);
});

test('resolveRetrySelection allows editing and retrying the latest user turn even after AI replied', () => {
  const history = [
    msg({ id: 'u1', sender: 'me', text: 'older', status: 'read' }),
    msg({ id: 'a1', sender: 'other', text: 'older reply' }),
    msg({ id: 'u2', sender: 'me', text: 'typo msg', status: 'read' }),
    msg({ id: 'a2', sender: 'other', text: 'what typo?' }),
  ];
  const res = resolveRetrySelection(history, ['u2']);
  assert.equal(res.eligible, true);
  assert.equal(res.mode, 'retry-user');
  assert.equal(res.editableMessage?.id, 'u2');
  assert.deepEqual(res.targetUserMessages.map(m => m.id), ['u2']);
  assert.deepEqual(res.aiMessageIdsToRemove, ['a2']);
});

test('resolveRetrySelection allows retrying stranded user turn with no AI reply', () => {
  const history = [
    msg({ id: 'a1', sender: 'other', text: 'hi' }),
    msg({ id: 'u2', sender: 'me', text: 'did this break?', status: 'read' }),
  ];
  const res = resolveRetrySelection(history, ['u2']);
  assert.equal(res.eligible, true);
  assert.equal(res.mode, 'retry-user');
  assert.equal(res.editableMessage?.id, 'u2');
  assert.deepEqual(res.aiMessageIdsToRemove, []);
});

test('resolveRetrySelection rejects older answered messages and call records', () => {
  const history = [
    msg({ id: 'u1', sender: 'me', text: 'old user', status: 'read' }),
    msg({ id: 'a1', sender: 'other', text: 'old ai' }),
    msg({ id: 'u2', sender: 'me', text: 'new user', status: 'read' }),
    msg({ id: 'c1', sender: 'me', text: 'Voice call', call: { id: 'c1', duration: 12, outcome: 'ended', diary: 'none' } }),
  ];
  assert.equal(resolveRetrySelection(history, ['u1']).eligible, false);
  assert.equal(resolveRetrySelection(history, ['a1']).eligible, false);
  assert.equal(resolveRetrySelection(history, ['c1']).eligible, false);
  assert.equal(buildRetryHintContext('  '), undefined);
  assert.match(buildRetryHintContext('act shy') || '', /act shy/);
});

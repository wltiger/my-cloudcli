import assert from 'node:assert/strict';
import test from 'node:test';

import { foldCodexQuestions } from '@/modules/providers/list/codex/codex-question-history.js';

const reply = (answers: { index: number; answer: string; tool?: string }[]) => `<send_user_message_question_reply>\n${JSON.stringify(answers.map(({ index, answer, tool }) => ({
  question: `Q${index}`, questionItemId: JSON.stringify([tool ?? 'request_user_input_async', 'call_async', index]), answer,
})))}\n</send_user_message_question_reply>`;

const asyncCall = () => ({ type: 'tool_use', toolName: 'request_user_input_async', toolCallId: 'call_async', toolInput: JSON.stringify({ questions: [
  { title: 'Q0', options: ['A', 'B'] }, { title: 'Q1', options: ['C'] }, { title: 'Q2' },
] }) });

test('an async question round becomes one answered card without the reply or the sleep', () => {
  const rows = foldCodexQuestions([
    asyncCall(),
    { type: 'tool_result', toolCallId: 'call_async', output: '{"accepted":true}' },
    { type: 'tool_use', toolName: 'sleep', toolCallId: 'call_sleep', toolInput: '{"duration_ms":60000}' },
    { type: 'tool_result', toolCallId: 'call_sleep', output: 'Sleep interrupted by new input.' },
    { type: 'user', message: { role: 'user', content: reply([
      { index: 0, answer: 'B\nuser_note: two\nlines' }, { index: 1, answer: '(skipped)' }, { index: 2, answer: 'user_note: only a note' },
    ]) } },
    // A sleep after the answer arrived is unrelated work and stays.
    { type: 'tool_use', toolName: 'sleep', toolCallId: 'call_later', toolInput: '{"duration_ms":1000}' },
  ]);

  assert.deepEqual(rows.map((row) => row.toolName ?? row.type), ['AskUserQuestion', 'tool_result', 'sleep']);
  // The card keeps the call id, the same id as the live card.
  assert.equal(rows[0].uuid, 'call_async');
  assert.equal(rows[1].uuid, 'call_async_result');
  assert.equal(rows[1].output, '');
  assert.deepEqual(rows[0].toolInput.answers, { Q0: 'B' });
  assert.deepEqual(rows[0].toolInput.annotations, { Q0: { notes: 'two\nlines' }, Q2: { notes: 'only a note' } });
  assert.deepEqual(rows[0].toolInput.questions[0].options, [{ label: 'A' }, { label: 'B' }]);
});

test('an unanswered async card has no result and no empty answers, so a later answer can reach it', () => {
  const rows = foldCodexQuestions([
    asyncCall(),
    { type: 'tool_result', toolCallId: 'call_async', output: '{"accepted":true}' },
  ]);
  assert.deepEqual(rows.map((row) => row.type), ['tool_use']);
  assert.equal('answers' in rows[0].toolInput, false);
});

test('a reply that names another tool, a bad index or is not JSON stays as a message', () => {
  const unknown = { type: 'user', message: { role: 'user', content: reply([{ index: 0, answer: 'A', tool: 'other_tool' }, { index: 99, answer: 'A' }]) } };
  const broken = { type: 'user', message: { role: 'user', content: '<send_user_message_question_reply>\nnot json\n</send_user_message_question_reply>' } };
  const rows = foldCodexQuestions([asyncCall(), unknown, broken]);
  assert.deepEqual(rows.slice(1), [unknown, broken]);
  assert.equal('answers' in rows[0].toolInput, false);
});

test('a sync question card takes its answers and notes from the call output, and masks a secret one', () => {
  const rows = foldCodexQuestions([
    { type: 'tool_use', toolName: 'request_user_input', toolCallId: 'call_sync', toolInput: JSON.stringify({ questions: [
      { id: 'color', header: 'Color', question: 'Pick a color', options: [{ label: 'Red', description: 'warm' }] },
      { id: 'size', header: 'Size', question: 'Pick a size', options: [{ label: 'S', description: 'small' }] },
      { id: 'key', header: 'Key', question: 'Your API key', isSecret: true, options: null },
    ] }) },
    { type: 'tool_result', toolCallId: 'call_sync', output: JSON.stringify({ answers: {
      color: { answers: ['Red', 'user_note: darker'] }, size: { answers: [] }, key: { answers: ['sk-secret', 'user_note: hidden too'] },
    } }) },
  ]);

  assert.equal(rows[0].toolName, 'AskUserQuestion');
  assert.equal(rows[0].uuid, 'call_sync');
  assert.equal(rows[0].toolInput.questions[0].header, 'Color');
  assert.deepEqual(rows[0].toolInput.answers, { 'Pick a color': 'Red', 'Your API key': '***' });
  assert.deepEqual(rows[0].toolInput.annotations, { 'Pick a color': { notes: 'darker' } });
  assert.equal(rows[1].output, '');
});

import assert from 'node:assert/strict';

import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { test, vi } from 'vitest';

import { AskUserQuestionPanel } from '@/modules/chat/tools/InteractiveRenderers/AskUserQuestionPanel';
import type { PendingPermissionRequest, Question } from '@/shared/types';

/**
 * Fork: what the user enters in a question panel survives the panel being
 * rebuilt (a session switch, a reload), and Codex secret questions are masked
 * and never saved.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key,
  }),
}));

const framework: Question = { question: 'Which framework?', options: [{ label: 'React' }, { label: 'Vue' }] };

const request = (questions: Question[], context?: Record<string, unknown>): PendingPermissionRequest => ({
  requestId: 'draft-req', toolName: 'AskUserQuestion', input: { questions }, context,
});

const draftKey = 'cloudcli:ask-question-draft:draft-req';
const container = () => document.querySelector('[tabindex="-1"]') as HTMLElement;

test('a picked option and its notes come back after the panel is rebuilt, and go once answered', () => {
  const first = render(<AskUserQuestionPanel request={request([framework])} onDecision={vi.fn()} />);
  fireEvent.click(screen.getByText('Vue'));
  fireEvent.keyDown(container(), { key: 'n' });
  fireEvent.change(screen.getByLabelText(/Add notes/), { target: { value: 'the newer one' } });
  first.unmount();
  assert.ok(window.localStorage.getItem(draftKey));

  const onDecision = vi.fn();
  render(<AskUserQuestionPanel request={request([framework])} onDecision={onDecision} />);
  assert.equal((screen.getByLabelText(/Add notes/) as HTMLTextAreaElement).value, 'the newer one');
  fireEvent.click(screen.getByRole('button', { name: /Submit/ }));
  assert.deepEqual(onDecision.mock.calls[0][1].updatedInput.answers, { 'Which framework?': 'Vue' });
  assert.equal(window.localStorage.getItem(draftKey), null);
});

test('skipping drops the draft', () => {
  render(<AskUserQuestionPanel request={request([framework])} onDecision={vi.fn()} />);
  fireEvent.click(screen.getByText('React'));
  assert.ok(window.localStorage.getItem(draftKey));
  fireEvent.keyDown(container(), { key: 'Escape' });
  assert.equal(window.localStorage.getItem(draftKey), null);
});

test('a secret Codex answer is masked and never saved in the draft', () => {
  const secret: Question = { question: 'Your API key', header: 'Key', options: [], secret: true };
  const first = render(<AskUserQuestionPanel request={request([secret, framework], { answerFormat: 'codex-sync' })} onDecision={vi.fn()} />);
  const field = screen.getByLabelText('chat:misc.typeAnswer') as HTMLInputElement;
  assert.equal(field.type, 'password');
  fireEvent.change(field, { target: { value: 'sk-1' } });
  fireEvent.click(screen.getByRole('button', { name: /Next/ }));
  fireEvent.click(screen.getByText('Vue'));
  first.unmount();
  assert.doesNotMatch(window.localStorage.getItem(draftKey) ?? '', /sk-1/);
});

test('a Codex panel with a typed answer first and the last question empty can be submitted', () => {
  const onDecision = vi.fn();
  render(<AskUserQuestionPanel request={request([{ question: 'Write it', options: [] }, framework], { answerFormat: 'codex-sync' })} onDecision={onDecision} />);
  fireEvent.change(screen.getByLabelText('chat:misc.typeAnswer'), { target: { value: 'free' } });
  fireEvent.click(screen.getByRole('button', { name: /Next/ }));
  const submit = screen.getByRole('button', { name: /Submit/ }) as HTMLButtonElement;
  assert.equal(submit.disabled, false);
  fireEvent.click(submit);
  assert.deepEqual(onDecision.mock.calls[0][1].updatedInput.answers, [['free'], []]);
});

test('a Codex draft kept by the server after a failed send brings the notes back', () => {
  render(<AskUserQuestionPanel
    request={request([framework], { answerFormat: 'codex-async', answerDraft: [{ answer: 'Vue', notes: 'kept' }] })}
    onDecision={vi.fn()}
  />);
  assert.equal((screen.getByLabelText(/Add notes/) as HTMLTextAreaElement).value, 'kept');
});

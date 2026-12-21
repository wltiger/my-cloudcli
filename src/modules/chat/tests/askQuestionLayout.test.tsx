import assert from 'node:assert/strict';

import { render, screen, within } from '@testing-library/react';
import React from 'react';
import { test, vi } from 'vitest';

import { AskUserQuestionPanel } from '@/modules/chat/tools/InteractiveRenderers/AskUserQuestionPanel';
import { QuestionPanelUsageContext } from '@/modules/chat/tools/InteractiveRenderers/questionPanelUsageContext';
import { QuestionAnswerContent } from '@/modules/chat/tools/ContentRenderers/QuestionAnswerContent';
import type { PendingPermissionRequest, Question } from '@/shared/types';

/**
 * How an agent's question is laid out (fork):
 *
 * - the question text and option descriptions are Markdown, and a single line
 *   break stays a line break, so a question written in lines and lists does
 *   not run together into one paragraph — in the open panel and in the
 *   answered card alike;
 * - the question and its options scroll together under a height cap, and the
 *   footer with Submit stays outside that area, so a long question cannot push
 *   Submit off screen;
 * - the token usage the composer hands over sits in the footer beside Submit,
 *   except on a Codex async question, where the input box keeps it.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key,
  }),
}));

const LAID_OUT: Question = {
  question: 'Which way should we go?\nThe two differ in cost:\n\n- left is cheap\n- right is fast',
  options: [
    { label: 'Left', description: 'Keeps `server/` as it is' },
    { label: 'Right' },
  ],
};

const request = (questions: Question[], context?: Record<string, unknown>): PendingPermissionRequest => ({
  requestId: 'req-layout',
  toolName: 'AskUserQuestion',
  input: { questions },
  ...(context ? { context } : {}),
});

const renderPanel = (questions: Question[], usage: React.ReactNode = null, context?: Record<string, unknown>) => render(
  <QuestionPanelUsageContext.Provider value={usage}>
    <AskUserQuestionPanel request={request(questions, context)} onDecision={vi.fn()} />
  </QuestionPanelUsageContext.Provider>,
);

test('the open question keeps its line breaks and renders its list', () => {
  const { container } = renderPanel([LAID_OUT]);

  const items = Array.from(container.querySelectorAll('li')).map((li) => li.textContent);
  assert.deepEqual(items, ['left is cheap', 'right is fast']);
  assert.ok(container.querySelector('br'), 'the single line break after the first line is kept');
  assert.ok(screen.getByText('Which way should we go?', { exact: false }));
});

test('an option description is Markdown too', () => {
  const { container } = renderPanel([LAID_OUT]);

  const code = container.querySelector('code');
  assert.equal(code?.textContent, 'server/');
});

test('the answered card renders the question the same way', () => {
  const { container } = render(
    <QuestionAnswerContent questions={[LAID_OUT]} answers={{ [LAID_OUT.question]: 'Left' }} />,
  );

  const items = Array.from(container.querySelectorAll('li')).map((li) => li.textContent);
  assert.deepEqual(items, ['left is cheap', 'right is fast']);
});

test('question and options scroll together; Submit stays outside the scroll area', () => {
  const { container } = renderPanel([LAID_OUT]);

  const scrollArea = container.querySelector('.overflow-y-auto') as HTMLElement | null;
  assert.ok(scrollArea, 'there is one scroll area');
  assert.ok(scrollArea.className.includes('max-h-'), 'it has a height cap');
  assert.ok(within(scrollArea).getByText('Which way should we go?', { exact: false }), 'the question is inside it');
  assert.ok(within(scrollArea).getByRole('button', { name: /Left/ }), 'the options are inside it');
  assert.equal(within(scrollArea).queryByRole('button', { name: /Submit/ }), null, 'Submit is not');
  assert.equal(container.querySelectorAll('.overflow-y-auto').length, 1, 'the options have no scroll area of their own');
});

test('the token usage sits in the footer beside Submit', () => {
  renderPanel([LAID_OUT], <button type="button">Show token usage</button>);

  const usage = screen.getByRole('button', { name: 'Show token usage' });
  const submit = screen.getByRole('button', { name: /Submit/ });
  assert.equal(usage.parentElement, submit.parentElement, 'same footer group as Submit');
});

test('a Codex async question leaves the token usage to the input box', () => {
  renderPanel([LAID_OUT], <button type="button">Show token usage</button>, { answerFormat: 'codex-async' });

  assert.equal(screen.queryByRole('button', { name: 'Show token usage' }), null);
});

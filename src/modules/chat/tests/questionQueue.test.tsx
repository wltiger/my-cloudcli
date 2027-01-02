import assert from 'node:assert/strict';

import { createRef } from 'react';
import type { ComponentProps } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, test, vi } from 'vitest';

import '@/modules/i18n';
import ChatComposer from '@/modules/chat/composer/ChatComposer';
import { UiPreferencesProvider } from '@/shared/context/UiPreferencesContext';
import type { PendingPermissionRequest } from '@/shared/types';

/**
 * Two groups of questions at once were drawn on top of each other: too tall for
 * a phone, and the later one took the keyboard from the earlier. Only one is
 * shown now. It stays until it is answered, and the others keep what was typed
 * into them.
 */

type Props = ComponentProps<typeof ChatComposer>;

const question = (id: string, overrides: Partial<PendingPermissionRequest> = {}): PendingPermissionRequest => ({
  requestId: id,
  toolName: 'AskUserQuestion',
  input: { questions: [{ question: `Question ${id}?`, options: [{ label: `Yes ${id}` }, { label: `No ${id}` }] }] },
  ...overrides,
});
/** A Codex question that does not make Codex wait. */
const asyncQuestion = (id: string) => question(id, { context: { answerFormat: 'codex-async' } });
const secretQuestion = (id: string) => question(id, {
  input: { questions: [{ question: `Question ${id}?`, options: [], secret: true }] },
  context: { answerFormat: 'codex-sync' },
});
const mcpForm = (id: string): PendingPermissionRequest => ({
  requestId: id,
  toolName: 'McpElicitation',
  input: {
    message: `Question ${id}?`,
    mode: 'form',
    requestedSchema: { properties: { note: { type: 'string', title: `Note ${id}` } } },
  },
});
const toolPermission: PendingPermissionRequest = { requestId: 'tool', toolName: 'Bash', input: { command: 'ls' } };

const props = (pendingPermissionRequests: PendingPermissionRequest[], overrides: Partial<Props> = {}): Props => ({
  pendingPermissionRequests,
  handlePermissionDecision: () => undefined,
  handleGrantToolPermission: () => ({ success: true }),
  activity: null,
  isLoading: false,
  onAbortSession: () => undefined,
  permissionMode: 'default',
  availablePermissionModes: ['default'],
  onSelectPermissionMode: () => undefined,
  providerLabel: 'Claude',
  effort: 'medium',
  availableEffortOptions: [],
  onSelectEffort: () => undefined,
  model: 'test-model',
  availableModelOptions: [],
  onSelectModel: () => undefined,
  modelsLoading: false,
  tokenBudget: { used: 42_000 },
  onShowTokenUsage: () => undefined,
  slashCommandsCount: 0,
  onToggleCommandMenu: () => undefined,
  hasInput: false,
  onClearInput: () => undefined,
  onSubmit: () => undefined,
  isDragActive: false,
  queuedDraft: null,
  backgroundSendPrompt: null,
  onResolveBackgroundSendPrompt: () => undefined,
  isEditingSentMessage: false,
  onCancelEditMessage: () => undefined,
  scheduledMessages: [],
  onScheduleMessage: () => undefined,
  onCancelScheduledMessage: () => undefined,
  onEditQueuedDraft: () => undefined,
  onDeleteQueuedDraft: () => undefined,
  attachedFiles: [],
  onRemoveAttachment: () => undefined,
  attachmentRejections: [],
  onDismissAttachmentRejections: () => {},
  showFileDropdown: false,
  filteredFiles: [],
  selectedFileIndex: -1,
  onSelectFile: () => undefined,
  filteredCommands: [],
  selectedCommandIndex: -1,
  onCommandSelect: () => undefined,
  onCloseCommandMenu: () => undefined,
  isCommandMenuOpen: false,
  frequentCommands: [],
  getRootProps: () => ({}),
  getInputProps: () => ({}),
  openAttachmentPicker: () => undefined,
  inputHighlightRef: createRef<HTMLDivElement>() as Props['inputHighlightRef'],
  renderInputWithMentions: (text) => text,
  textareaRef: createRef<HTMLTextAreaElement>() as Props['textareaRef'],
  input: '',
  onInputChange: () => undefined,
  onTextareaClick: () => undefined,
  onTextareaKeyDown: () => undefined,
  onTextareaPaste: () => undefined,
  onTextareaScrollSync: () => undefined,
  onTextareaInput: () => undefined,
  placeholder: 'Message',
  isTextareaExpanded: false,
  ...overrides,
});

const renderComposer = (requests: PendingPermissionRequest[], overrides: Partial<Props> = {}) => {
  const ui = (next: PendingPermissionRequest[], nextOverrides: Partial<Props>) => (
    <UiPreferencesProvider><ChatComposer {...props(next, nextOverrides)} /></UiPreferencesProvider>
  );
  const view = render(ui(requests, overrides));
  return {
    ...view,
    update: (next: PendingPermissionRequest[], nextOverrides: Partial<Props> = overrides) => view.rerender(ui(next, nextOverrides)),
  };
};

/** The ids of the questions on screen; hidden ones stay in the page. */
const shownQuestions = () => screen.queryAllByText(/^Question .+\?$/)
  .filter((element) => element.closest('[hidden]') === null)
  .map((element) => element.textContent?.replace(/^Question (.+)\?$/, '$1'));
const nextButton = () => screen.queryByRole('button', { name: /more question|另有|还有/i });
const focusedQuestion = () => /Question (\S+)\?/.exec(
  (document.activeElement === document.body ? null : document.activeElement)?.textContent ?? '',
)?.[1] ?? null;
const isInputShown = () => screen.queryByPlaceholderText('Message') !== null;
const isDisabled = (name: RegExp) => (screen.getByRole('button', { name }) as HTMLButtonElement).disabled;

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } })));
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

test('one group is shown, the next one after it is answered', () => {
  const { update } = renderComposer([question('a'), question('b')]);
  assert.deepEqual(shownQuestions(), ['a']);
  assert.match(nextButton()?.textContent ?? '', /1/);
  assert.equal(focusedQuestion(), 'a');

  update([question('b')]);
  assert.deepEqual(shownQuestions(), ['b']);
  assert.equal(nextButton(), null);
  assert.equal(focusedQuestion(), 'b', 'the keyboard follows');
});

test('the line below goes through all of them in turn', () => {
  renderComposer([question('a'), mcpForm('b'), question('c')]);
  for (const expected of ['b', 'c', 'a', 'b']) {
    fireEvent.click(nextButton()!);
    assert.deepEqual(shownQuestions(), [expected]);
    assert.equal(focusedQuestion(), expected, 'the keyboard follows, into a form as well');
  }
  assert.match(nextButton()?.textContent ?? '', /2/);
});

test('what was entered is still there after looking at another group', () => {
  const handlePermissionDecision = vi.fn();
  renderComposer([question('a'), secretQuestion('b'), mcpForm('c')], { handlePermissionDecision });
  fireEvent.click(screen.getByText('No a'));
  fireEvent.click(nextButton()!);
  const password = screen.getByLabelText(/type your answer|输入/i) as HTMLInputElement;
  fireEvent.change(password, { target: { value: 'sk-1' } });
  fireEvent.click(nextButton()!);
  fireEvent.change(screen.getByLabelText(/Note c/), { target: { value: 'half' } });
  fireEvent.click(nextButton()!);

  assert.deepEqual(shownQuestions(), ['a']);
  fireEvent.click(screen.getByRole('button', { name: /Submit/ }));
  assert.deepEqual(handlePermissionDecision.mock.calls[0][1].updatedInput.answers, { 'Question a?': 'No a' });
  fireEvent.click(nextButton()!);
  assert.equal((screen.getByLabelText(/type your answer|输入/i) as HTMLInputElement).value, 'sk-1');
  fireEvent.click(nextButton()!);
  assert.equal((screen.getByLabelText(/Note c/) as HTMLInputElement).value, 'half');
});

test('a question the agent waits for comes first, but never pushes out the one on screen', () => {
  const view = renderComposer([asyncQuestion('later'), question('now')]);
  assert.deepEqual(shownQuestions(), ['now']);
  view.unmount();

  const { update } = renderComposer([asyncQuestion('one')]);
  update([asyncQuestion('one'), asyncQuestion('two'), question('now')]);
  assert.deepEqual(shownQuestions(), ['one']);
  update([asyncQuestion('two'), question('now')]);
  assert.deepEqual(shownQuestions(), ['now']);
});

test('the question on screen stays when others come and go, and after a reconnect', () => {
  const { update } = renderComposer([question('a'), question('b'), question('c')]);
  fireEvent.click(nextButton()!);
  assert.deepEqual(shownQuestions(), ['b']);
  update([question('b'), question('c')]);
  assert.deepEqual(shownQuestions(), ['b'], 'another page answered a');
  assert.match(nextButton()?.textContent ?? '', /1/);

  // The server sends the whole list again.
  update([question('d'), question('c'), question('b')]);
  assert.deepEqual(shownQuestions(), ['b']);
  update([question('d'), question('c')]);
  assert.deepEqual(shownQuestions(), ['d'], 'another page answered b');
});

test('a late question does not take over from the one picked after an answer', () => {
  const { update } = renderComposer([question('a'), asyncQuestion('b')]);
  update([asyncQuestion('b')]);
  assert.deepEqual(shownQuestions(), ['b']);
  update([question('c'), asyncQuestion('b')]);
  assert.deepEqual(shownQuestions(), ['b']);
});

test('a question with nothing to ask holds nobody up', () => {
  const empty = question('empty', { input: { questions: [] } });
  const broken = question('broken', { input: { questions: 'what?' } });
  const view = renderComposer([empty, broken, question('a')]);
  assert.deepEqual(shownQuestions(), ['a']);
  assert.equal(nextButton(), null);
  view.unmount();

  renderComposer([empty]);
  assert.equal(isInputShown(), true, 'the input is not taken away for it');
});

test('a tool permission is shown beside the question', () => {
  renderComposer([question('a'), toolPermission, question('b')]);
  assert.deepEqual(shownQuestions(), ['a']);
  assert.ok(screen.getByText('Permission required'));
  assert.match(nextButton()?.textContent ?? '', /1/);
});

test.each([
  ['a question', question('x'), false],
  ['an MCP form', mcpForm('x'), false],
  ['a Codex async question', asyncQuestion('x'), true],
])('with %s on screen there is one usage button, whatever waits behind it', (_name, current, inputShown) => {
  for (const waiting of [question('y'), mcpForm('y'), asyncQuestion('y')]) {
    const view = renderComposer([current]);
    view.update([current, waiting]);
    assert.deepEqual(shownQuestions(), ['x']);
    assert.equal(screen.getAllByRole('button', { name: 'Show token usage' }).length, 1, waiting.toolName);
    assert.equal(isInputShown(), inputShown);
    view.unmount();
  }
});

test('a group left in fullscreen does not cover the one that comes after it', () => {
  const handlePermissionDecision = vi.fn();
  renderComposer([question('a'), question('b')], { handlePermissionDecision });
  fireEvent.click(screen.getByRole('button', { name: 'Fullscreen' }));
  assert.ok(screen.getByRole('dialog'));
  // Behind the surface, but the keyboard reaches it.
  fireEvent.click(nextButton()!);
  assert.ok(!screen.queryByRole('dialog'));
  assert.deepEqual(shownQuestions(), ['b']);

  fireEvent.click(nextButton()!);
  assert.deepEqual(shownQuestions(), ['a']);
  assert.ok(!screen.queryByRole('dialog'));
  assert.equal(focusedQuestion(), 'a');
  // The number keys work again, which they only do with the panel itself in focus.
  fireEvent.keyDown(document.activeElement!, { key: '2' });
  fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
  assert.equal(handlePermissionDecision.mock.calls[0][1].updatedInput.answers['Question a?'], 'No a');
});

test('without a connection an answer cannot be sent, and nothing entered is lost', () => {
  const handlePermissionDecision = vi.fn();
  const offline = { handlePermissionDecision, isOffline: true };
  const online = { handlePermissionDecision, isOffline: false };
  const { update } = renderComposer([question('a')], offline);
  fireEvent.click(screen.getByText('Yes a'));
  assert.equal(isDisabled(/Submit/), true);
  assert.equal(isDisabled(/Skip/), true);
  assert.ok(screen.getByText(/Reconnecting/));
  const panel = screen.getByText('Question a?').closest('[tabindex="-1"]')!;
  fireEvent.keyDown(panel, { key: 'Enter' });
  fireEvent.keyDown(panel, { key: 'Escape' });
  assert.equal(handlePermissionDecision.mock.calls.length, 0);

  update([question('a')], online);
  assert.ok(!screen.queryByText(/Reconnecting/));
  fireEvent.click(screen.getByRole('button', { name: /Submit/ }));
  assert.deepEqual(handlePermissionDecision.mock.calls[0][1].updatedInput.answers, { 'Question a?': 'Yes a' });
});

test('an MCP form waits for the connection too', () => {
  const handlePermissionDecision = vi.fn();
  renderComposer([mcpForm('m')], { handlePermissionDecision, isOffline: true });
  assert.equal(isDisabled(/Submit/), true);
  assert.equal(isDisabled(/Decline/), true);
  assert.ok(screen.getByText(/Reconnecting/));
  fireEvent.submit(screen.getByLabelText(/Note m/).closest('form')!);
  assert.equal(handlePermissionDecision.mock.calls.length, 0);
});

test('the link of an MCP request cannot be opened while the answer has nowhere to go', () => {
  const handlePermissionDecision = vi.fn();
  const link: PendingPermissionRequest = {
    requestId: 'u', toolName: 'McpElicitation', input: { message: 'Sign in', mode: 'url', url: 'https://example.com/' },
  };
  const { update } = renderComposer([link], { handlePermissionDecision, isOffline: true });
  assert.ok(!screen.queryByRole('link', { name: /Open link/ }));
  assert.equal(isDisabled(/Open link/), true);
  fireEvent.click(screen.getByRole('button', { name: /Open link/ }));
  assert.equal(handlePermissionDecision.mock.calls.length, 0);
  update([link], { handlePermissionDecision, isOffline: false });
  fireEvent.click(screen.getByRole('link', { name: /Open link/ }));
  assert.equal(handlePermissionDecision.mock.calls.length, 1);
});

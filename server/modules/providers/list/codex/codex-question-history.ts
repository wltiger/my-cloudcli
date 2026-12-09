import type { AnyRecord } from '@/shared/types.js';
import { readObjectRecord } from '@/shared/utils.js';

/**
 * Fork-owned: turns Codex's question rounds in a rollout into question cards.
 *
 * - `request_user_input_async`: the call becomes an `AskUserQuestion` card, the
 *   `<send_user_message_question_reply>` message that answers it is folded into
 *   the card and dropped, and so is the `sleep` Codex called right after asking.
 * - `request_user_input` (sync): the answers and `user_note: ` entries in its
 *   output are folded into the card the same way. A secret question's answer
 *   shows as `***`.
 *
 * A card keeps the call id as its id, the same id the live card had, so the
 * two never show side by side. The answers are written onto the card's input
 * and the call's output is cleared, so the shared ask-the-user unification
 * keeps them as they are. An async card nobody answered yet carries no result
 * at all, so an answer sent later still reaches it.
 */

const REPLY_OPEN = '<send_user_message_question_reply>';
const REPLY_CLOSE = '</send_user_message_question_reply>';
const ASYNC_TOOL = 'request_user_input_async';
const NOTE_PREFIX = 'user_note: ';
const SKIPPED_ANSWER = '(skipped)';

type Card = {
  row: AnyRecord;
  questions: AnyRecord[];
  secret: Set<number>;
  answers: Record<string, string>;
  annotations: Record<string, { notes: string }>;
  answered: boolean;
};

function parseJson(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function newCard(row: AnyRecord, questions: AnyRecord[], secret = new Set<number>()): Card {
  row.uuid = row.toolCallId;
  return { row, questions, secret, answers: {}, annotations: {}, answered: false };
}

/** Records one question's answer entries: the shown answer, then any `user_note: ` notes. */
function record(card: Card, index: number, entries: string[]) {
  const question = card.questions[index].question;
  const notes = entries.filter((entry) => entry.startsWith(NOTE_PREFIX)).map((entry) => entry.slice(NOTE_PREFIX.length).trim()).filter(Boolean);
  const answer = entries.filter((entry) => !entry.startsWith(NOTE_PREFIX) && entry !== SKIPPED_ANSWER).join(', ');
  if (answer) card.answers[question] = card.secret.has(index) ? '***' : answer;
  if (notes.length && !card.secret.has(index)) card.annotations[question] = { notes: notes.join('\n') };
  card.answered = true;
}

function writeCard(card: Card) {
  card.row.toolName = 'AskUserQuestion';
  card.row.toolInput = {
    questions: card.questions,
    // An empty map would hide answers that arrive live after this history was read.
    ...(Object.keys(card.answers).length ? { answers: card.answers } : {}),
    ...(Object.keys(card.annotations).length ? { annotations: card.annotations } : {}),
  };
}

function readReplies(content: unknown): AnyRecord[] | null {
  if (typeof content !== 'string') return null;
  const text = content.trim();
  if (!text.startsWith(REPLY_OPEN) || !text.endsWith(REPLY_CLOSE)) return null;
  const parsed = parseJson(text.slice(REPLY_OPEN.length, -REPLY_CLOSE.length).trim());
  const list = Array.isArray(parsed) ? parsed : [parsed];
  return list.flatMap((entry) => readObjectRecord(entry) ?? []);
}

/** The answer, then optionally a `user_note: ...` part; both may span lines. */
function splitReplyAnswer(answer: string): string[] {
  if (answer.startsWith(NOTE_PREFIX)) return [answer];
  const at = answer.indexOf(`\n${NOTE_PREFIX}`);
  return at < 0 ? [answer] : [answer.slice(0, at), answer.slice(at + 1)];
}

export function foldCodexQuestions(messages: AnyRecord[]): AnyRecord[] {
  const asyncCards = new Map<string, Card>();
  const syncCards = new Map<string, Card>();
  const dropped = new Set<AnyRecord>();
  const droppedCallIds = new Set<string>();
  let questionWaiting = false;

  for (const row of messages) {
    if (row.type === 'tool_use') {
      const callId = typeof row.toolCallId === 'string' ? row.toolCallId : '';
      // Only the sleep that comes right after a question is Codex waiting for the answer.
      if (questionWaiting && row.toolName === 'sleep' && callId) {
        dropped.add(row);
        droppedCallIds.add(callId);
      }
      questionWaiting = false;

      const input = readObjectRecord(parseJson(row.toolInput));
      if (!callId || !Array.isArray(input?.questions)) continue;
      if (row.toolName === ASYNC_TOOL) {
        const questions = input.questions.flatMap((value: unknown) => {
          const question = readObjectRecord(value);
          return typeof question?.title === 'string' ? [{
            question: question.title,
            options: Array.isArray(question.options)
              ? question.options.filter((label: unknown) => typeof label === 'string').map((label: string) => ({ label }))
              : [],
            multiSelect: false,
          }] : [];
        });
        const card = newCard(row, questions);
        asyncCards.set(callId, card);
        writeCard(card);
        questionWaiting = true;
      } else if (row.toolName === 'request_user_input') {
        const secret = new Set<number>();
        const questions: AnyRecord[] = [];
        for (const value of input.questions) {
          const question = readObjectRecord(value);
          if (typeof question?.question !== 'string') continue;
          if (question.isSecret === true) secret.add(questions.length);
          questions.push({
            id: question.id,
            question: question.question,
            header: question.header,
            options: Array.isArray(question.options) ? question.options : [],
            multiSelect: false,
          });
        }
        const card = newCard(row, questions, secret);
        syncCards.set(callId, card);
        writeCard(card);
      }
      continue;
    }

    if (row.type === 'tool_result' && typeof row.toolCallId === 'string') {
      const card = syncCards.get(row.toolCallId);
      const answers = card ? readObjectRecord(readObjectRecord(parseJson(row.output))?.answers) : null;
      if (card && answers) {
        card.questions.forEach((question, index) => {
          const entries = readObjectRecord(answers[question.id])?.answers;
          if (Array.isArray(entries)) record(card, index, entries.filter((entry: unknown): entry is string => typeof entry === 'string'));
        });
        writeCard(card);
      }
      continue;
    }

    if (row.type === 'user') {
      questionWaiting = false;
      const replies = readReplies(readObjectRecord(row.message)?.content);
      if (!replies) continue;
      let matched = false;
      for (const reply of replies) {
        // questionItemId is `["request_user_input_async", <call id>, <index>]`.
        const itemId = parseJson(reply.questionItemId);
        if (!Array.isArray(itemId) || itemId[0] !== ASYNC_TOOL || typeof reply.answer !== 'string') continue;
        const card = asyncCards.get(String(itemId[1]));
        const index = itemId[2];
        if (!card || !Number.isInteger(index) || index < 0 || index >= card.questions.length) continue;
        record(card, index, splitReplyAnswer(reply.answer));
        writeCard(card);
        matched = true;
      }
      // A reply that matches no card stays as the message it was.
      if (matched) dropped.add(row);
    }
  }

  const cards = new Map([...asyncCards, ...syncCards]);
  return messages.flatMap((row) => {
    if (dropped.has(row) || (row.type === 'tool_result' && droppedCallIds.has(row.toolCallId))) return [];
    const card = row.type === 'tool_result' ? cards.get(row.toolCallId) : undefined;
    if (!card) return [row];
    // An unanswered async card waits for its answer: no result yet.
    if (!card.answered && asyncCards.has(row.toolCallId)) return [];
    // The output only restates what the card shows; left in place, the shared
    // unification would read Codex's raw answer entries over it.
    return [{ ...row, uuid: `${row.toolCallId}_result`, output: '' }];
  });
}

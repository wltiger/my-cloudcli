# Spec: Compact for Codex sessions

Status: revised after spec review (codex-astra + agy-g4n, 2026-12-10). Route M. Research: `research-codex-compact.md` (live probes against Codex 0.174 app-server: `probe-compact.mjs`, `probe-fork.mjs`).

## Problem Statement

A Codex session in CloudCLI cannot be compacted. When the context gets long, the user has no way to shrink it from the web UI, while Claude sessions can (`/compact` and the Compact button in the token usage panel). On top of that, when Codex compacts on its own (auto-compaction), nothing shows in the chat, live or after a reload, so the user cannot tell that the earlier part of the conversation is now only a summary.

## Solution

Codex sessions get the same Compact entry points as Claude: the `/compact` command and the Compact button. Compact asks Codex itself to compact the thread. Every Compact, manual or automatic, shows as the same divider Claude uses: first "compacting…", then "Compacted · manual/auto · A → B tokens · time".

Codex cannot take extra instructions for its summary. So when the user types `/compact <focus>`, CloudCLI first sends Codex a short message that carries the focus text in a tag and asks for a one-line "OK", then compacts after that turn ends. That message and Codex's reply are hidden; the divider shows "focus: <text>" instead.

The user's own `/compact` is not shown as a chat bubble, for Codex and for Claude alike: the divider is the record, and a `/compact <focus>` puts its focus on the divider. The Compact entry points are hidden in a chat that has no session yet, for every provider.

A Compact asked for while Codex is answering waits in the queue (existing behavior for slash commands) and runs when the turn ends, because Codex interrupts a running turn when a compact starts. A session that is open in the Codex TUI at the same time (shared thread) is not compacted from the web this time: the user is told to use `/compact` in the TUI.

## User Stories

1. As a Codex user, I want `/compact` in the slash command menu of a session that has a Codex thread, so that I can shrink a long session the same way I do with Claude.
2. As a Codex user, I want the Compact button in the token usage panel of such a session, so that I can compact right when I see the context is large.
3. As a Codex user, I want a "compacting…" row while the compact runs, so that I know something is happening.
4. As a Codex user, I want that same row to turn into a divider with trigger, tokens before → after and duration, so that I can see what the compact did.
5. As a Codex user, I want the token usage display to show the number Codex reports right after a compact ends (it may be higher or lower than before), so that it matches the real context.
6. As a Codex user, I want auto-compactions inside a turn CloudCLI is running to show the same divider (marked auto) live, so that I notice Codex summarized my conversation.
7. As a Codex user, I want completed compactions (manual and auto) to show as dividers after reloading the page or opening the session from history, so that the record does not depend on having watched it live.
8. As a Codex user, I want `/compact <focus>` to pass my focus text to Codex before compacting, so that the summary has a chance to keep what I care about.
9. As a Codex user, I want that focus message and Codex's reply text hidden, and the divider to show "focus: <text>", live and after a reload, so that the chat stays clean.
10. As a Codex user, I want everything else in the focus turn (tool rows, question cards) shown as in any turn, so that nothing that really happened is hidden.
11. As a Codex user, I want a Compact asked for while Codex is answering to wait in the queue and run after the turn ends, so that my running turn is not interrupted.
12. As a Codex user, I want to see, edit and delete a queued Compact like any queued message, so that I can change my mind.
13. As a Codex user, I want a message I send while a compact (or its focus turn) runs to wait in the queue until it ends, so that it is not lost or hidden.
14. As a Codex user, I want Stop to work during a compact or its focus turn, and the row to then say "Compaction cancelled" (live), so that I keep control.
15. As a Codex user, I want a compact that fails to show "Compaction failed: <reason>" (live), so that I know it did not happen.
16. As any user, I want no Compact entry (menu or button) in a chat that has no session yet, so that I am not offered something that cannot work and no empty session is created.
17. As a Codex user whose session is also open in the Codex TUI, I want `/compact` from the web to be refused with "use /compact in the TUI", so that the TUI's running turn is never interrupted.
18. As a Codex user, I want my `/compact` not to show as a chat bubble, live or after a reload, so that live and history look the same.
19. As a Claude user, I want my `/compact` not to show as a chat bubble either, and `/compact <focus>` to show its focus on the divider, live and after a reload, so that both providers look the same.
20. As a Claude user, I want everything else about Claude's Compact (running row, numbers, summary, failure) to stay as it is.
21. As a user who queues a message and then `/compact` (or the other way round), I want the existing "cannot combine with a slash command" refusal to keep my input in the composer with a notice, so that nothing is lost.

## Implementation Decisions

- **Capability.** Codex reports `supportsCompact: true`. The two entry points (slash menu entry, token panel button) additionally require that the chat has a session; this gate applies to every provider. `/compact` still reaches the backend as message text.
- **Optimistic bubble.** The composer does not add the local optimistic user bubble for a `/compact` submit (any provider that supports Compact, with or without focus). The compaction row is the feedback. A provider without Compact sends `/compact` as plain text and keeps it in its history, so its bubble stays (code review decision, 2026-12-10).
- **Transport.** Every Codex `/compact` runs over app-server, whatever the caller: the browser path, and also a detached run (queued message dispatcher, `ws` null) — the intercept does not depend on `codexInteractiveBrowser`. It uses a spawned app-server for the run (the same `withAppServer` path as browser turns). If the session's thread is currently open in the shared daemon (`findSharedCodexThread` finds it), the run is refused with a clear message ("This session is open in the Codex TUI; use /compact there") and nothing is sent to Codex.
- **Backend intercept.** The Codex runtime recognizes a message that is exactly `/compact` or `/compact <focus>` (trimmed; focus = the rest, may span lines) before it would start or steer a turn:
  - The session must have a Codex thread; resume it first, as a normal turn does. No thread → refuse.
  - No focus: call `thread/compact/start` and follow the turn that it starts (the first `turn/started` on this thread after the call) as this run's turn, including for Stop (`turn/interrupt` / kill).
  - With focus: start a normal turn whose input is the focus message; when it ends, compact only if its final status is `completed` with no error (`interrupted`, `failed` or an error → no compact, and the run ends with that outcome).
  - A steer into a running focus turn or compaction turn is refused (the existing refusal path then queues the message). Match the refusal on the protocol's `activeTurnNotSteerable` error info as well as on the current text match.
- **Focus message.** One constant holds the template with a `{focus}` placeholder:
  ```
  Compacting next. Keep this in focus for the summary:
  {focus}
  Do not act on this. Just reply "OK".
  ```
  Code replaces `{focus}` with `<compact_focus>{text}</compact_focus>`. The text sent to Codex therefore has exactly one tag pair. Keeping the template in one constant is an implementation rule, checked in review, not an acceptance story.
- **Which user message is a focus message.** Live: the one the intercept sent. History: a user message containing a `<compact_focus>…</compact_focus>` pair **whose turn is followed directly by a compaction-only turn** (next turn holds a `ContextCompaction` item and no user message). Only then is it hidden, together with the assistant message text of its turn, and its focus attached to that compaction. Otherwise (focus turn stopped, user pasted a tag in normal chat) the message and its reply show as normal messages.
- **Hidden parts of the focus turn.** Only the user message and plain assistant reply text (`agentMessage` that is not an async question). Tool rows, async question cards and everything else are emitted as in any turn.
- **Trigger rule (live and history alike).** A compaction in a turn that holds no user message = `manual`; a compaction inside a turn that has one = `auto`. Live, the intercept's compaction turn is manual; a `contextCompaction` item inside a normal turn is auto.
- **Compaction row.** Built server-side like Claude's: the visible text is in `content` (e.g. `Compacted · manual · 23k → 26k tokens · 1.6s · focus: <text>`), with `compact: { phase, trigger, preTokens, postTokens, durationMs, error }` (+ optional `focus`) as metadata. The running row and the final row share one id (the compaction item id), so the final row replaces the running one even if other rows arrived in between. The runtime must pass `contextCompaction` `item/started` through (today's progressive-item filter drops unknown started items). Duration comes from the notification's outer `startedAtMs` / `completedAtMs` (live) or the rollout payload's outer `started_at_ms` / `completed_at_ms` (history); the item's own timestamps are optional.
- **Tokens.** `preTokens`: the thread's last known context usage before the compaction — the run's own last `thread/tokenUsage/updated` if one arrived, else the session's last recorded usage (the token-usage service reads it from the rollout). Missing → the row shows only the after number. `postTokens`: `last.totalTokens` of the `thread/tokenUsage/updated` that arrives inside the compaction (live); in history, the `token_count` event inside the compaction turn (it is written **before** the `ContextCompaction` completion line; the pre value is the last `token_count` before the compaction turn starts). The token usage display is pushed with `postTokens` as soon as the compaction completes, not only at turn end.
- **Stop and failure (live only).** On Stop during a focus turn or a compaction, the runtime updates the compaction row (if one was started) to `phase: 'failed'`, `error: 'cancelled'`, content `Compaction cancelled`, before the run ends. A rejected `thread/compact/start` or a failed compaction turn → `phase: 'failed'`, content `Compaction failed: <reason>`. History adds nothing new for these: the existing `Turn interrupted` / aborted note stays as it is.
- **History.** The Codex sessions reader learns the new rollout format: `event_msg` `item_completed` with item type `ContextCompaction` → the compaction row, with the rules above. The old `context_compacted` event keeps its current status note.
- **Claude.** Claude's history reader drops the `/compact` local-command user row and attaches its `command-args` (when not empty) as the focus of the next compaction boundary row. The Claude runtime attaches the focus of a `/compact <focus>` it was given to the boundary row it emits live. Nothing else about Claude's Compact changes.
- **Queue.** No change: a slash command submitted while a turn runs already goes to the queue with `waitFor: 'turn'` (it is never steered), and a slash command cannot be combined with another queued message (existing refusal, input kept).
- **Edit / Fork.** Codex Edit and Fork keep working for messages before a Compact; no anchor blocking is added (probe: forking at a turn before a compaction works and keeps only the history up to that turn).
- **Out of reach, accepted.** An auto-compaction inside a turn driven by the Codex TUI (shared thread) appears only when that turn ends and the history is reloaded, as all of that turn's content does today.
- **Out of reach, accepted (code review).** An ordinary queued Codex message is still sent by the dispatcher over the SDK exec path, so an auto-compaction inside that turn shows only after a history reload. Only `/compact` itself is forced onto app-server.
- **ADR.** ADR 0004 is marked superseded; a new ADR records that Codex Compact runs over app-server, why the focus is passed as a tagged message first, and why shared threads are refused.
- **Fork inventory.** `docs/fork-customizations.md` (+ `.zh-CN.md`): entry #22 (Compact) gains the Codex half, the hidden `/compact` bubble and the no-session gate; entry #44 notes the intercept. Ownership of each touched file is checked with `git cat-file -e upstream/main:<path>`; logic goes into fork-owned files where possible.

## Testing Decisions

- Test external behavior: what the runtime sends to the app-server and what normalized messages it emits; what the history readers return for a transcript; what the composer and the chat render. Not private helpers.
- Seams (existing ones, highest first):
  - **Codex runtime:** the fake app-server used by `codex-async-questions.test.ts` / `codex-sync-questions.test.ts`. The fake must hold a native thread so the run resumes it (the defaults have none). Cases: `/compact` → `thread/compact/start`, running then done row with the same id, tokens and duration, token usage pushed; `/compact focus` → focus turn input has exactly one tag pair, no focus message or reply text emitted, tool rows emitted, compaction row carries the focus; focus turn interrupted (status `interrupted`, error null) → no compact; auto `contextCompaction` inside a normal turn → auto row; Stop → `Compaction cancelled`; rejected compact → `Compaction failed: …`; no thread → refused; shared thread → refused with the TUI message; detached run (no ws) → still app-server.
  - **Codex history:** the sessions reader fed a rollout fixture based on `probe-compact-rollout.jsonl` (trimmed, ids and personal paths redacted). Cases: manual row with the right pre/post tokens; auto row; focus message and reply hidden when followed by a compaction turn, focus on the row; a tagged message not followed by a compaction stays visible; old `context_compacted` unchanged.
  - **Claude history:** `claude-compaction.test.ts` / `claude-sessions.test.ts` style: `/compact focus` command row dropped, focus on the boundary row; plain `/compact` row dropped.
  - **Frontend:** `compactCommand.test.ts` / composer tests: entry hidden with no session (Claude and Codex), shown with one; `/compact` submit adds no optimistic bubble. A render test of the compaction row (through `MessageComponent`, not only `normalizedToChatMessages`) shows the content text with focus and no summary toggle for Codex.
  - **Capability:** `provider-capabilities.service.test.ts`.
- Prior art: the tests named above.

## Out of Scope

- A setting for the focus template (one constant now).
- A setting for Codex's auto-compact threshold (`model_auto_compact_token_limit`).
- Showing Codex's summary text (stored encrypted).
- Compact from the web on a session open in the Codex TUI (refused); live display of compactions inside TUI-driven turns.
- More than one queued card (a slash command still cannot join another queued message).
- "Compaction cancelled" / "Compaction failed" in history (the existing turn-interrupted note covers it).

## Further Notes

- Probe facts: a compaction turn ≈ 1.7 s on a tiny thread; `thread/compact/start` returns `{}` at once; during a running turn it interrupts that turn (19 ms) and then compacts; after a compaction the reported context can be higher than before (22,823 → 25,618 on a tiny thread). The compacted rollout keeps user messages verbatim in `replacement_history`.
- A thread that a fork still references cannot be deleted (`forked history still references it`) — relevant only to test cleanup.

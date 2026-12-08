# Repository guidance

## User decisions in Codex

- Stay in ordinary mode. When the user needs to choose, the main agent should prefer the current session's `request_user_input_async`. If it is unavailable, ask in chat. A subagent hands its question to the main agent, which asks the user and relays the answer.
- Give each question a `title`. For choices, pass `options` as an array of strings with meaningfully different answers and put the recommendation first. Omit `options` for a text-only question. The UI provides free-form input, so leave out an explicit Other option. Use free-form input or a separate text question for notes, since the tool has no `note` field.
- Group decisions that can be made together. When several decisions have recommendations, show every recommended value and put `全部接受` (Accept all) first among the choices for the group. Use as many questions and options as the task needs, without applying Plan-mode limits.
- If the user needs to see a proposal, diff, or review before deciding, show the full material in chat and wait for their reply before opening the picker.
- After asking asynchronously, continue work that does not depend on the answer. Wait for an explicit answer before taking any step that requires the user's confirmation. A preselected option or silence gives no approval.

## Backend code

For every task that creates, modifies, refactors, or reviews backend code under `server/`, load and follow `$backend-module-standards` from `.agents/skills/backend-module-standards/SKILL.md`. Apply it only to backend code; do not impose those architecture rules on the frontend.

## Frontend code

For every task that creates, modifies, refactors, or reviews frontend code under `src/`, load and follow `$frontend-module-standards` from `.agents/skills/frontend-module-standards/SKILL.md`. Apply it only to frontend code; do not impose those architecture rules on the backend.

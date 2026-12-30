# CloudCLI UI

CloudCLI UI is a desktop/mobile web UI for driving CLI coding agents (Claude Code, Cursor CLI, Codex, OpenCode, Antigravity). It wraps each agent's own CLI/SDK and session storage rather than duplicating it.

## Language

**Project** (sidebar):
A directory that has ever had at least one CLI agent session in it. Discovered automatically from each provider's on-disk session transcripts on every sidebar refresh — never created manually, and never permanently excluded: new session activity in that directory always reintroduces it.
_Avoid_: Workspace, repo (a project maps 1:1 to a directory, not necessarily a git repo). Also distinct from an Antigravity project below, which is a provider-side record rather than a discovered directory

**Antigravity project** (provider-side):
An explicit named record in `agy`'s own store — an id, a display name, the folders it covers, its permission grants and its agent settings — created by a person in the Antigravity IDE or CLI and selected per run with `--project`. The inverse of a Project: a Project is a directory CloudCLI discovers, an Antigravity project is an entity the provider holds, and CloudCLI maps one onto the other by matching folder rather than creating a parallel set. It is also the only place a permission grant takes effect — a run that names a project carrying no grants has its grants cleared, including the ones stored globally.
_Avoid_: Project on its own — always say it in full. Also distinct from the directories one run is given, which `agy` calls its workspace

**Star** (project):
A per-project flag that only affects sidebar sort order — starred projects sort first. It is not a filter.
_Avoid_: Favorite, pin — reserve "favorite" for the Favorites filter below; don't use it for the raw flag

**Archive** (project):
A soft-hide: removes a project from the main list into the "Archive only" view. Automatically reverses itself the moment any new session activity is detected for that path — it is not a permanent exclusion, and has no relation to Star.
_Avoid_: Delete, hide, remove, exclude

**Favorites filter**:
A client-side view filter, scoped to the Projects tab, that shows only Starred projects. Distinct from Star (which only affects sort order) and Archive (which is a server-side soft-hide with auto-reactivation) — toggling it changes nothing about what's stored, only what's rendered.

**Reading text** (chat):
The text in a chat message a person actually reads word by word to follow the conversation: the message bodies themselves, and the questions, options and option explanations an agent puts to the user. Everything else in the message stream is _chrome_ — timestamps, token counts, status badges, button labels, keyboard hints, tool card summary lines — glanced at rather than read, and sized for density instead of legibility. Code, diffs and command output are their own category again: read closely, but sized as code rather than as prose. The distinction exists because only reading text follows the reader's chosen font size.
_Avoid_: Content, body text — both get read as "everything that isn't a control", which wrongly pulls in tool card summaries and command output

**Model preset**:
A saved combination of agent, model and reasoning effort that a person picks in one step when starting a session. It belongs to the user, not to a project or a device, and stays listed while one of its parts is unavailable.
_Avoid_: Favorite — reserved for the Favorites filter over projects

**Raw model id**:
The exact model string a provider's own CLI/SDK wrote into a session transcript — read verbatim, with no normalization applied.
_Avoid_: Model name — ambiguous with the friendly display label below

**Prettified label**:
A short, human-readable model label derived from a raw model id when it doesn't exactly match CloudCLI's own hardcoded model catalog. Only produced when the raw id matches a recognizable shape (known family + optional version); an unrecognized id falls back to displaying the raw id unchanged rather than a guessed label.
_Avoid_: Friendly name — reserve that term for the hardcoded catalog's own `label` field (a separate, exact-match code path)

**Tab** (main content):
One of the views the selected Project is worked on through — Chat, Shell, Files, Git, plus Browser and Tasks when available and one per enabled plugin. Scope differs per tab and is easy to get wrong: only Chat and Shell follow the selected session; Files and Git are project-scoped and don't change when the session does.
_Avoid_: Session tab — most tabs ignore the session entirely. Also distinct from the sidebar's Projects/Conversations tabs and the Settings dialog's tabs; when one of those is meant, name it explicitly
**Compact** (session):
Replacing the earlier part of a session's conversation with a model-written summary, so the session continues under the same session id, usually with far fewer context tokens (a Codex compaction of a short thread can report more). Provider-native; the summarized messages stay in the on-disk transcript. For Claude it is one-way with respect to Edit: those messages stop being addressable, so an Anchor from before a Compact no longer resolves. Codex keeps them addressable: Edit and Fork still cut at a turn from before a Compact (ADR 0016).
_Avoid_: Summarize, condense — summarizing is the mechanism, not the operation. Also distinct from Clear, which starts a different session rather than shrinking this one.

**Clear** (session):
Retiring the open conversation and continuing in an empty one. The retired session is left whole and Archived rather than emptied, and a new session takes over — so it is a session boundary, not a context operation, and nothing it contained becomes unreadable.
_Avoid_: Reset, wipe. Don't describe it as "clearing the current session": the current session is left untouched and a different one takes over.

**Edit** (session):
Replacing an already-sent message so the session continues from that point, keeping the same session id. Everything that followed the chosen message leaves the context without being deleted from the provider's own record. An Edit is inseparable from the send that performs it — there is no state in which a session is truncated and waiting for input. Whether it also restores tracked files to their state at that point is settled by the provider, not chosen per Edit.
_Avoid_: Undo, revert, rewind — all three read as "put the files back", and Rewind now names something narrower (below). Also distinct from Clear, which cannot preserve the session id.

**Rewind** (provider mechanism, not an operation):
One of the ways a provider reaches an Edit: the conversation is rolled back on the provider's own side before the run that follows. Only Codex works this way today, by branching its thread. OpenCode did too (`POST /session/{id}/revert`, then an ordinary resume — the only Edit that also restored tracked files) until its Edit was retired at the v1.37.7 sync. Claude resumes its transcript partway instead and rewinds nothing. Which one applies is the adapter's business, never the reader's.
_Avoid_: Using Rewind for anything a reader chooses. CloudCLI once offered a per-message Rewind control beside Edit; it was retired once Edit covered every provider. Decision records 0003, 0005, 0006 and 0007 still use that older sense and are read as history.

**Fork** (session):
Copying a session's transcript up to a chosen message into a **new** session with its own id, leaving the original untouched and still resumable. The branching counterpart to Edit: the same choose-a-message gesture, the opposite outcome for the session id.
_Avoid_: Branch, duplicate, copy — reserve those for git. Also distinct from Edit, which continues the same session instead of creating one.

**Transcript row**:
One line of a provider's own on-disk session record. Not the unit a reader sees: a single agent turn is written as several rows — reasoning, text, one per tool call — which CloudCLI renders as one message plus its tool cards. Only rows carry an identity the provider will accept back, and only where the provider accepts one at all — Antigravity numbers its rows and takes none of them back, which is what leaves it without Edit or Fork. The ids on rendered messages are CloudCLI's own.
_Avoid_: Line, entry, event

**Anchor**:
The transcript row an Edit or Fork is taken at, named the way its provider names it. Chosen by pointing at a message but never derivable from one: providers disagree about which row the same gesture lands on, and even about whether the named row is kept or dropped — OpenCode's own fork excludes it while its own revert includes it. A message with no anchor is one the operation cannot be performed on at all.

**Two kinds now travel on the same message**, and they are not interchangeable:

- `transcriptAnchorId` — provider-native, stamped by the provider's own session adapter. Claude's transcript-row `uuid`, Codex's enclosing `turnId`. This is what Edit addresses, and what upstream's Fork route takes.
- `anchor` — computed by this fork from the raw transcript rows, under a rule of its own per provider. It is what this fork's own anchor-based Fork route takes; that route has no caller since OpenCode's Fork was retired at the v1.37.7 sync, because Claude forks through upstream's route. It is always withheld at or before the last Compact boundary; `transcriptAnchorId` follows that rule only where the provider's own adapter applies it (Claude stamps every user row regardless — except a message steered into a running turn, an `attachment` row that gets neither, since it is part of the turn it joined).

One message can carry both at once — a Claude row does — so which field a message carries does **not** decide which backend performs a Fork. That is the provider's upstream fork capability (see `docs/adr/0011-opencode-forks-in-the-client-not-through-the-fork-facet.md`, superseded); Edit is the one gesture that still keys on a field, `transcriptAnchorId`, alone.
_Avoid_: Checkpoint, cut point, target. Also avoid calling either field "the anchor" without saying which — the two disagree about which row they name.

**Session archive** (session):
A reversible visibility state for a session. Archiving removes it from active
session lists while preserving its transcript and metadata; restoring puts it
back into active lists. It is not permanent deletion.
_Avoid_: Delete, hide, remove

**Permanent session deletion** (session):
An irreversible operation that removes the session record and its persisted
transcript when the provider storage allows it. It is a separate capability
from Session archive and requires explicit confirmation from an agent tool.
_Avoid_: Archive, clear, reset

**Agent session manager**:
An agent-facing MCP interface over CloudCLI's existing session APIs. It exposes
session metadata, normalized history, search, safe lifecycle mutations, and
export without accepting provider file paths or rewriting transcript rows.
_Avoid_: Transcript editor, provider storage clone

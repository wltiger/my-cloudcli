# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

CloudCLI UI (npm package `@cloudcli-ai/cloudcli`, formerly "Claude Code UI") is a desktop/mobile web UI for driving CLI coding agents — Claude Code, Cursor CLI, Codex, OpenCode and Antigravity — from a browser. It wraps each agent's own CLI/SDK and session storage (`~/.claude`, `~/.codex`, `~/.cursor`, `~/.gemini`, etc.) rather than duplicating it; changes made in the UI (MCP servers, permissions) are read/written directly to the agent's native config.

Frontend: React 18 + Vite + Tailwind, with an optional Electron desktop shell.
Backend: Express + `ws` (WebSocket) on Node 22+, mixed JS/TS mid-migration to TypeScript.

## Commands

```bash
npm run dev                # frontend (Vite :5173) + backend (:3001) concurrently
npm run server:dev         # backend only (tsx, no watch)
npm run server:dev-watch   # backend only, restarts on change
npm run client             # frontend only

npm run build               # build:client + build:server
npm run typecheck           # tsc --noEmit for both src/ and server/
npm run lint / lint:fix     # oxlint src/ server/
npm test                    # backend: node's test runner via tsx, globs server/**/*.test.{ts,js}
npm run test:client         # frontend: vitest under jsdom, globs src/**/*.test.{ts,tsx}

# run a single backend test file:
npx tsx --tsconfig server/tsconfig.json --test server/modules/git/tests/git.test.ts

npm run desktop:dev         # Electron shell against a running local dev server
```

A test file that calls `node:test`'s `mock.module()` (e.g. `server/modules/providers/tests/claude-runtime.test.ts`, which mocks the Claude Agent SDK's `query` export) needs the `--experimental-test-module-mocks` flag — already in `npm test`'s script, but add it by hand when running such a file directly via the single-file command above.

`npm test` and `npm run test:client` are separate suites — running only `npm test` skips every frontend test. Legacy `src/**/*.test.js` files (e.g. `src/utils/api.test.js`) match neither glob and are plain assertion scripts nothing runs.

`test:client` runs under **vitest** in a jsdom environment (`vitest.config.ts` + `vitest.setup.ts`), not the backend's `tsx` runner — so Vite's transforms apply and a module reading `import.meta.env` at module scope imports fine. Run one file with `npx vitest run src/modules/chat/tests/chatProviderModels.test.ts`. The config pins `VITE_IS_PLATFORM` to `'false'` so a developer's local `.env` cannot change the suite's shape; tests that care stub it per case. The `?.` guards on `import.meta.env` in `src/shared/utils.ts` (and the comment there explaining them) predate vitest and are now belt-and-braces rather than something the runner requires.

`postinstall` runs `scripts/fix-node-pty.js` (native module patch). `prepare` installs husky hooks; pre-commit runs `lint-staged` (oxlint on staged `src/**` and `server/**` files), commit-msg enforces Conventional Commits via commitlint.

## Shell gotchas (Windows + Git Bash)

The Bash tool is Git Bash. It rewrites `/d/...`-style paths into Windows paths **only in a program's argv**, which
produces two silent failure modes:

- **Inside a heredoc'd script body a Git Bash path is just a string.** `gh --body-file /d/tmp/map.md` works, but the
  same literal inside a `python - <<'PY'` or `node` heredoc raises ``FileNotFoundError: 'd:\c\Users\...'``. Write
  Windows paths (`d:/tmp/map.md`, `C:/Users/...`) in any script body.
- **Argv rewriting also mangles `rev:path` arguments.** `git cat-file -e upstream/main:.claude/CLAUDE.md` arrives as
  ``upstream\main;.claude\CLAUDE.md`` and fails with a bogus error, so the fork-ownership check this file mandates
  silently answers the wrong question. Use `MSYS_NO_PATHCONV=1 git cat-file -e "upstream/main:<path>"`.

Chain a rewrite and its publish with `&&`. A script that dies after `gh issue view ... > file` leaves the *unedited*
file in place, and an unchained `gh issue edit --body-file` then republishes the unmodified body - a no-op that reads
as success.

## node_modules: a running global CloudCLI instance pins the repo's native modules (Windows)

The global `@cloudcli-ai/cloudcli` install can be a junction into this repo (on this machine `C:\nvm4w\nodejs\node_modules\@cloudcli-ai\cloudcli` → `D:\code\opensource\claudecodeui`; check `npm root -g`). A CloudCLI instance running from that install (default port 3001) holds the repo's compiled `.node` files (bcrypt, better-sqlite3, node-pty, sharp) open in memory. On Windows a loaded `.node` image cannot be unlinked, so **`npm ci` while the instance runs fails with EPERM — and since `npm ci` deletes `node_modules` first, it leaves the tree half-deleted**: the running instance keeps working off its in-memory modules, but the repo is broken for the next start.

Before touching `node_modules`, check whether an instance is running: `Get-NetTCPConnection -LocalPort 3001`. If it is: use incremental `npm install` only (verified safe — it never deletes version-unchanged native packages); `npm ci` needs the instance stopped first, and that is the user's call since it is often their live app.

## npm test on Windows has a stable pre-existing failure set

`npm test` on Windows carries a stable set of backend failures that are unrelated to code or dependency versions (baseline-verified on this machine 2026-09-24 against a clean pre-upgrade tree): POSIX-slash path assertions, the `checkCredentials`/`withTempHome` isolation (Windows `os.homedir()` resolves via `USERPROFILE`, so the temp home is not actually isolated and reads the real `~/.claude`), `buildClaudeUserContent` with a symlinked cwd, plus two uninvestigated Claude runtime suites. A few more are load-flaky (heavy rounds only: `agent.routes` uncaughtException, `provider.routes` fetch failed, the transcript anchor test).

After any dependency change these failures come back identically and read like a regression. To attribute a new failure, diff the failure set against this baseline first — what is on the list is expected; what is not is what to investigate.

**Since v1.37.8, `npm test` never finishes on Windows** unless one upstream test is skipped: `cursor: a cancelled run is reported as stopped/aborted` (`provider-abort-notifications.test.ts`) kills only the `.cmd` wrapper of its fake CLI, the `node` child keeps the run open, and the whole suite waits forever (see `docs/pull-requests/PR09`). Run the full suite as `npx tsx --experimental-test-module-mocks --tsconfig server/tsconfig.json --test --test-skip-pattern="cursor: a cancelled run" "server/**/*.test.ts" "server/**/*.test.js"`. Two v1.37.8 upstream tests join the stable Windows set (path shape, not code): `chat-side-question`'s "the provider session id and project path come from the session row" (fork #24 lower-cases the path) and `agent.routes`' "reads no model catalog for a continued session of an unregistered provider" (a POSIX path resolved to `d:\...`). Load-flaky in full runs only, each passing alone: `chat-edit-send`, `provider-cli.service`, `opencode-side-question`'s fork-registry timing test; since v1.37.14 also `claude-side-question-hold`, `codex-cli`, `chat-edit-send-interrupt` and (client suite) `authTokenRefreshRemount`.

Four more files fail the same way on every tree checked 2026-12-08 (`sync/v1.37.12`, dev `30bf744c`, `9f615894`), uninvestigated: `agent-run-registration` (2), `plugin-git-failures` (2), `projects.db.integration` (1), `project-management.service` (1). To attribute a full-run failure, run each failing file alone (`--test <file>`) on the branch and on the commit before the change — a detached `git worktree` whose `node_modules` is a junction to this repo's works — and diff the `✖` names: what fails only on the branch is the regression, what fails only in the full run is load.

Two more files fail identically on dev `e676efbf` and `sync/v1.37.13` (2026-12-11), uninvestigated: `git-branch-diff.service` (1), `read-only-roots` (3). (`file-tree.service` was the third until 2027-01-02: its two symlink cases now make a junction, which Windows allows without extra rights, and pass.) One of the two Claude runtime suites above is `claude-turn-compatibility`: its "changed tool rules are enforced on the next tool use" expects `allow: []` and gets the six task tools fork #34 adds to `allowedTools` (a fork-owned test that never followed #34; it is in the backlog). For the attribution worktree, create the junction from PowerShell — `New-Item -ItemType Junction -Path <wt>\node_modules -Target <repo>\node_modules` (Git Bash's `cmd //c mklink /J` fails with "Parameter format not correct") — and before `git worktree remove`, delete the junction itself with `(Get-Item <wt>\node_modules).Delete()`, so the removal cannot reach the real `node_modules`.

**Two more files joined the set at the v1.37.14 sync (2026-12-22, dev `6512d22a`).** `file-tree.upload-limits.test.ts` is upstream's own new test (v1.37.14 #2000): its 3 upload cases pass but its `after` hook dies on Windows — `EBUSY unlink ...\auth.db` while deleting the temp fixture DB, so node:test reports one `hookFailed`; it fails alone too, so add it to the skip list or judge the file by its 3 cases. `image-attachments`' "buildClaudeUserContent reads image bytes into base64 blocks" fails alone on dev as well (the file is untouched since before the sync; the symlinked-cwd pair was already listed above).

**Running the backend and client suites at the same time needs a cap on both** (measured 2026-12-28, 16 cores, v1.37.15). Uncapped, the backend gave 57 failed + 13 cancelled; with `--test-concurrency=6` for the backend and `--maxWorkers=6` for vitest it gave 31 + 8, in about the same time (12 minutes), and the client suite matched its baseline exactly. Files seen failing only under load, each passing alone: `webhook-notifications.service` (8), `opencode-runtime`, `agent.routes` (all but its one stable case) and, uncapped, the Claude side-question and held-process suites.

**Since v1.37.15 a test that runs Claude with `model: 'default'` reads the developer's own Claude settings.** "Default" now resolves to `ANTHROPIC_MODEL` or the `model` in `~/.claude/settings.json`, so the result differs per machine (`claude-held-turn-reuse` failed only where the settings say `opus`). A test that cares which model runs must point `CLAUDE_CONFIG_DIR` at a temp directory and delete `ANTHROPIC_MODEL`, then restore both.

**`npm run test:client` has its own stable failures on `dev`** (baseline-verified 2026-11-27 against a clean snapshot of `dev` taken before the v1.37.10 sync — the identical set fails after it): 13 tests in two upstream-owned files. `src/modules/chat/tests/composerSendCleanupScope.test.ts` has 1 (now named "a side question asked for the sending chat after a chat switch leaves the open chat alone"; it still expects the background-work dialog on an ordinary send, which fork #31 replaced in v1.37.8 with "send first, ask only on a server refusal" — the test was never adapted); `src/modules/chat/tests/slashCommandArguments.test.ts` has 12 (a fetch-call count of 3 where 2 is expected, cause not investigated). Both are in the backlog. Judge a frontend run against these 13, not against zero. `src/modules/auth/tests/authTokenRefreshRemount.test.tsx` can fail once in a full run and passes alone (load).

## Local UI testing (dev server / browser automation)

The default auth DB lives at `~/.cloudcli/auth.db` and is shared with any other CloudCLI install (official npm package, other clones) on this machine — it holds the real user account and session data. **Never test against it.**

When starting the dev server to manually verify a UI change (e.g. via Playwright), point `DATABASE_PATH` at a **fixed, reused** project-local file — do not create a fresh throwaway DB per test run, and do not re-register an account each time. Re-registering + re-clicking through onboarding every run wastes effort for no benefit; the DB persists the account and onboarding-completion state across runs, so registration only has to happen once, ever.

```
DATABASE_PATH=.local/test-auth.db
```

`*.db` is already gitignored repo-wide, so no extra `.gitignore` entry is needed.

**First time only** (the DB file doesn't exist yet): start the server against it and register a fixed test account through the normal sign-up screen — e.g. username `testuser` / password `testpass123` (self-hosted mode allows exactly one account per DB, so pick credentials once and reuse them in every future run). The post-registration onboarding wizard's first step (Git Configuration) can get stuck when driven via automation (`Next` doesn't advance even with valid fields) — skip it by calling the completion endpoint directly with the account's JWT:

```bash
curl -X POST http://localhost:3001/api/user/complete-onboarding -H "Authorization: Bearer <token>"
```

**Every run after that**: the DB already has the account and completed onboarding — don't touch the login screen at all. Get a fresh JWT with one request, then seed it into the browser's `localStorage` (key `auth-token`, see `src/utils/api.js`) before the app's first render, so it loads already authenticated:

```bash
curl -X POST http://localhost:3001/api/auth/login -H "Content-Type: application/json" -d '{"username":"testuser","password":"testpass123"}'
# -> { "token": "..." }
```

In Playwright, set this before navigating (e.g. via `context.addInitScript` bound to the app's origin, or navigate once, `page.evaluate` to set `localStorage.setItem('auth-token', token)`, then reload) — the project list loads directly, no sign-in form, no onboarding wizard, every time.

Remember to stop the dev server and kill any leftover process on ports 3001/5173 afterward (`concurrently`'s SIGTERM doesn't always reach the child `tsx`/`vite` processes on Windows — check `netstat -ano | grep :3001` if a restart fails with `EADDRINUSE`).

In this environment `Get-NetTCPConnection` and `netstat -ano` can report a listener's PID as `0`; never pipe port-owner PIDs into `taskkill` unfiltered (PIDs 0 and 4 are the System process). Stop a dev server you started from a background shell through its task handle first, then find leftovers by command line and start time (`Get-CimInstance Win32_Process -Filter "Name='node.exe'"`) and kill those exact PIDs.

Windows reserves dynamic TCP port ranges; on this machine (2026-11-11) 5141–5240 was excluded, which covers Vite's default 5173. A `listen EACCES` on the Vite port means: pick a port outside `netsh interface ipv4 show excludedportrange protocol=tcp` (e.g. `VITE_PORT=5444`).

**Running multiple test/build agents concurrently:** give each its own `DATABASE_PATH`/`SERVER_PORT`/`VITE_PORT` so their dev servers don't collide — but that alone isn't enough. The MCP Playwright server shares one underlying browser/session across all callers in this environment, so concurrent agents driving it can land on each other's tabs mid-`evaluate` (observed: one agent's `localStorage` write/delete landing on a sibling's page). Each concurrently-running agent that needs real browser verification must launch its **own isolated browser instance** instead of relying on the shared MCP Playwright tools — e.g. drive `playwright-core` (or `playwright`) directly against the system's installed Chromium/Edge from a throwaway script, rather than the shared server. Sequential (one-at-a-time) testing can keep using the shared MCP tools as normal; this only matters when multiple agents are testing in parallel.

## Backend architecture (`server/`)

Backend code follows a strict feature-module layout enforced by oxlint (`eslint-plugin-boundaries`, bridged in via oxlint's `import` plugin — see `.oxlintrc.json`) — violations are lint **errors**, not style nits. Full rules: `.agents/skills/backend-module-standards/SKILL.md` (auto-loaded per `AGENTS.md` for any `server/` work).

- Each feature lives in `server/modules/<feature>/` (e.g. `auth`, `git`, `providers`, `websocket`, `database`, `plugins`, `taskmaster`, `worktrees`, `browser-use`). New backend module files must be TypeScript.
- Every module has an `index.ts` **barrel** exposing only its public API. Cross-module imports MUST go through that barrel — deep-importing another module's routes/services/internals is a lint error.
- Shared backend code lives only in `server/shared/{types.ts,interfaces.ts,utils.ts}` plus a few named files (`frontmatter.ts`, `claude-cli-path.ts`, `image-attachments.ts`). No module-local `types.ts`/`interfaces.ts`/`utils.ts`. Modules may only `import type` from `server/shared/types.ts` / `interfaces.ts` (runtime imports of those files are blocked).
- Routes stay thin: parse/validate input, call service(s), format the response. Business logic, filesystem, and subprocess work belongs in services.
- Tests live in `server/modules/<feature>/tests/`.
- Backend path alias: `@/*` → `server/*` (see `server/tsconfig.json`). Frontend alias: `@/*` → `src/*` (see `tsconfig.json` / `vite.config.js`) — the two `@` aliases are intentionally independent per side.
- `server/index.ts` is the composition root: builds the Express app, wires one shared WebSocket server (chat/shell/plugin-proxy) via `createWebSocketServer`, mounts every module's routes under `/api/<module>`, and starts the DB + session watcher + plugin processes on boot.

### Providers module (multi-agent abstraction)

`server/modules/providers/` is the adapter layer over the five supported CLI agents (`claude`, `codex`, `cursor`, `opencode`, `antigravity`). Each provider under `list/<provider>/` implements 7 facets — `runtime`, `models`, `auth`, `mcp`, `skills`, `sessions`, `sessionSynchronizer` — matching interfaces in `server/shared/interfaces.ts`, registered in `provider.registry.ts`.

**Read `server/modules/providers/README.md` before adding a provider or touching provider wiring** — it documents the full facet contract, file layout, per-provider MCP/skill/session-sync formats, a wrapper template, and the exact list of files to update in both `server/` and `src/` (it's kept current on purpose; don't duplicate its content here).

### Database

`server/modules/database/` wraps a `better-sqlite3` auth/sessions DB (`connection.ts`, `schema.ts`, `migrations.ts`, `init-db.ts`, `repositories/`). Path configurable via `DATABASE_PATH` env var; auto-migrates on `initializeDatabase()` at server startup.

## Frontend architecture (`src/`)

- `modules/<feature>/` — feature-scoped code (chat, git-panel, file-tree, shell, mcp, plugins, task-master, provider-auth, …). Modules carry their own `hooks/`, `context/`, `utils/` sub-structure; app-state hooks are per-module too (e.g. `modules/chat/hooks/useSessionStore.ts`, message reconciliation logic).
- `shared/` — cross-feature frontend code: utilities (`utils.ts`), the HTTP client wrapper for all `/api/*` calls (`api.ts`), constants, custom hooks (`hooks/`), React contexts (`context/`), and the TS type defs (`types.ts` holds the frontend `LLMProvider` union, kept in sync with the backend one).
- `modules/i18n/` — i18next setup; `locales/` holds per-language translation files (README/READMEs are translated into several languages too — keep `docs/README.md` as the source of truth and mirror significant changes to `docs/README.*.md` only if asked).

Vite dev server proxies `/api`, `/ws`, `/shell`, `/plugin-ws` to the Express backend (see `vite.config.js`); in production the Express server serves the built `dist/` directly (see `server/index.ts`).

## Plugin system

`plugins/` holds installable plugins (each can add a frontend tab, optional Node backend service, and RPC over `/plugin-ws`). Plugin lifecycle (install/enable/start/stop) is managed by `server/modules/plugins/`. See `plugins/starter/` for the reference shape; the public plugin API is documented at cloudcli.ai/docs/plugin-overview (referenced from `docs/README.md`).

## Electron desktop shell

`electron/` is an optional native wrapper (macOS/Windows) that can open CloudCLI Cloud or a locally-running/self-started CloudCLI server (`electron/localServer.js`, `electron/serverInstaller.js`). It is packaged separately from the main npm publish via `desktop:*` scripts and `electron-builder` config in `package.json`.

## Conventions

- Commit messages follow Conventional Commits (`type(scope): description`, imperative present tense) — enforced by commitlint on commit.
- Import order is enforced by `eslint-plugin-import-x` (bridged in via oxlint, see `.oxlintrc.json`) (`builtin → external → internal → parent → sibling → index`, blank line between groups) on both `src/` and `server/`.
- All Claude Code tools are disabled by default in the UI itself (a safety default for end users of the app, not for development in this repo) — enabled per-tool from Settings.

## Dispatched agents

**When a dispatched agent fails or comes back empty, report it and ask before changing anything.** Do not silently re-dispatch to a different label, model or runner — which agent does the work is the maintainer's call, and a substitution made on your own initiative looks like the same agent ran when it did not. Report what failed, what the evidence was, and offer the options (retry the same one, switch model, switch runner, drop it); wait for the answer.

This covers the whole class: an empty result file, a timeout, a rate limit, a `check` that reports no output. Note that some runners exit `0` with nothing written yet because the agent is *still working* (dispatching a subagent of its own, waiting on a long tool call) — look at whether it is still running before calling it a failure at all.

## Agent skills

### Issue tracker

GitHub issues on your fork (`wltiger/my-cloudcli`), not upstream (`siteboon/claudecodeui`). See `docs/agents/issue-tracker.md`.

### Backlog

Bugs and requests are collected in `docs/agents/backlog.md` via `/to-backlog`. When the user says 开工, read `~/.claude/skills/to-backlog/SKILL.md` and follow its Start work section.

### Syncing with upstream

Whenever asked to sync/merge/pull in the latest official source (`upstream/main`), or to check whether an upstream change affects one of this fork's own customizations, follow `docs/upstream-sync.md` (the step-by-step procedure) and `docs/fork-customizations.md` (the inventory of what diverges from upstream and why, with per-item merge-conflict guidance) — do not improvise the merge from scratch. Chinese translations: `docs/upstream-sync.zh-CN.md`, `docs/fork-customizations.zh-CN.md`.

**Keep `docs/fork-customizations.md` (+ its `.zh-CN.md` twin) current going forward.** Whenever a piece of work adds, extends, or removes a fork-specific customization (an opt-in setting, a behavior that deviates from upstream, anything that could conflict with a future upstream merge) — not routine bug fixes or upstream-aligned work — add or update its numbered entry as part of that same task, not as a separate followup. Merge multiple iterations of the same feature into one entry rather than appending a new one each time (see `docs/fork-customizations.md`'s own note on the chat-spacing entry for the pattern). Skip entries for things that don't actually diverge from upstream's own direction.

**Verify every fork-owned / upstream-owned label with `git cat-file -e upstream/main:<path>`** — success means upstream owns the file, failure means this fork created it. Never infer ownership from a file's name or the directory it sits in; a test named after an upstream module, or a fork's file placed beside upstream ones, reads the wrong way round. A mislabelled entry passes lint and tests silently and only surfaces during the next merge, pointing it at the wrong resolution.

### Reporting to upstream

**The bar is high and the default is not to submit.** When a bug, design gap, or validated finding surfaces that looks reportable to upstream (`siteboon/claudecodeui`) — including at the end of an upstream sync — follow `docs/upstream-pr.md` rather than improvising. Run its "Is this worth submitting at all?" triage *first*, before any duplicate check or drafting: the load-bearing question is whether *not* submitting costs this fork anything, and severity to upstream's users is explicitly not sufficient on its own. Findings that don't clear the bar still get written up under `docs/pull-requests/` with `Status: Won't submit — {reason}` — that's the expected outcome, not a failure. Chinese translation: `docs/upstream-pr.zh-CN.md`. Run this interactively; never submit via `gh` without the maintainer's explicit sign-off, and never argue them into submitting.

### Triage labels

Default 5-role vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`), unmodified. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout (root `CONTEXT.md` + `docs/adr/`, created lazily as needed). See `docs/agents/domain.md`.

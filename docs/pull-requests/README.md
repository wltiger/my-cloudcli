# Upstream Reports

Drafts of things reported (or considered for reporting) back to the official upstream repo, [`siteboon/claudecodeui`](https://github.com/siteboon/claudecodeui). Procedure and template: `docs/upstream-pr.md` (Chinese: `docs/upstream-pr.zh-CN.md`).

Entries are numbered locally and kept forever, including the ones that never ship — the duplicate check and verification work is reusable even when the answer is "don't submit".

**Standing bar for this fork: don't open an upstream report unless it's necessary.** Upstream's bottleneck is visibly review attention, not awareness — PRs #995, #1000 and #917 have sat open and unanswered since June–July 2026 — so every submission spends a scarce resource. The test that has actually decided these so far: *does this cost this fork anything?* A finding that upstream owns entirely, and that a fork customization already neutralises here, generally does not clear the bar.

| # | Title | Type | Status | Link |
|---|---|---|---|---|
| [PR01](PR01-vapid-subject-ios-push.md) ([中文](PR01-vapid-subject-ios-push.zh-CN.md)) | VAPID `sub` uses the reserved `.local` TLD, so APNs rejects every iOS push | Issue | Won't submit — costs this fork nothing (customization #10 fixes it here) | — |
| [PR02](PR02-file-tree-copy-path-double-toast.md) ([中文](PR02-file-tree-copy-path-double-toast.zh-CN.md)) | File tree "Copy Path" is dead on plain-HTTP LAN installs, and double-toasts on permission denial | PR | Won't submit — only bites plain-HTTP installs; fork already routes through the shared helper | — |
| [PR03](PR03-markdown-table-horizontal-scroll.md) ([中文](PR03-markdown-table-horizontal-scroll.zh-CN.md)) | Wide markdown tables compress instead of scrolling | PR | Won't submit — upstream just restyled these lines; the width bounds are untested tuning | — |
| [PR04](PR04-browser-runtime-install-directory.md) ([中文](PR04-browser-runtime-install-directory.zh-CN.md)) | Browser runtime installs where it is never resolved | — | Won't submit — already reported upstream (#995, #1000, #917) | — |
| [PR05](PR05-page-title-frozen-on-conversations-tab.md) ([中文](PR05-page-title-frozen-on-conversations-tab.zh-CN.md)) | Page title stops updating on the Conversations / Archive sidebar tabs | Issue | Won't submit — cosmetic, zero fork cost, needs an upstream design decision. **Duplicate check not run** | — |
| [PR06](PR06-held-process-released-every-turn.md) ([中文](PR06-held-process-released-every-turn.zh-CN.md)) | Each new turn releases the held Claude process, so background work cannot survive a follow-up turn | Issue | Won't submit — the fix needs upstream to reverse a deliberate design. **Duplicate check not run** | — |
| [PR07](PR07-opencode-orphan-servers-on-windows.md) ([中文](PR07-opencode-orphan-servers-on-windows.zh-CN.md)) | Orphaned `opencode serve` processes are only reaped on Linux | Issue | Won't submit — identical to upstream, costs this fork nothing, evidence not measured | — |
| [PR08](PR08-detached-run-replies-not-live.md) ([中文](PR08-detached-run-replies-not-live.zh-CN.md)) | A reply the server sends on its own does not stream to a tab that has the session open | Issue | Won't submit — fixed here (#31), evidence not measured in a browser, fix is upstream's design call | — |
| [PR09](PR09-cursor-cancel-test-hangs-on-windows.md) ([中文](PR09-cursor-cancel-test-hangs-on-windows.zh-CN.md)) | A cursor cancel test never finishes on Windows, so `npm test` hangs | Issue | Won't submit — worked around with a skip flag, fix is upstream's design call | — |
| [PR10](PR10-ordered-list-two-digit-marker-clipped.md) ([中文](PR10-ordered-list-two-digit-marker-clipped.zh-CN.md)) | Ordered-list markers of two digits stick out past the list's left edge | PR | Won't submit — one-line fix is cheap to carry; at upstream's defaults the marker stays on screen (duplicate check not run) | — |

## If you revive one of these

Re-verify before doing anything else. Every entry cites line numbers against a specific upstream commit (`677b7ba`, v1.37.2) — code moves. PR05 in particular never had its duplicate check run, because the decision not to submit came first; `docs/upstream-pr.md` requires that search before drafting.

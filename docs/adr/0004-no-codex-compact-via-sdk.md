---
Status: superseded by ADR-0016 (2026-12-10) — browser chats already run over app-server, the revisit condition this record named, and Codex Compact now uses `thread/compact/start` there. The OpenCode side channel it mentions was retired at the v1.37.7 sync.
---

# No Codex compact - the SDK does not expose it and app-server is not worth adopting for one feature

Codex can compact: the `codex app-server` JSON-RPC protocol carries `thread/compact/start` plus a compaction notification. But `@openai/codex-sdk`, which the Codex runtime drives, exposes none of it in any published version checked - 0.147.0 (installed), 0.149.0 (latest stable) and 0.150.0-alpha.6 (latest preview) all present the same four-method surface of `startThread`/`resumeThread`/`run`/`runStreamed` over `codex exec --experimental-json`, one process per turn. Reaching compaction therefore means speaking app-server, a protocol Codex itself marks `[experimental]`. Compact is not offered for Codex sessions.

**Considered Options**: spawning a short-lived `codex app-server` purely to compact, leaving the `codex exec` main path untouched - the same side-channel shape adopted for OpenCode, and still the way to do this if it is revisited; rejected for now because the protocol is marked experimental and was not verified here, whereas OpenCode's equivalent is a stable documented HTTP endpoint. Moving the Codex runtime's transport to app-server wholesale - rejected as far more risk than one convenience feature earns. Revisit if the SDK exposes compaction, or if some other requirement already moves the Codex runtime onto app-server.

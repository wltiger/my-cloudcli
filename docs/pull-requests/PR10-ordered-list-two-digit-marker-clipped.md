# PR10: Ordered-list markers of two digits stick out past the list's left edge

**Status:** Won't submit — the fork's one-line fix is cheap to carry, and at upstream's own defaults the marker stays on screen
**Type:** — (would have been PR)
**Target:** `siteboon/claudecodeui`
**Found:** 2026-11-29, reported by the maintainer while syncing this fork to v1.37.11

## Duplicate check

Not run — the decision came first (see below).

## Background

The maintainer saw ordered lists in chat messages lose the tens digit from item 10 on ("0." "1." "2."), on a phone with the fork's larger reading font. The list style is upstream's, unchanged since #1037 (2026-07-29), and unrelated to the v1.37.11 sync.

## Evidence

- **Code trace:** `src/modules/chat/transcript/Markdown.tsx:278` renders `ol` with `list-outside list-decimal … pl-5`. An outside marker is drawn to the left of the `li` box, so it has exactly the list's left padding to fit in, and `pl-5` is a fixed 20px whatever the font size.
- **Measured** (headless Edge, 390px viewport, a 12-item list injected into a rendered message with the same classes; item 10's marker measured by rendering "10. " in the `li`'s font):

  | font size | marker "10. " | past the list's left edge | marker left edge in the viewport, spacing compact / none |
  |---|---|---|---|
  | 14px (`prose-sm`) | 21px | 1px | 11px / −1px |
  | 16px | 24px | 4px | 8px / −4px |
  | 18px | 27px | 7px | 5px / −7px |
  | 20px | 30px | 10px | 2px / −10px |

  Negative = starts off screen; a screenshot at 20px / none shows "0." "1." "2.".
- **Fix, measured:** `pl-5` → `pl-[1.625em]` (Tailwind Typography's own default `ol` padding, scaling with the font). Every size above then keeps the marker 1.8–2.5px inside the list's edge and on screen. A three-digit marker ("100. ") would still not fit — not measured, inferred from the 1.5em two-digit width.

## Decision (2026-11-29)

Won't submit. The cost test decides it: the fork carries the fix as a one-class change on a line upstream has not touched since July, so not submitting costs a sync nothing in practice. At upstream's defaults (14px, `px-2` mobile padding) the overflow is 1px and the marker stays on screen; it becomes visible through this fork's own reading-size and spacing settings. Revisit if upstream adds larger reading sizes or removes the transcript's side padding, or if this line starts conflicting on syncs.

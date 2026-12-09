# Lot 13C bis — journal readiness for future score (13C quater)

Future score (not implemented here):
- −3 per failed move
- −2 per requested hint
- −10 on reveal
- Independent history per line (`fileId:pathId` [+ `contentRevision`])

## What the current ledger actually keeps

| Signal | Stored today | Count fidelity | Line attribution |
|--------|--------------|----------------|------------------|
| Errors on a ply | `OpeningMoveAttemptEvent.wrongCountOnPly`, `attemptsOnPly` | **Yes** — retries on the same ply can be > 1 (Play via `wrongAttemptsByPly`) | Events carry `line.fileId` / `line.pathId` / `contentRevision` |
| Distinct error plies | Session `wrongLegal` + `lineSignalsFromEvents` | Counts **plies with ≥1 error**, not raw retries | Multi-line slice uses **events only** |
| Hints on a ply | `hintUsed` boolean on events; Play `hintPlies` is a **Set** | **No** — multiple hints on the same ply collapse to one flag | Same as errors after 13C bis isolation |
| Reveals | `revealed` / outcomes + session `revealedCount` / `fullSolutionRequested` | Per-ply reveal flag; line reveal is session `fullSolutionRequested` | Multi-line: `fullSolutionRequested` kept only if that line has reveal events |
| Interrupt / abandon | Session `status` | Interrupt after reveal stays non-evaluable; reveal events remain | Yes |
| Variant changes | Session `bifurcation` (+ Lot 04 credits) | History on bifurcation object; **lineIds stay plain pathIds** after fromPlay fix | Do not re-inject composite keys into `lineIds` |
| Retries (whole exercise) | New session id when remounted / path changes | Immediate same-path replay may still share lifecycle (known residual) | Per session |

## Classification vs future score

- Pedagogical categories (perfect / corrected / assisted / revealed) use **exclusive priority** and **ply-problem counts**.
- Do **not** confuse “positions that hurt” (`wrongLegal` / `hintsUsed` ply counts) with “raw penalty units” (`sum(wrongCountOnPly)`, future per-hint counters).
- 13C quater should read **events** for −3/−2/−10, not invent missing historical hint multiplicities.

## Identity rules (post-fix)

- Dedup / SRS / stats: `fileId:pathId` via `openingStatsLineKey` (+ revision in mastery keys).
- Legacy composite `lineIds` entries are normalized with `resolveSessionLineRefs` — two files sharing `pathId` stay distinct.
- Mono-line may recover session help counters when events omit legacy flags.
- Multi-line never `Math.max`s session globals onto a sibling line.

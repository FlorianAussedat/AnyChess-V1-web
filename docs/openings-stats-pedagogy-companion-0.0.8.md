# Openings stats — pedagogical companion (0.0.8)

Stacked on PR #180 (`d43e5a1`). Draft only — no merge / APK / main / Dev.

## Product goal

Turn openings statistics into a **learning companion**: understand how attempts went, where errors are, and what to train next — not a technical reporting dashboard.

## Audit — ledger capabilities

| Need | Available in ledger? | Notes |
|------|----------------------|-------|
| Perfect / errors / reveals | Yes | `qualifyOpeningSession` already priority reveal > help > errors > perfect |
| Hints / « assisted » | Counters exist; **not emitted** by Recite/Play today | Orange category reserved; no invented historical hints |
| Individual reveal vs full solution | Partial | Play `revealedContinuation` → `fullSolutionRequested`; Recite = null (unknown) |
| Wrong SAN / expected SAN | Partial | Play often has `proposedSan`; Recite now stores `playedSan` → `proposedSan`; legacy may lack detail |
| FEN before ply | Rare historically | Reconstruct from path SANs when possible; else « Détail non disponible » |
| Feeling | New optional field | Additive on session JSON; schemaVersion stays 1 |

## Formulas

| Indicator | Formula |
|-----------|---------|
| Result category | Exclusive: revealed > assisted > corrected > perfect (`classifyExerciseResult`) |
| First-try precision | first-try correct user plies / evaluable presented plies (one per ply) |
| Unaided exercises | (perfect + corrected) / evaluable finished exercises |
| Perfect exercises | perfect / evaluable finished exercises |
| Frequent errors | unchanged: ≥3 distinct presentations |

## Three reading levels

1. **Overview** — repertoire, first-try + unaided, 20-cell four-color history, what to work now  
2. **Line sheet** — pedagogy slots, 10 attempts + distribution, rates, frequent errors, Play/Recite  
3. **Attempt detail** — counters, feeling, error list + board  

## Feeling

Optional; `session.feeling`; never changes category, validations, mastery, or SRS.

## Pixel checklist

See `docs/openings-stats-pedagogy-companion-pixel-checklist-0.0.8.md`.

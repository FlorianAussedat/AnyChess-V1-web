# Pixel 8 Pro checklist — openings stats reliability / UX (0.0.8)

Automated tests do **not** replace this device recipe. Validate on a real Android Preview build after this PR is integrated (no APK from this PR alone).

## Prerequisites

- Preview APK built from a SHA that includes this corrective PR.
- Same account / repertoire used for vc17 recipe if comparing continuity.
- Offline + online passes.

## Data reliability

- [ ] Finish one line with 10/11 first-try → ~91 %, 0/1 perfect, one red cell, no frequent error.
- [ ] Finish seven distinct lines (3 perfect) → 7 distinct lines, 7 exercises, 3 perfect, ~43 % integral, 7 history cells.
- [ ] Same line ten times (1 perfect) → 1 distinct line, 10 exercises, 10 %, 10 cells.
- [ ] Three finished + two interrupts → denominator 3; interrupts not red failures.
- [ ] Smart review / multi-line session → each finished line recorded once; history matches calendar.
- [ ] Three misses on same ply in one presentation → not frequent; three presentations → frequent with chess notation (e.g. `11…e5`).
- [ ] Overview, line sheet, recent lines, charts, period compare, modality agree on the same filters.
- [ ] Unknown-modality history shows « entraînement enregistré — modalité inconnue » (never « never trained »).
- [ ] No raw `{count}` / `{needed}` / `{acquired}` / `{total}` / `{percent}` in FR or EN.
- [ ] « Aujourd’hui » / « Hier » match local device date after cloud re-sync.

## UX

- [ ] Line sheet fits a readable first scroll on Pixel 8 Pro (margins, hierarchy, two primary metrics).
- [ ] Overview hides empty « what to work on » zeros; beginner hint when no acquisition yet.
- [ ] Board bars use absolute % width (84 % bar ≠ full width solely because it is max).
- [ ] Play primary / Recite secondary / Reset confirmation secondary.
- [ ] PGN import still works (no regression of vc17 fix).
- [ ] SQLite persistence survives kill + cold start offline.

## Out of scope (must remain unchanged)

- [ ] Four pedagogical states, 3×18 h validations, SRS intervals.
- [ ] No AsyncStorage fallback for migrated corpus.
- [ ] No schema bump unless strictly required (this PR: none).

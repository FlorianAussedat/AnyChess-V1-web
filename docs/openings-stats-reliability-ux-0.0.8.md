# Openings stats reliability + UX (0.0.8) — corrective after Preview vc17

## Scope

Corrective work after Pixel 8 Pro recipe on Preview vc17 (`5c2ddc6`).
No new statistics features. No SQLite architecture change. No pedagogy / SRS rule changes.
Draft PR only — no merge, no APK, no `main` / Dev changes.

## Root causes confirmed

### 1. 83 % vs 91 % on a single finished attempt

**Cause:** two denominators for first-try rate.

- Headline / event-based rate used **presented / resolved user plies** → `10/11 = 91 %`.
- Session aggregates (last / best / some history rows) used **`expectedUserMoves`** when it was larger than what was actually presented → `10/12 = 83 %` (historical inflate).

**Fix:** one formula everywhere:

`firstTry = firstTryCorrect / max(presentedUserMoves, resolvedUserMoves)`  
(never inflate with unused `expectedUserMoves`).

Same source of truth for overview, line sheet, recent lines, visual history, charts, period compare, modality, folders.

### 2. « 33 coups » vs « 4 coups » unclassified

**Cause:** unit mix-up across two sections.

- Board/blind block counts **unclassified historical moves** (review sessions without a resolvable board presence) → e.g. 33 moves.
- Modality performance block counted **unclassified sessions** but the UI reused a **« coups »** label → e.g. 4 **sessions** shown as moves.

**Fix:** modality copy uses `statsModalityUnclassifiedSessions` (« entraînement(s) … modalité inconnue »). Unclassified history is never silently assigned to with/without board.

### 3. Distinct lines worked (7) vs finished exercises (1) / one history cell

**Cause:** multi-line training sessions (smart review / chain) were stored as **one session** containing several lines, while visual history and perfect-attempt rates counted **sessions**, not **per-line exercise attempts**.

Interrupted / abandoned attempts also inflated « worked » style counters without producing evaluable finished exercises.

**Fix:** `expandExerciseAttempts` projects **one attempt per line** inside a multi-line session. Visual history, integral success, and « exercices terminés » use these attempts. Voluntary interrupts are **not** failed red cells; they stay in detailed history only.

## Definitive indicator formulas

| Indicator | Formula | Notes |
|-----------|---------|--------|
| First-try success | `positions first-try correct / evaluable user positions presented` | One count per presented ply; opponent plies excluded |
| Integral success | `perfect finished attempts / evaluable finished attempts` | Help, error, or reveal ⇒ not perfect |
| Distinct lines worked | distinct `(fileId, pathId)` among evaluable finished attempts in period | |
| Completed exercises | evaluable finished **attempts** (per line) | ≠ training session when session has several lines |
| Frequent error | same ply missed in **≥ 3 distinct presentations** | Multiple misses in one presentation count as one |
| Interrupt | not a finished failed attempt | Visible in detailed history only |
| Unknown modality | historical session without resolvable board presence | Shown as unclassified — never invented |

Pedagogy unchanged: four states; three independent validations; 18 h gap; SRS coefficients untouched.

## UX changes (summary)

- Line sheet: identity → pedagogy slots → two primary rates → visual history → compact modality → frequent errors → primary Play / secondary Recite / reset secondary.
- Overview: repertoire → performance → what to work on (non-empty only) → recent exercises → merged board modality → recent lines → link to by-opening.
- Absolute bar scale 0–100 % (not relative to the larger of two values).
- Local calendar day for « Aujourd’hui » / « Hier ».

## Automated validation

See `artifacts/mobile/lib/openingPedagogy/__tests__/statsReliabilityScenarios.test.ts` (scenarios A–G + 83/91 + FR/EN interpolation).

Device validation (Pixel 8 Pro) remains manual — checklist in
`docs/openings-stats-reliability-ux-pixel-checklist-0.0.8.md`.

# Openings stats — visual history, discovery, calendar (0.0.8)

Stacked on pedagogy PR #175. Ledger + pedagogical projection remain the source of truth.
No second history DB, no SRS / pedagogical threshold changes.

## Formulas

| Indicator | Formula |
| --- | --- |
| Répertoire acquis | `acquired / total lines` in scope |
| Répertoire découvert | lines with ≥1 exploitable pedagogical presentation (or limited historical Learning evidence) / total |
| Exercices parfaits (Q6=B) | perfect completed evaluable sessions / completed evaluable sessions |
| Coups corrects 1er essai | first-try correct ply presentations / evaluated ply presentations |
| Bientôt acquises | `learning` lines with exactly `independentRcaCount === 2` (not consolidate) |
| Comparaison de période | same filters; previous window of equal duration; rate deltas in **percentage points** |
| Intensité calendrier | daily activity volume (sessions with real work), fixed buckets 0 / 1–5 / 6–11 / 12–19 / 20+ |

## UX sample thresholds (not statistical guarantees)

- Perfect-attempt rate: « Peu de données » when denominator `< 10`
- First-try rate: « Peu de données » when denominator `< 30`
- Charts: require ≥2 non-empty temporal points

Centralized in `artifacts/mobile/lib/openingPedagogy/uxThresholds.ts`.

## Visual history rules

- Default last 20 (global) / 10 (per line) completed **evaluable** exercises
- Green ✓ = perfect; soft-red ✕ = completed with error/help/reveal
- Voluntary interruptions / non-evaluable sessions excluded from the strip
- Never pad empty cells

## Offline / compatibility

- Aggregates only from existing sessions + events ledger
- Compatible with #174 folder import; no mastery reset; binary Learning writes stay off

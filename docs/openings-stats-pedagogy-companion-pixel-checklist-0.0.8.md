# Pixel 8 Pro checklist — pedagogical companion (0.0.8)

Manual device validation after a Preview build that includes this PR + #180.

## Classification & history

- [ ] Perfect / corrected / assisted / revealed colors consistent on bilan, strip, line sheet, attempt detail
- [ ] 10-attempt strip legend counts match cells
- [ ] Interruptions are not red failures
- [ ] Insufficient historical data not forced into a success color

## Rates

- [ ] Overview shows first-try + unaided with denominators
- [ ] 3 perfect + 3 corrected + 2 assisted + 2 revealed → 60% unaided, 30% perfect
- [ ] Same filters ⇒ same numbers across overview / line / charts

## Errors

- [ ] Tap cell → attempt detail with real wrong/expected SANs when available
- [ ] Legacy attempt without detail shows « Détail non disponible… »
- [ ] Frequent errors still require ≥3 presentations; single miss only in attempt detail

## Feeling

- [ ] Optional; can continue without selecting
- [ ] Selection persists after kill/restart
- [ ] Does not change result badge, validations, or SRS due date

## Recommendations

- [ ] Empty categories hidden
- [ ] Beginner sees discover-new-lines emphasis
- [ ] Filters (side/folder) respected

## Non-regression

- [ ] PGN import, SQLite offline, smart review, FR/EN, tree

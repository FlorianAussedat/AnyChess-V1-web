# Openings hub load — Pixel checklist (0.0.8)

Draft PR validation only. Do **not** merge or build an APK until this checklist is signed off.

## Root cause (before)

The Openings hub gated the entire mode-card body on `useRepertoireLibrary().ready` **and** `usePersonalPgnAccess().ready` (`sessionReady`).

`sessionReady` was only set in `CloudSyncEngine.hydrate()` **after** `await this.sync()`, so a slow or large remote sync (stats shards included) blocked Review / Learn / Stats / Tree cards for several seconds on Pixel, even though those cards are static navigation.

Warm returns also looked cold because `useRepertoireLibrary` always started with `ready: false` instead of seeding from `repertoireService`’s in-memory snapshot.

## Optimisations

1. Hub paints mode cards immediately; repertoire/session only gate empty-state, guest lock, and a soft loading row.
2. `hydrate()` sets `sessionReady` after local workspace restore, before remote `sync()` (background sync + `libraryRevision` invalidation unchanged).
3. `useRepertoireLibrary` seeds from `peekSnapshot()` / `hasCachedSnapshot()`; concurrent `ensureLoaded` remains deduped.
4. Stats dashboard, opening tree, Stockfish and Vosk stay on their own routes (unchanged deferral).
5. Manage CTA stays on `access.signedIn` only (user is set before early `sessionReady`); guests never see it during hydrate.

## Lab measurements (Node / instrumentation)

| Phase | Before (hub gate) | After (expected) |
| --- | --- | --- |
| Shell (title + mode cards) | Blocked until sync + repertoire ready (multi-second on Pixel) | Immediate first paint; soft row only while library loads |
| Warm return (cached repertoire) | Full-screen spinner again | Cards from cache; `< 300 ms` target |
| Cold local repertoire load | Hidden behind hub spinner | Localized soft loading; local data not waiting on remote |
| `sessionReady` vs remote sync | Ready only after `sync()` | Ready before slow `listDocuments` completes (unit-covered) |
| Stats / tree / engines on hub | Not mounted | Still not mounted |

Device timings for the Pixel column should be filled during the recette below (`markOpeningsHubPhase` / soft loading row).

## Cache invalidation (risks)

| Event | Mechanism |
| --- | --- |
| Import / delete / rename / move / train writes | `repertoireService` mutates + hook `bump()` |
| Cloud sync document change | `libraryRevision` → `discardCachedSnapshot()` + refresh |
| Account switch | same revision/user subscription path |
| Sign-out / workspace park | `discardRepertoireCache()` |

Risk: brief soft-loading flash if revision bumps while viewing hub — acceptable; never keep stale folders after discard.

## Automated tests

- `lib/openings/__tests__/openingsHubLoadPerf.test.ts`
- Existing empty-state + cloud sync coverage
- `npm run typecheck` + full `npm test` in `artifacts/mobile`

## Pixel validation

- [ ] Cold start → Openings: title + four mode cards visible without multi-second blank body
- [ ] Soft “Chargement du répertoire…” appears only while local library is still loading
- [ ] Warm return to Openings feels instant (no full-screen spinner)
- [ ] Airplane mode: local repertoire / cards still usable
- [ ] Slow network: cards appear before sync finishes
- [ ] Empty repertoire: empty state after ready (not stuck on cards forever)
- [ ] Large repertoire + large history: JS thread remains responsive on hub
- [ ] After training / import / delete: counters and manage list refresh; no durable stale data
- [ ] Account switch: previous account repertoire does not linger
- [ ] Review / Learn / Stats / Tree / Stockfish / Vosk / offline still behave as before

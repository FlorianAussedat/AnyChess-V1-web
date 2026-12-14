# Storage Lab vc6 — faux négatif `integrity_after_reopen`

## Symptôme (Pixel, vc5, git `cb5f786…`)

Matrice 0 partie : migration **réussie** (backend `sqlite_v1`, digests, `integrity_check=ok`, `games=0`, `folders=2`), mais `integrity_after_reopen` **failed** avec `verify=false`.

## Cause

```ts
verifyOk = verifiedTarget === digests2.target && lengthOf(lib) === n;
```

`lengthOf(lib) = 1 + folders + games + deleted` (enregistrements de migration), **pas** le nombre de parties.

Pour n=0 avec 2 dossiers + 2 tombstones : `lengthOf ≥ 5` ≠ `0` → faux négatif même si `verifyRows` a réussi.

## Correctif

- Assertions décomposées (`evaluateIntegrityAfterReopen`) : games / folders / migratedRecords / digests / FK / integrity / backend / annotations
- Comparer `lib.games.length` (et compteurs SQL) à `n` — **sans** changer `lengthOf` ni `verifyRows`
- Tailles : plus de double `0` ; chronométrage de phases réel ; scénarios négatifs étiquetés ; diagnostics d’intégrité non écrasés par corrupt
- PSS : non instrumenté (pas de module `Debug.MemoryInfo`) — recette mémoire **non validée** ; tailles SQLite/WAL en best-effort

## Tests

0 / 100 / 1000 parties (dossiers + tombstones) ; tamper jeu / compteurs → reste rouge.

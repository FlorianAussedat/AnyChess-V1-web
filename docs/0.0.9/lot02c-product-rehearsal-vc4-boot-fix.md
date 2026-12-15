# Storage Rehearsal vc4 — Interblocage SQLite / façade KV

## Symptôme (vc3 / Pixel)

Splash AnyChess indéfini. Pas d’écran Stockage protégé, pas d’erreur visible.

## Cause racine démontrée

`defaultKeyValueStorage` = `OpeningsCorpusKeyValueStorage(rawAsyncStorage)`.

Chaîne :

1. `db.withTransaction(inspect)` (file Expo / `BEGIN IMMEDIATE`)
2. `identity(kv, owner)` → `kv.getAllKeys()`
3. La façade corpus appelle `getOpeningsSqliteDb()` (même connexion **non scoped**)
4. `readKvDoc` / `listKvKeysByPrefix` s’enfilent **derrière** la transaction → hang permanent

Seconde chaîne : dans la TX de préparation, `source(kv, proof)` → `getItem(gameLibrary)` → `legacyItem` → nouveau `withTransaction` sur la même file.

Les tests MemoryKV / fixtures Lab ne reproduisent jamais ce chemin.

## Reproduction

`rehearsalBootVc4Deadlock.test.ts` :

- Assemblage produit : `ExpoOpeningsSqlDatabase` (queue) + façade corpus
- `identity(facade)` dans `withTransaction` → timeout 400 ms (hang)
- Après correctif : `migrateSynthetic(facade)` se termine (unwrap raw)

## Correctif

- `resolveMigrationKeyValueStorage` / `getFallback()` — unwrap façade → raw
- `migrateSynthetic` / bootstrap / session rehearsal utilisent le KV raw
- `workspaceRecovery.guard` unwrap avant `identity`
- Écran `RehearsalBootScreen` (étapes live, durée, watchdog 15 s, diagnostic copiable)
- `versionCode` 4

## Récupération vc3

Pas de wipe. États marker / owner / fixture / prefs / publié repris (`rehearsalBootVc4Recovery.test.ts`).

# Lot 03 — Imports produit → SQLite

**Date :** 2026-12-18  
**PR :** [#236](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/236)  
**Branche :** `cursor/sqlite-lot1-atomicity-7282`  
**Ordre :** [sqlite-integration-order.md](./sqlite-integration-order.md)

Aucune activation Preview/production. Aucune fusion. Aucun bump `versionCode`. Aucune APK Rehearsal reconstruite.

---

## Objectif

Brancher les parcours d’importation **réels** (fichier/collage PGN, Lichess, Chess.com via `PersonalGameImport` → `persistPgnImportVerified`) sur le stockage SQLite journalé, sans activer la migration Preview.

## Changements

| Fichier | Rôle |
| --- | --- |
| `GameLibraryStore.importPgnText` | Si publié **avec** port workspace → parse + `addGames` (journal). Si publié **sans** port → `consumer_suspended` (inchangé). KV Preview/Dev inchangé. |
| `GameLibraryStore.getUnfiledFolderId` / contexte d’import | Crée « À classer » sur SQLite avant import si absent (fixtures Lab). |
| `discardCachedSnapshot` + `ensurePublishedHandle` | Après discard avec port workspace, rouvre le handle pour cold verify `getGame` (évite `stale_library` / repli KV). Sans port, handle retiré → fail-closed. |
| `importPipeline.coldVerifyImportedGames` | KV : `getSnapshot`. SQLite publié : `getGame` par id + libellé backend `sqlite_v1`. |
| `openPgnInAnalyzer` | Réutilise `importPgnText` ; lookup doublon par pages si snapshot refusé. |

L’UI (`PersonalGameImport`, fetch Lichess/Chess.com) n’a pas été modifiée : elle appelle déjà `persistPgnImportVerified`.

## Tests automatisés

| Suite | Résultat |
| --- | --- |
| `lot03ImportPipeline.test.ts` (5) | PASS — 1 PGN, batch 9 (forme Chess.com), doublon, refuse sans port, `openPgnInAnalyzer` |
| `importPipelineLot13cBis.test.ts` | PASS — chemin KV inchangé |
| `product02c.test.ts` | PASS — `importPgnText` refuse toujours sans port ; discard fail-closed |
| `analysesLibraryUi` / `analyzerHandoff` | PASS |
| Lot 1C / 2 / 2D / import journal cut+abandon | PASS (49/49) — y compris reprise après coupure d’époque de vue |

### Correctif non-régression

`discardCachedSnapshot` efface le handle publié (port workspace) pour permettre le cold verify Lot 03. Les mutations (`addGames`, dossiers, etc.) et `editPublished` s’appuient désormais sur `rehearsal` / `isPublishedSqlite`, pas seulement sur `this.published`, afin que la reprise journalisée après discard ne retombe pas sur le chemin KV (`import_pending`).

## Points de contrôle Lot 03

- [x] Persist produit via `importPgnText` → `addGames` sur store publié + port  
- [x] Cold verify sans faux succès (ids via `getGame`)  
- [x] Doublons fingerprint signalés  
- [x] Preview KV inchangé  
- [x] Pas d’activation Preview / pas de flag `ANDROID_PRODUCT_REHEARSAL`  
- [ ] Preuve Rehearsal ciblée `/parties/import` sur appareil (optionnelle, hors APK rebuild)  
- [ ] Bilan UI fichier/mois/sélection (roadmap Lot 03 étendu — non bloquant pour ce livrable)

## Blocages restants (hors Lot 03 code)

1. **Migration réelle** non synthétique encore absente (`synthetic_only`).  
2. **Lot 06 sync** toujours refusé pour bibliothèque publiée.  
3. **Activation Preview** interdite tant que migration + sync + retour arrière ne sont pas prêts.  
4. Rehearsal UI `/parties/import` non rejouée sur Pixel dans cette passe (preuve Node + pipeline suffisent pour clôturer le code Lot 03).

## Verdict Lot 03

**GO technique** pour considérer le branchement imports → SQLite livré en Node.  
**NO GO** activation Preview.  
**Prochaine étape :** migration de données existantes non synthétiques (design + tests), puis Lot 06.

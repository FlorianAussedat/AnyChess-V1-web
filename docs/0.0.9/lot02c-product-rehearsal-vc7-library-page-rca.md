# RCA Pixel vc7 — `[unknown/unknown] library_page_required`

APK expérimentale isolée. Aucune fusion, aucune activation SQLite production, aucune suppression de données.

**Retour Pixel :** création Mes sauvegardes, échec immédiat, aucune sauvegarde. Diagnostic exact : `[unknown/unknown] library_page_required`. SHA embarqué vc7 : `78fd1dfd69881b86c850498b8efe093a1d99e010`.

## Origine de `library_page_required`

Le code est émis **uniquement** par `checkSnapshotBudget` (`artifacts/mobile/lib/gameLibrary/sqlite/snapshotBudget.ts`) :

- plus de 1 000 lignes dans une table de bibliothèque (`games`, `game_sources`, `game_annotations`, `game_folders`, `game_deleted_entities`) ;
- ou projection variable-width au-delà de 8 Mio.

C’est un **budget de vue UI** (`localSnapshot` / `getSnapshot`). Les lectures paginées (`browse`, `listGamesPage`, `getGame`) n’appellent pas ce contrôle.

## Chaîne d’appels (échec Pixel)

1. `sauvegardes.tsx` → `createPersonalBackup({ includeScore: true })`.
2. `defaultKeyValueStorage` est la façade `OpeningsCorpusKeyValueStorage` (`withLibraryDocuments`).
3. `legacyDocuments` → `checkLegacy` → `consumer_suspended` (bibliothèque SQLite publiée).
4. `isPersonalBackupAdmissionSuspended` reconnaît l’admission. Le fallback workspace **est emprunté**.
5. `getProductRehearsalPort()` présent → `workspaceBackup(port)` → `backupPublishedFixture` → `current()`.
6. Une édition structurelle (déplacement, annotation, dossier, suppression) écrit `mutation_revision`. Alors `current()` n’utilise plus l’archive scellée : il appelait `store.snapshot()`.
7. `openPublishedStore.snapshot` → `SqliteGameLibraryRepository.localSnapshot` → `checkSnapshotBudget` → `library_page_required`.

Sans `mutation_revision`, vc7 exportait déjà l’archive paginée (`publishedDocument`) et **réussissait** même au-delà du budget UI. Le NO GO Pixel exige donc une bibliothèque **déjà mutée** **et** hors budget snapshot (fixture 5 000, annotations > 1 000, ou > 8 Mio projetés). Le protocole recette d’origine demande précisément fixtures 100 / 1 000 / 5 000 puis modifications individuelles ; la mise à jour in-place conserve SQLite et `anychess.rehearsal.fixtureSize.v1`.

Reproduction Node (vc7, avant correctif) :

| Cas | `mutation_revision` | `getSnapshot` | `createPersonalBackup` |
| --- | --- | --- | --- |
| lab 100, non muté | non | OK | OK (100 parties) |
| lab 100, déplacement | oui | OK | OK |
| lab 1001, non muté | non | `library_page_required` | OK (archive, 1001 parties) |
| lab 1001, déplacement | oui | `library_page_required` | **échec** `library_page_required` |
| rehearsal 1000, déplacement | oui | OK | OK |
| rehearsal 5000, non muté | non | `library_page_required` | OK (5000 parties) |
| rehearsal 5000, déplacement | oui | `library_page_required` | **échec** `library_page_required` |

## Pourquoi `[unknown/unknown]`

`sauvegardes.tsx` classe l’erreur de create avec `classifyPersonalBackupFailure(error)` **sans** `phaseHint`. `matchCode` ne connaissait pas `library_page_required`, donc `code` restait `unknown` et `phase` restait `unknown`. Le détail affiché était le message brut. Ce n’était pas un wrap `local_storage` : l’erreur n’est pas passée par `cloudStep`.

## Incompatibilité pagination / sauvegarde

La collecte personnelle pour une bibliothèque publiée mutée réutilisait la **vue de compatibilité complète**. Dès que le corpus exige des pages, cette vue est refusée. Ce refus est correct pour l’UI ; il est incorrect comme source d’export, car les écrans produit lisent déjà la même bibliothèque par pages.

La première page UI (25 parties / 26 dossiers) ne doit jamais devenir le contenu du `.anychess`.

## Correctif (vc8)

- Export live : parcours paginé dossiers + `listGamesPage` + `getGame` (digest PGN) + tombstones paginés ; confrontation aux `count()` SQL (`count_mismatch` si une page manque).
- `getSnapshot()` / `checkSnapshotBudget` inchangés : le snapshot UI reste refusé hors budget.
- Inventaire Mes sauvegardes : `libraryCounts()` au lieu de `getSnapshot()`.
- Diagnostic : `library_page_required` → `[collect/library_page_required]` ; `cloudStep` préserve ce code s’il traverse un `cloudStep`.

Pas de relèvement du budget snapshot, pas de masquage, pas de contournement d’intégrité PGN.

## Preuves Node

- Test `Pixel vc7: published SQLite + mutation + snapshot budget still exports a complete .anychess` : 1001 parties, admission `consumer_suspended` → port workspace, snapshot toujours refusé, backup avec 1001 parties, 2 dossiers, tombstones, ouvertures, préférences ; ids parcourus par pages = ids du fichier.
- Test dossiers : 26+ dossiers au-delà de la tranche UI de 25, tous présents dans le backup.
- Typecheck mobile vert.

## Restant Pixel

Création réelle sur Pixel vc8, transfert Android, restauration. Maestro A–E n’est pas un prérequis de cette livraison intermédiaire.

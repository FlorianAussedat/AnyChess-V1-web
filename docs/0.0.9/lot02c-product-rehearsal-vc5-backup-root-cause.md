# Storage Rehearsal vc5 — échec de sauvegarde personnelle (Pixel)

## Cause exacte

Sur Product Rehearsal avec bibliothèque SQLite **publiée**, l’écran **Sauvegardes** appelle `createPersonalBackup()` sans storage isolé.

Chaîne :

1. `defaultKeyValueStorage` = `OpeningsCorpusKeyValueStorage`
2. `createPersonalBackup` → `withLibraryDocuments` → `legacyDocuments` → `checkLegacy`
3. Preuve de publication (`publication_proof` / `active_backend ≠ async_v1` / ops de migration) → **`consumer_suspended`**
4. Le `catch` UI mappe tout sur `backup.createFailed` → « La sauvegarde n’a pas pu être créée. »
5. **Aucune** collecte de docs, **aucune** archive `.anychess`, **aucun** transfert / partage Android.

Ce n’est donc **pas** : sérialisation, écriture fichier, Share sheet, ni restauration de fixtures.

Le bouton console « Sauvegarde personnelle (méta) » utilisait déjà `workspaceBackup` → `backupPublishedFixture` (chemin correct). L’écran produit ne l’utilisait pas.

## Distinction fixtures vs sauvegarde réelle

| Action | Effet |
|---|---|
| Restauration (même fixture) / reload 20·100·1000 | Remplace la librairie synthétique via `restorePublishedLibraryFixture` |
| Créer une sauvegarde personnelle | Doit produire un fichier `.anychess` (workspaceBackup / backupPublishedFixture) |
| Restaurer ce fichier | `prepareWorkspaceRestore` + `resumeWorkspaceRestore`, puis rebind session |

## Correctifs (cette branche)

- `createPersonalBackup` / `restorePersonalBackup` : si `consumer_suspended` et port de rehearsal présent → route `workspaceBackup` / restore workspace + rebind.
- Diagnostics UI : `[phase/code] detail` sous le message utilisateur (`backupFailure.ts`).
- Inventaire sauvegardes : repli store publié si lecture legacy suspendue.
- Analyseur : nommage avant enregistrement si headers inutilisables (`? – ?`) + confirmation dialog.
- Tests Node : root cause + create routé + round-trip `.anychess` avec comparaison contenu (parties / prefs), distinct du reload fixture.

## `lastVerify` restorePending + writableBlocked

`verifyIndependentlyAfterReopen` pose `restorePending` si `restore_intent` **ou** `barrier.recoverable`, et `writableBlocked` si admission busy **ou** barrier recoverable. La console « Prêt » peut donc diverger d’un rapport `lastVerify` mémorisé après une prepare interrompue / barrier sticky. Pas de vc6 ici : diagnostic seulement.

## Contraintes

- **Pas de vc6** sans preuves Pixel suffisantes et accord.
- Pas de fusion #233, pas d’activation SQLite produit, pas de Stable / Preview / Lab.

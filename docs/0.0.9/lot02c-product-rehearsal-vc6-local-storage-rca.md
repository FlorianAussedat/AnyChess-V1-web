# Storage Rehearsal vc6 — NO GO Pixel : `[admission/unknown] local_storage`

## Verdict

**NO GO vc6** pour la création sur **Mes sauvegardes**. L’erreur affichée n’est pas une panne I/O opaque : c’est un **masquage architectural** de `consumer_suspended` (et un écrasement UI post-création).

Pas de vc7 tant que les preuves (Maestro create + artifact `.anychess` + tests de non-régression) ne sont pas vertes. Pas de fusion #233, pas d’activation SQLite.

## Chaîne de cause racine

1. **Bibliothèque publiée** → lectures legacy / `withLibraryDocuments` lèvent `consumer_suspended` (admission correcte).
2. **`readSyncableDocs` / `AsyncKeyValueStorage.getItem`** passent par `cloudStep(..., 'local', ...)`.
3. **`cloudStep` → `reportCloudError` → `CloudOperationError`** : pour le domaine `local`, tout message hors quota/size devenait `kind = local_storage` avec **`message === 'local_storage'`**, **sans conserver la cause**.
4. **`createPersonalBackup` / `restorePersonalBackup`** ne basculaient vers `workspaceBackup` / RecoveryPort que si `message !== 'consumer_suspended'` — comparaison **exacte** : un wrap `local_storage` **manquait** le fallback.
5. **`sauvegardes.tsx` `refresh()`** :
   - traitait tout inventaire non-`consumer_suspended` comme `backup.createFailed` avec `phaseHint: 'admission'` → surface exacte **`[admission/unknown] local_storage`** ;
   - était appelé dans **`finally` de `onCreate`**, donc **écrasait** le diagnostic réel de création / transfert (y compris un succès create + transfert annulé).

Le format Pixel `[admission/unknown] local_storage` pointe spécifiquement le writer `refresh()` (seul appelant de `classify(..., 'admission')` sur cet écran), pas un `catch` create nu (qui aurait donné `[unknown/unknown]`).

## Ce que ce n’est pas

- Pas un contournement Rehearsal-only.
- Pas une désactivation d’intégrité / d’admission.
- Pas « SQLite cassé » : l’admission `consumer_suspended` est le comportement attendu sous publication.
- Create ≠ transfert Android (SAF/Share) ≠ restauration : la confusion UI les collait en un seul `createFailed`.

## Correctifs architecturaux (cette branche)

| Couche | Changement |
|---|---|
| `cloud/diagnostics.ts` | Erreurs domaine locales préservées (`isPreservedLocalDomainError`) ; `cloudStep` ne les réécrit plus ; `CloudOperationError` attache **`cause`**. |
| `backupFailure.ts` | Marche la chaîne `Error.cause` ; `isPersonalBackupAdmissionSuspended` ; détail `local_storage ← consumer_suspended`. |
| `createBackup` / `restoreBackup` | Fallback admission via helper (cause chain), plus de `=== 'consumer_suspended'`. |
| `AsyncKeyValueStorage` | Même préservation sur les `reportCloudError` hors `cloudStep`. |
| `sauvegardes.tsx` | `refresh({ retainError: true })` après create ; inventaire soft si admission suspendue ; **preuve create** (`sauvegardes-create-ok` + artifact app-local) **avant** transfert. |
| `createArtifact.ts` | Persistance `anychess-last-create.anychess` = preuve create, sans prétendre que le transfert a réussi. |

## Preuves

- Tests Node : wrap `local_storage`+cause, `cloudStep` préserve, create route malgré wrap (vert local).
- Maestro E sur `a82e34c` : **tap** `sauvegardes-create` → UI `AnyChess-sauvegarde-….anychess` · `anychess-last-create.anychess · 8.8 Ko` · `transfer:cancelled` · **pas** `local_storage`. Create ≠ transfer.
- Sonde `adb run-as` initiale = **faux positif** (APK non debuggable → stderr `run-as: …com.anychess…` matchait `anychess`). Correctif : `REHEARSAL_CI_DEBUGGABLE=1` (CI emulator only) + validation magic `anychess.personal-backup` + taille min.
- Restore prouvée séparément (console `rehearsal-personal-anychess`).

## Contraintes

- **Pas de vc7** avant preuves suffisantes + accord.
- **Pas de fusion** PR #233, pas d’activation SQLite produit.

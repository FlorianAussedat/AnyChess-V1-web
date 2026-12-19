# Vérification de l’audit Codex — Preview 0.0.9 vc32

**Sources :** commit applicatif `fc27c5164753a7a400afc77c6fd062385726efd5` (PR #239).  
**APK :** run `50426302385`, artefact `AnyChess-Preview-0.0.9-vc32-fc27c51`, SHA-256 `bdce6a99c55262c1b6a702287528350224a515d859ef51772abf3f38e15a62f9`.  
**Workflow / confiance :** `9fb9928d1aa03c5bf4a0380d578c849bf832c1bb`.  
**Cette passe ne mesure pas le Pixel.** Les reproductions SQLite/TypeScript de Codex restent synthétiques.

Clarification produit retenue : les données actuellement présentes sur le Pixel de recette sont sacrifiables. Leur récupération personnelle n’est pas une exigence. La conservation des données des futurs utilisateurs reste impérative. Aucun développement n’est consacré à la seule récupération de cette installation.

## Provenance APK

| Contrôle | Résultat |
| --- | --- |
| Package | `com.anychess.preview` |
| versionName / versionCode | `0.0.9` / `32` |
| Certificat | `83:CB:68:63:05:0B:87:CD:BE:4C:52:91:26:F4:0D:F2:91:0A:23:58:C9:D0:FF:03:F8:02:44:22:1E:D7:31:2C` |
| `appSha` | `fc27c5164753a7a400afc77c6fd062385726efd5` |
| `workflowSha` | `9fb9928d1aa03c5bf4a0380d578c849bf832c1bb` |
| Run | `50426302385` |
| APK vc31 distincte | SHA-256 `ebae83b6d81ad237037480d9b1108c25adcbe21c3e4309b1712354049aab4ca3`, versionCode 31, même package et certificat |

Le binaire installé sur le Pixel n’a pas été relu depuis cet environnement. La provenance ci-dessus porte sur l’artefact de compile, pas sur une extraction appareil.

## Constats

### Création puis échec des métadonnées avant export — confirmé

Sur `fc27c516`, `sauvegardes.tsx` appelle `setCreatePhase('ok')` puis `await writeLastPersonalBackupMeta(...)` avant l’export. Le `catch` conserve `create:ok` et force `transfer:failed` même si le transfert n’a pas commencé.

Preuve code : `artifacts/mobile/app/sauvegardes.tsx` (gestionnaire `onCreate` de vc32), `lastBackupMeta.ts` (`anychess.personalBackup.lastExport.<owner>.v1`).

Reproduction : Codex a injecté `SQLITE_FULL` sur cette clé. Ce n’est pas une mesure Pixel.

Conséquence : l’export de secours ne doit plus dépendre d’une écriture AsyncStorage.

### Classification `unknown/unknown` — partiel

Le message cité par Codex combine une classification d’échec et `local_quota`. Le chemin `classifyPersonalBackupFailure` / `reportCloudError` existe. L’étape native exacte du Pixel n’est pas capturée ici.

### Code 13 et plafond interne 32 Mio — confirmé comme mécanisme, occupation Pixel non mesurée

Le plugin Preview pose `AsyncStorage_db_size_in_MB=32`. Codex a reproduit `SQLITE_FULL` / code 13 sur SQLite en mémoire à 6 et 32 Mio. L’APK installé n’a pas été interrogé pour le plafond effectif.

Conséquence : augmenter le quota n’est pas une correction durable.

### Blocs historiques non purgés — confirmé

`sharedDocuments.ts` termine `writeSharedDocument` par : `No superseded blocks are purged.` Les réécritures distinctes accumulent des blocs non référencés. Codex l’a reproduit en mémoire (100 versions, puis 511 versions jusqu’au plafond 32 Mio). Rien ne prouve que les 527 tentatives du Pixel ont produit ces blocs.

### Occupation réelle du Pixel — non mesurée

Aucun `RKStorage`, WAL, ni trace native n’était disponible. À mesurer avant toute réinitialisation : voir `pixel-saturation-measurement-before-reset.md`.

### Fichier local 309,9 Ko — partiel

`createArtifact.ts` de vc32 écrit `anychess-last-create.anychess`, relit et revalide. `create:ok` prouve cette procédure au moment de l’échec. Présence actuelle, intégrité et restauration métier n’ont pas été vérifiées sur appareil. Cette vérification n’est plus un prérequis de développement.

### Nom fixe et remplacement — confirmé

vc32 écrit directement le chemin fixe. Une nouvelle création peut écraser la dernière copie validée.

### Lecture des métadonnées qui écrit — confirmé

`readLastPersonalBackupMeta` de vc32 migre l’ancienne clé par `setItem`. Une lecture dépend alors de la capacité d’écriture.

### Diagnostic : `getAllKeys()` interrompt le rapport — confirmé

`inspectStorage` de vc32 fait `const keys = [...((await storage.getAllKeys?.()) ?? [])]` sans capture. Une exception d’énumération rejette le rapport.

### Diagnostic : coût quadratique, pas de délai ni de progression — confirmé

`keys.every((k) => after.includes(k))`. Aucun timeout ni `onProgress` dans ce chemin.

### Catégories décalées — confirmé

19 libellés positionnels pour 24 `SYNCABLE_STORAGE_KEYS`. Enrichissements → préférences, activation → profil, stats meta → quiz, préférences → move naming ; clés 20–24 sans libellé.

### `backupPhysicalBytes` incomplet — confirmé

Le compteur additionne surtout `anychess.cloud.backup.` alors que les blocs partagés vivent dans `anychess.storage.pool.v1.chunks.`.

### Bouton diagnostic dépendant du compte cloud — confirmé comme chemin, cause Pixel non établie

CloudAccountSection → moteur → `diagnoseStorage`. La saturation en écriture seule n’explique pas à elle seule un bouton inopérant. Lecture native, durée et initialisation restent à observer sur Android.

### Sauvegardes internes sans rétention destructive — confirmé

`backupRetentionPlan` expose `deletionAuthorized: false`. L’index reçoit de nouvelles clés. Aucune purge n’est autorisée par ce chantier.

### Sync : sauvegarde locale préventive et `quotaBlocked` — confirmé dans le code, étape Pixel inconnue

`cloudStep('sync.backup', ...)` et `if (patch.lastError === 'local_quota') this.quotaBlocked = true`. L’étape exacte du Pixel n’est pas capturée.

### RPC score `schema_missing` — confirmé dans le code, campagne binaire non rejouée

`CloudSyncEngine` pose `scoreSchemaPending` si `isSchemaMissingError`. Les tests `previewScoreSchemaMissing` existent. La campagne complète contre Supabase avec le binaire vc32 n’a pas été rejouée ici. Aucune migration de production n’a été lancée.

### Upgrade CI = même APK Rehearsal — confirmé

`run-upgrade-recipe.sh` installe deux fois `${APK_PATH}` et refuse un changement de `versionCode`. Package Rehearsal, pas Preview. Ce n’est pas une transition vc31 → vc32.

### Tests de sauvegarde par chaînes source — confirmé

`personalBackupFileIo.test.ts` cherchait notamment `setTransferPhase('saved')`. Ces assertions ne prouvent pas le parcours après échec de métadonnées. Les tests BAK-01..09 ajoutés ici sont comportementaux.

### Diagnostic testé en mémoire — confirmé

`storageDiagnosticPreview.test.tsx` n’exerce ni plafond Android, ni lectures natives répétées, ni historique saturé.

### CI vertes malgré l’incident — confirmé

Les campagnes Rehearsal, Node et Supabase isolé ne mesurent pas RKStorage du Pixel et ne qualifient pas l’overlay Preview.

## Limites de preuve

- Pas d’appareil ADB, pas de `/dev/kvm`, pas d’émulateur sur cette VM.
- Les mesures Codex SQLite/mémoire ne sont pas des mesures Pixel.
- Le nouvel écran de diagnostic et le magasin de générations ne sont pas dans l’APK vc32 installée. Aucun vc33 n’a été compilé.

## Conséquences architecturales retenues

1. Artefacts de sauvegarde versionnés par propriétaire, publication après validation, conservation de la génération précédente.
2. Export/partage découplés des métadonnées AsyncStorage.
3. Diagnostic lecture seule autonome, rapport partiel, zéro écriture.
4. Recette d’overlay à deux APK distinctes.
5. Cycle de vie des blocs : plan uniquement, aucune collecte automatique.
6. Pas de mécanisme de compatibilité dont la seule justification serait de préserver l’installation Pixel actuelle. La relecture de `anychess-last-create.anychess` reste une compatibilité produit en lecture seule pour toute installation antérieure, sous contrôle du propriétaire.

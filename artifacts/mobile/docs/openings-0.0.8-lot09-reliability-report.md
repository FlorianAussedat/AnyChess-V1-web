# Lot 09 — Rapport de fiabilisation (validation finale)

Branche : `cursor/backup-restore-01-c3c4`  
PR brouillon #195 · HEAD final à reporter après push  
Base : `major-update/0.0.8` · Pas d’APK / EAS / `versionCode` · Recette Pixel **non déclarée** · Lot 10 **non démarré** · **Pas de fusion**.

## Garanties (validation finale)

### Barrière de démarrage

Ordre strict dans `_layout.tsx` :

1. Migrations stockage  
2. Lecture journal + hold → `runPersonalBackupBootGate`  
3. Récupération / vérif (hold cloud appliqué immédiatement)  
4. Chargement stores (prefs, activités) **seulement si** gate `ready`  
5. Hydrate cloud (sync toujours bloquée si hold)

Échec de récupération → écran dédié (`personal-backup-recovery-screen`) + retry ; journal / safety / hold conservés. Pas de démarrage métier normal.

### Isolation comptes / écritures

- `bumpSession()` **ne remet plus** `personalBackupHold` à false (auth / logout / switch).  
- Mutex restaurations : une seule restauration à la fois.  
- Contrôles `ownerId` : après collect, avant safety, pendant commit, avant rollback, au boot.  
- `readSafetyBackupDocs` vérifie propriétaire + digest `previousDocsDigest`.  
- `priorHold` dans le journal : abort pré-commit restaure un hold légitime préexistant.

### Protection cloud

- Hold après succès / interruption / rollback échoué.  
- `releasePersonalBackupSyncHold` refusé si journal actif ou `rollback-failed`.  
- Message UI : « Synchronisation suspendue après restauration ».

### Intégrité métier

- Batches stats référencés (y compris `.pN`) obligatoires.  
- SRS maîtrise : champs `recent` / attempts / échéance.  
- Auto-contrôle à l’export : un fichier AnyChess doit passer `validateBackupBusinessDocs`.

## Tests

- `personalBackupLot09.test.ts` — 25 scénarios (dont boot gate, concurrent, shards, empty account)  
- `personalBackupLot09Perf.test.ts` — 100 / 1k / 5k  
- Typecheck OK

## Limitations restantes

- Pas de chiffrement  
- Résolution guidée local↔cloud → lot 10  
- Recette Pixel → lot 13  
- Graphisme → lot 12  

# Storage Lab vc10 — Fiabilisation du cycle de vie SQLite

## Identité

| Champ | Valeur |
| --- | --- |
| versionCode | **10** |
| SHA | `048147e589f62fac459ec2f2b9d0055c5f5b6c54` |
| APK | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/storage-lab-vc10/AnyChess-StorageLab-arm64-v8a-vc10.apk |
| SHA-256 | `3928e4c88022fed6421e998a53ce1b373d7367cfb07543b60cd9c9aa4f8ebecf` |
| Certificat | identique vc1–vc9 (`ea287e0c…6f07`) |
| Package | `com.anychess.storagelab` |
| Entrée | `storageLab/entry.js` (pin Gradle) |

Acquis vc9 (intégrité reopen, vérif. publiée, classification reprises, 202 parties) **conservés**.

## Cause Pixel vc9

En cliquant « 1–2. Préparer et tenir après after_commit » :

`storage_lab_reset_failed: … ExpoSQLite.deleteDatabaseAsync … Unable to delete database … that is currently open`

Connexions responsables (code exact vc9) :

1. **`nativeSession.openNativeStorageLab(reset)`** ouvrait un handle **avant** `deleteDatabaseAsync`, puis `close().catch(() => {})` — une fermeture échouée laissait le fichier verrouillé.
2. **`StorageLabScreen` boot** lançait `readForcedCloseStatus` et `diagnoseForcedCloseStall` en parallèle (chacun ouvre SQLite ; diagnose rappelle status) → handles concurrents sur `anychess_storage_lab_v1.db`.
3. **`prepareAndHoldForcedClose`** armait + injectait la source **avant** le reset → état armé / source altérée même si delete échouait.

## Correctifs vc10

| Domaine | Mesure |
| --- | --- |
| Sérialisation | `labSqliteGate` — file d’attente par `dbName` + registre de connexions (id, open/close log, compteur actif) |
| Reset | `closeAllLabConnectionsStrict` → `deleteDatabaseAsync` → open (jamais open-before-delete) |
| Fermeture | erreurs de close critiques propagées (plus de `.catch(() => {})` sur chemins reset/prepare/status) |
| Erreur native | message complet, **sans** `slice(0, 200)` |
| Bases distinctes | force-close `…_v1.db` · matrice `…_matrix_v1.db` · env `…_env_probe.db` |
| Armement | reset réussi d’abord ; `ARM_FLAG` + source synthétique ensuite ; `clearStaleArmedFromFailedPrepare` pour l’armé vc9 sans preuve |
| UI | boot sérialisé ; anti double-clic `busy` ; bannière « preuve after_commit durable — forcer l’arrêt » via `onProofReady` ; diag handles |
| PSS | env probe appelle `probeMemoryAvailability` (plus de `skipped` alors que le module est lié) |
| Tailles | sonde SQLite/WAL/SHM priorise `defaultDatabaseDirectory` / chemin natif du handle |

Aucun contournement par suppression fichier hors `deleteDatabaseAsync` Expo.

## Non-régression (hors Pixel)

`test:storage-lab` **71/71** (dont `sqliteLifecycleVc10`) · typecheck OK.

Couvert structurellement : ordre reset/arm, boot non parallèle, gate sérialisée, closeAll strict, versionCode 10, DBs distinctes.

## Protocole Pixel

1. Installer vc10 **par-dessus** vc9 (même package/cert) — 202 parties + historique doivent rester.
2. Ouvrir Storage Lab → historique restauré ; diag SQLite handles=0 au repos.
3. **Vérifier la migration publiée** → `passed` (sans reset).
4. Environnement Android → `android_pss` = `passed` (sonde native), pas `skipped`.
5. **Préparer et tenir after_commit** → progression reset → migration → bannière preuve durable → force-stop → rouvrir → **Reprendre**.
6. Interruptions successives (4b) si besoin.
7. Exporter le rapport consolidé vc10.

## Limitations

- Pas de `/dev/kvm` ici — validation force-stop physique sur Pixel uniquement.
- La matrice utilise désormais `…_matrix_v1.db` (ne touche plus la base force-close / 202 parties).
- #230 / #231 restent brouillon · pas Supabase · pas Stable/Preview · pas lot 03 · pas de purge utilisateur.

# Storage Lab vc9 — Finalisation des preuves de recette

## Identité

| Champ | Valeur |
| --- | --- |
| versionCode | **9** |
| SHA | `34fe7ec9e69efa9cdd7c75369bb6a6f23ba24583` |
| APK | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/storage-lab-vc9/AnyChess-StorageLab-arm64-v8a-vc9.apk |
| SHA-256 | `6b3b48df1dd2c79bb5567c3a18f7f45bf4c57a18a53439f8a674d5dbf2a41b50` |
| Certificat | identique vc8 (`ea287e0c…6f07`) |

Acquis vc8 (interblocage résolu, reprise 202 parties, digests, stall=null) **conservés**.

## Correctifs

1. **integrityAfterReopen** — relecture `readPublishedDigests` après close/reopen (generation + lastBatch + counters). Assertions non assouplies.
2. **Vérifier la migration publiée** — action indépendante, sans reset ni nouvelle migration.
3. **Reprises** — classification stricte (`recovery_blocked_before_first_commit` / `physical_resume_*` / `published_without_sufficient_physical_proof`). Plus de faux `resumedNotFromZero` via games count ou `Math.min`.
4. **Rapports** — titre `vc{versionCode}` ; pas de « reprise ok » si `resumeOk=false` ; historique vs session ; multi-volumes ; export synthétique ± JSON ; sonde SQLite/WAL/SHM multi-racines ; PSS = pic observé seulement.

## Protocole Pixel final

1. Installer vc9 par-dessus vc8 (données 202 + historique préservés).
2. Ouvrir Storage Lab → contrôler restauration historique (pas NOT_RUN).
3. **Vérifier la migration publiée** → attendre `passed`.
4. Si validation interruption physique requise : nouveau cycle Préparer → force-stop → Reprendre avec preuves durables (`postCommitVerified`, cursor > 0).
5. Exporter le rapport consolidé (vc9) ; contrôler `resumeOk` / `physicalInterruptValidated` / `integrityAfterReopen`.

## Tests hors Pixel

`test:storage-lab` **64/64** · typecheck OK · bundle : `readPublishedDigests`, `classifyForcedCloseResume`, `verifyPublishedLabMigration`.

## Hors scope

#230/#231 brouillon · pas Preview/Stable · pas activation · pas Supabase · pas lot 03.

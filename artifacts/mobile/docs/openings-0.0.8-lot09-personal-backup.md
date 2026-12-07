# Lot 09 — Sauvegarde complète et restauration

Branche : `cursor/backup-restore-01-c3c4`  
Base : `major-update/0.0.8` @ `990f648` (lot 08 `a759cf4`)  
PR brouillon #195 · Pas d’APK / EAS / bump `versionCode`. Recette Pixel **non déclarée**. Lot 10 **non démarré**.

## Objectif

Fichier portable `.anychess` offline, indépendant de Supabase — distinct de l’export PGN, de la sync (lot 10) et du partage communautaire (lot 11).

## Format

```
ANYCHESS1
gzip:<base64 of real gzip (RFC 1952) JSON envelope>
```

Legacy early builds that used zlib/`deflate` under the `gzip:` label are still accepted on read (auto-detect). New exports always write real gzip magic `1f 8b`.

Envelope (version 1) :

- `magic`: `anychess.personal-backup`
- `formatVersion`: `1`
- `appVersion`, `createdAtIso`, `backupId`
- `compression`, `encrypted: false`
- `accountScope.ownerId` (+ username hint)
- `inventory` (recalculé à l’export ; doit coller au contenu docs)
- `integrity` **SHA-256** sur docs canoniques (clés triées) — détection de corruption **uniquement** (pas d’auth / chiffrement). Lecture : `fnv1a32` legacy accepté.
- `docs`: map clé → JSON string|null (documents syncables étendus, y compris shards PGN et batches stats)

Limites : taille wire / gzip / décompressée (contrôle **pendant** l’inflate) / doc unique / inventaire.

Rejet : corrupt / incomplete / incompatible-version / bad-integrity / incoherent-ids / too-large / unsupported-encryption / account-mismatch / business-invalid / inventory-mismatch.

## Stratégie de restauration (fiabilisation)

KV multi-clés n’offre pas de transaction globale → journal durable + staging + `verifiedBackup` obligatoire :

1. Validation structurelle + métier (schémas, graphe dossiers, shards PGN, batches `.pN`, SRS, inventaire recalculé).
2. `quiesceForPersonalBackup` (attend sync en vol) + hold persisté (`priorHold` conservé si abort).
3. Si données non vides : `verifiedBackup` **doit** réussir (owner + digest) ; sinon **abort** avant mutation.
4. Journal `safety` → staging → `committing` → apply (mutex mono-restauration, contrôles owner) → vérif `docsEqual` → reload → `completed`.
5. **Boot barrier** : migrations → `runPersonalBackupBootGate` → stores → cloud. Échec → écran recovery, pas d’UI métier.
6. Rollback échoué / owner mismatch → hold `rollback-failed` ; release sync **refusée**.
7. `bumpSession` (auth/logout/switch) **ne lève pas** le hold.

Récupération manuelle de la safety : clé `safetyBackupKey` (`anychess.cloud.backup.*`) avec vérif owner/digest.

Voir aussi `openings-0.0.8-lot09-reliability-report.md`.

## Flux

### Création

`/sauvegardes` ← Paramètres · inventaire live · Créer → collect cohérent (double lecture, abort si mutation / changement de compte) → encode → SAF (Android `.anychess`) / partage fichier URI · **meta « dernière sauvegarde » par compte seulement après `saved` / `sharedFile`**. Un `downloadStarted` Web n’est **pas** une sauvegarde disque vérifiée.

### Restauration

Pick → validate → aperçu → confirmation → safety obligatoire → journal/staging/apply/verify/reload → bilan. Hold cloud jusqu’à action explicite (lot 10).

## Perf (bench local)

`personalBackupLot09Perf.test.ts` — 100 / 1k / 5k fichiers. Limites Pixel 8 Pro → lot 13.

## Tests

- `personalBackupLot09.test.ts` — égalité sémantique, anti-duplication, safety obligatoire, écriture partielle, journal/crash, rollback échoué, shards/batches, archive incomplète, cycles, sync hold, mutation concurrente export
- `personalBackupLot09Perf.test.ts` — benches
- Typecheck

## Limitations restantes

- Pas de chiffrement (avertissement UI)
- Pas de fusion d’historiques ; résolution guidée local↔cloud → **lot 10**
- Pas de transaction SQLite multi-documents hors corpus openings (journal + staging)
- Partage iOS / web : chemins dégradés documentés (download ≠ verified save)
- Graphisme définitif → lot 12
- Recette Android → lot 13
- Ne **pas** fusionner #195 avant validation

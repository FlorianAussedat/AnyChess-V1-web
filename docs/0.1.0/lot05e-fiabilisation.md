# 05E — Rapport de fiabilisation

## SHA

1. SHA de départ : `f140767e00a1c5e3dc3412526c9d8748f8f18ba0`
2. SHA applicatif testé : voir le commit de livraison de cette branche
3. SHA final livré : tête de `cursor/lot05e-conflits-reprise-252d` après publication

Base officielle : `bcb410ff8d7bcf229382acc4afd8d37fe8d7cdd6`. Checkpoint `checkpoint/0.1.0-lot05d2b` publié, objet `994aa9e83cce2da2a081ba3b7e2413e6d1fe553e`, cible déréférencée `bcb410ff8d7bcf229382acc4afd8d37fe8d7cdd6`.

## Architecture

Voir [lot05e-conflits-reprise.md](lot05e-conflits-reprise.md). Schéma SQLite inchangé. Versions originales conservées. Décisions dans `sync_meta`.

## Fichiers

- `artifacts/mobile/lib/sqlitePreview/sync/conflictState.ts`
- `artifacts/mobile/lib/sqlitePreview/sync/conflictMerge.ts`
- `artifacts/mobile/lib/sqlitePreview/sync/conflictCopy.ts`
- `artifacts/mobile/lib/sqlitePreview/sync/conflictClassify.ts`
- `artifacts/mobile/lib/sqlitePreview/sync/conflictPresentation.ts`
- `artifacts/mobile/lib/sqlitePreview/sync/conflictContracts.ts`
- `artifacts/mobile/lib/sqlitePreview/sync/conflictResolution.ts`
- `artifacts/mobile/lib/sqlitePreview/sync/conflictReview.ts`
- `artifacts/mobile/lib/sqlitePreview/sync/outbox.ts`
- `artifacts/mobile/lib/sqlitePreview/sync/technical.ts`
- `artifacts/mobile/lib/sqlitePreview/sync/remote/store.ts`
- `artifacts/mobile/lib/sqlitePreview/sync/remote/applier.ts`
- `artifacts/mobile/lib/sqlitePreview/sync/remote/libraryAdapter.ts`
- `artifacts/mobile/lib/sqlitePreview/sync/remote/libraryClient.ts`
- `artifacts/mobile/lib/sqlitePreview/sync/remote/status.ts`
- `artifacts/mobile/lib/sqlitePreview/guestLibraryStore.ts`
- `artifacts/mobile/lib/sqlitePreview/__tests__/sqlitePreviewLot05eResolution.test.ts`
- `docs/0.1.0/lot05e-conflits-reprise.md`
- `docs/0.1.0/lot05e-fiabilisation.md`

## Matrice des onze scénarios

| Cas | Résultat local |
| --- | --- |
| 1. Deux ajouts hors ligne | Les deux parties survivent, identifiants distincts |
| 2. Même annotation | Conserver les deux copie la partie |
| 3. Suppression contre modification | Suppression conservée, contenu modifié en copie |
| 4. Même répertoire | Fusion seulement si champs indépendants et ancêtre connu ; sinon conflit |
| 5. Renommer et déplacer | Fusion nom + parent lorsque l’ancêtre a été capturé |
| 6. Entraînements | Contrat d’union seulement, pas de sync 05G |
| 7. Préférences | Contrat par champ, Wi-Fi local, pas de sync 05H |
| 8. Dossier supprimé, enfant modifié | L’enfant modifié reste lisible et le conflit reste ouvert |
| 9. Même PGN importé deux fois | Deux parties, aucune suppression automatique |
| 10. Retour tardif | Réconciliation 05D conservée ; pas de republication aveugle |
| 11. Horloges | Les dates locales n’arbitrent pas |

Les cas 6 et 7 ne sont pas une validation métier complète.

## Tests exécutés sous Node

- 05E : 14/14, dont les deux tests Codex
- 05B hardening + fondation, 05C, 05D.1, 05D.2A, 05D.2A bis ciblés, 05D.2B local : succès sur les suites rejouées
- `test:sqlite-preview` : 647/647, Metro 8/8
- Typecheck application et tests : succès
- Variantes, pipeline et autolinking Android : succès
- `git diff --check` : succès
- `test:game-library-sqlite` : 286/287. Le test historique `product boot resumes a sealed 1001-game restore_intent` a dépassé le budget Node de 15 s sur cette VM (16 à 20 s). Aucune attente historique n’a été modifiée.

Aucune simulation n’est une qualification distante ou Pixel.

## Contre-audit Codex

```bash
git fetch origin cursor/lot05e-conflits-reprise-252d
git switch cursor/lot05e-conflits-reprise-252d
cd artifacts/mobile
pnpm run typecheck
node --experimental-strip-types --import ./scripts/register-tsx-loader.mjs --test \
  lib/sqlitePreview/__tests__/sqlitePreviewLot05eReview.test.ts \
  lib/sqlitePreview/__tests__/sqlitePreviewLot05eResolution.test.ts
pnpm run test:sqlite-preview
```

Vérifier `REMOTE_SYNC_ENABLED === false`, l’absence de migration distante, et que #275 reste en brouillon.

## Qualifications restantes

- Distante : rejouer C04 sans résoudre les conflits de banc, puis un scénario de résolution sur staging isolé après revue. Aucun accès production.
- Pixel : parcours hors ligne, conflit, copie, reprise après fermeture, deux appareils.

## Verdict

**GO** pour contre-audit indépendant du moteur local 05E. **NO-GO** activation produit, fusion, APK, migration distante.

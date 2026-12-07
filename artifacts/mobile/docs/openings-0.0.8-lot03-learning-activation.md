# Lot 03 — Apprentissage progressif & activation des révisions (0.0.8)

Branche : `cursor/openings-learning-activation-01-c3c4`  
Base : `major-update/0.0.8` (après merge #188 / lot 02, tip `cb21c9d`)  
PR brouillon **#189** · Pas d’APK / EAS / bump `versionCode`. Recette Pixel **non déclarée**. Lot 04 **non démarré**.

## 0. Intégration lot 02

- HEAD validé : `30f9577` sur #188
- Fusionné dans `major-update/0.0.8` → `cb21c9d`
- Limitations LWW fiches + checklist Pixel différée conservées

## Source de vérité (après fiabilisation)

Après migration (`migratedAt` posé) :

| Couche | Rôle |
|--------|------|
| **Sidecar ligne** `anychess.openingReviewLineActivation.v1` | **SoT** d’éligibilité automatique (`activated` par `fileId:pathId`) |
| `folder.enabled` / `file.enabled` | **Portes** Manage / `isFileEnabledForReview` — levées sans activer les sœurs via `ensureReviewGatesForFile` |
| Parse + côté dossier | Prérequis inchangés |

Pool (`listReviewPoolEntries` avec `activation`) =
`isReviewActivationReady` ∧ portes enabled ∧ ligne activée.

- Snapshot `null` / non migré → **pool vide** (jamais l’ancien pool complet).
- API publique individuelle : `repertoireService.setReviewLineActivated` (même chemin que le CTA fin d’exercice).
- `setFileEnabled(true)` (Manage) synchronise **toutes** les paths ; `setFileEnabled(..., { syncLineActivations: false })` ne sert qu’aux portes.

## Migration

1. Premier chargement : paths des fichiers déjà `isFileEnabledForReview` → `activated: true`, puis `migratedAt`.
2. Une activation manuelle **ne pose plus** `migratedAt` toute seule : `setReviewLineActivated` migre d’abord, donc le reste du répertoire legacy est encore seedé.
3. Nouveaux imports : `enabled: false`, aucune activation ligne.
4. Échec de migration → `activationReady=false`, révision vide (pas de fallback silencieux).

## Duplication / variantes

| Action | Activations |
|--------|-------------|
| `duplicateOpening` / import / `createVariant*` | **Inactives** (nouvel `fileId`) |
| Duplication de **dossier** (`remapFileIds`) | Copie volontaire des flags |
| `replacePgn` / nouvelles paths | Nouvelles clés absentes = inactives (pas d’héritage pathId) |

## Tests

```text
typecheck OK
openingReviewActivationLot03.test.ts OK
openingReviewActivationReliability.test.ts OK
  — scénario 25 variantes / 1 ligne via CTA
  — migration malgré activation précoce
  — enable dossier récursif
  — duplicateOpening sans copie d’activation
  — perf ≥800 lignes < 2s
reviewPool / lot02 sheets / previewCompatibility OK
```

## Checklist Pixel

Différée → lot 13 · voir `docs/openings-0.0.8-cumulative-android-recipe.md` § Lot 03.

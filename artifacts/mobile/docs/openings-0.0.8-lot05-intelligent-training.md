# Lot 05 — Mon entraînement intelligent (0.0.8)

Branche : `cursor/openings-intelligent-training-01-c3c4`  
Base : `major-update/0.0.8` après merge #190 (`c509f45`, HEAD lot 04 `b8a6afd`)  
PR brouillon · Pas d’APK / EAS / bump `versionCode`. Recette Pixel **non déclarée**. Lot 06 **non démarré**.

## 0. Intégration lot 04

- HEAD validé : `b8a6afd`
- Typecheck + tests lot 04 OK
- Fusionné dans `major-update/0.0.8` → `c509f45`

## 1. Audit de l’existant (réutilisation)

| Zone | Module | Rôle Lot 05 |
|------|--------|-------------|
| SRS / mastery | `openingRevision/score.ts`, `applyOutcome.ts`, `reconstruct.ts` | États dus / fragiles / new |
| Sélection intelligente | `openingRevision/select.ts`, `pickIntelligentLive.ts` | Plan soft + live (jamais aléatoire silencieux) |
| Familles | `openingRevision/familyBalance.ts` | Diversité aléatoire ; intelligent priorise pédagogie |
| Pool Lot 03 | `listReviewPoolEntries` + activation | Périmètre exclusif |
| Today work | `openingPedagogy/todayWork.ts` | Buckets orthogonaux (stats) |
| Erreurs fréquentes | `frequentErrorCandidates.ts` (≥3) | Indicateur + raisons |
| Review UI | `/openings/review` | Lancement plan / stratégies |

**Hiérarchie intelligente actuelle** (inchangée) : overdue → due → fragile → near-due → rest ; mix 75/25 nouveautés ; pression retard → nouveautés ≤ 10 %.  
Intervalles SRS : `1, 3, 7, 14, 30, 60, 90` j ; gap indépendant 18 h.

## 2. Page Mon entraînement

Route : `/openings/training`  
Hub : carte dédiée avant Révision.

Sections :

1. Programme du jour (compteurs **exclusifs**) + CTA « Commencer la révision intelligente » (mode libre)
2. Pourquoi ces lignes ? (raisons structurées = moteur réel)
3. Prochaines échéances (7 jours, dues SRS réelles)
4. Continuer à apprendre (suggestions sans activation auto)
5. Liens stats / PGN / révision classique

Filtres : Tout / Blancs / Noirs (même périmètre compteurs ↔ recommandations ↔ lancement).

## 3. Codes de raisons

`TrainingReasonCode` → i18n `openings.trainReason.*`  
Mappés depuis `OpeningSelectionReason` via `reasonFromSelection` — pas d’algo parallèle.

## 4. Compteurs exclusifs vs chevauchements

Priorité exclusive : dues/retard → erreurs fréquentes → fragile → activées jamais évaluées.  
Les indicateurs de chevauchement (`overlap`) ne doivent **pas** être additionnés aux exclusifs.

## 5. Tests

```text
intelligentTrainingLot05.test.ts
typecheck
i18nCoverage (clés train*)
```

## 6. Mock / passation Codex

- Spec : `docs/openings-lot05-mon-entrainement-mock.png`
- Composants : ScreenHeader, DesignTokens Éclipse, Pressable cards, Ionicons
- Données : `IntelligentTrainingProgramme` (`lib/openingTraining`)

## 7. Hors scope

Pas de fusion lot 05. Pas d’APK. Pas de lot 06. Recette Pixel → lot 13.

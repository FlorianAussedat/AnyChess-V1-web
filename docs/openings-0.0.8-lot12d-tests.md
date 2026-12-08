# Ouvertures 0.0.8 · Résultats de validation du lot 12D

Les commandes Node et npm sont exécutées depuis `artifacts/mobile`.

## Commandes

```sh
EXPO_ROUTER_APP_ROOT="$PWD/app" node -e "require('expo-router/build/typed-routes').regenerateDeclarations(process.cwd() + '/.expo/types')"
npm run typecheck
npm run test:openings-lot12d
node --experimental-strip-types --import ./scripts/register-tsx-loader.mjs --test --test-concurrency=1 lib/openingStats/__tests__/*Pr05*.test.ts lib/openingStats/__tests__/openingStatsPr09Hardening.test.ts
node --experimental-strip-types --import ./scripts/register-tsx-loader.mjs --test-name-pattern='single monthly|merges remote|merges meta|legacy monthly' lib/openingStats/__tests__/openingStatsPr09LedgerShard.test.ts
node --experimental-strip-types --import ./scripts/register-tsx-loader.mjs --test --test-concurrency=4 lib/i18n/__tests__/*.test.ts lib/openings/__tests__/*.test.ts lib/openingRevision/__tests__/*.test.ts lib/openingTraining/__tests__/*.test.ts lib/openingTree/__tests__/*.test.ts lib/communityRepertoires/__tests__/*.test.ts lib/gameRepertoireAnalysis/__tests__/*.test.ts lib/openingPedagogy/__tests__/*.test.ts lib/openingStatsDashboard/__tests__/*.test.ts lib/openingsAssistance/__tests__/*.test.ts lib/continueLine/__tests__/*.test.ts lib/cloud/__tests__/cloudSyncLot10.test.ts lib/repertoire/__tests__/*[Ss]heet*.test.ts lib/personalBackup/__tests__/*.test.ts
node scripts/stats-preview/build.mjs /tmp/anychess-lot12d-web
node scripts/stats-preview/capture.mjs http://localhost:39829/ /tmp/anychess-lot12d-screens 33341 lot12d
```

Pour les captures, servir le dossier de sortie sur le port 39829 et utiliser un Chromium local avec le port de débogage 33341. Les écrans utilisent des données de démonstration et le catalogue une réponse contrôlée. Le [comparatif](openings-lot12d-captures/) indique la couverture visuelle.

## Résultats

| Vérification | Résultat |
| --- | --- |
| Typecheck mobile | Réussi |
| Lot 12D | 9/9 |
| Non-régression élargie, i18n comprise | 45/51, six échecs reproduits sur le HEAD du lot 12B |
| Journal des tentatives | PR05, PR05 Validation et PR09 Hardening réussis en séquentiel. Quatre cas ciblés PR09 LedgerShard réussis. |
| Captures et contrôles Chromium | 18/18 |

La suite Lot 12D vérifie la projection alternée dans les deux sens, les échéances et le plan communs, la convergence des copies d'une tentative, la prudence avec les preuves incomplètes, les volumes, la comparaison PGN et les opérations ciblées avec relecture du stockage. Elle couvre aussi la palette, les nœuds colorés et les réponses simulées du catalogue, dont l'expiration et le changement de compte.

La projection et deux plans prennent environ 17/78 ms (1 000/5 000 lignes) sur un premier passage dédié et 63/183 ms lors d'un passage en parallèle des suites élargies.

<details>
<summary>Résultat par fichier de la suite élargie</summary>

| Fichier | Résultat |
| --- | --- |
| `lib/cloud/__tests__/cloudSyncLot10.test.ts` | Réussi |
| `lib/communityRepertoires/__tests__/communityRepertoiresLot11.test.ts` | Réussi |
| `lib/continueLine/__tests__/alternateReciteLot04.test.ts` | Réussi |
| `lib/continueLine/__tests__/continueLine.test.ts` | Réussi |
| `lib/continueLine/__tests__/reciteEndMenuUi.test.ts` | Échec reproduit sur le lot 12B |
| `lib/continueLine/__tests__/reciteEndReview.test.ts` | Réussi |
| `lib/continueLine/__tests__/reciteLineUi.test.ts` | Échec reproduit sur le lot 12B |
| `lib/gameRepertoireAnalysis/__tests__/gameRepertoireAnalysisLot08.test.ts` | Réussi |
| `lib/gameRepertoireAnalysis/__tests__/gameRepertoireAnalysisLot08Reliability.test.ts` | Réussi |
| `lib/gameRepertoireAnalysis/__tests__/gameRepertoireAnalysisLot08Validation.test.ts` | Réussi |
| `lib/i18n/__tests__/i18nCoverage.test.ts` | Réussi |
| `lib/openingPedagogy/__tests__/attemptDetailAndFeeling.test.ts` | Réussi |
| `lib/openingPedagogy/__tests__/exerciseOutcomeClassification.test.ts` | Réussi |
| `lib/openingPedagogy/__tests__/pedagogicalState.test.ts` | Réussi |
| `lib/openingPedagogy/__tests__/pedagogyMigrationAndRates.test.ts` | Réussi |
| `lib/openingPedagogy/__tests__/pedagogyNonRegression.test.ts` | Réussi |
| `lib/openingPedagogy/__tests__/statsContractConsistency.test.ts` | Réussi |
| `lib/openingPedagogy/__tests__/statsReliabilityScenarios.test.ts` | Réussi |
| `lib/openingPedagogy/__tests__/visualHistoryAndCalendar.test.ts` | Réussi |
| `lib/openingPedagogy/__tests__/visualHistoryVolumePerf.test.ts` | Réussi |
| `lib/openingRevision/__tests__/openingRevisionPlanNote.test.ts` | Réussi |
| `lib/openingRevision/__tests__/openingRevisionPr06.test.ts` | Réussi |
| `lib/openingStatsDashboard/__tests__/dashboardTags.test.ts` | Réussi |
| `lib/openingStatsDashboard/__tests__/knowledgeStatsLot06.test.ts` | Réussi |
| `lib/openingStatsDashboard/__tests__/knowledgeStatsReliabilityLot06.test.ts` | Réussi |
| `lib/openingStatsDashboard/__tests__/openingLineProgress.test.ts` | Réussi |
| `lib/openingStatsDashboard/__tests__/openingStatsDashboardPr07.test.ts` | Réussi |
| `lib/openingStatsDashboard/__tests__/openingStatsDashboardValidation.test.ts` | Réussi |
| `lib/openingStatsDashboard/__tests__/openingStatsLayoutUx.test.ts` | Échec reproduit sur le lot 12B |
| `lib/openingStatsDashboard/__tests__/openingStatsUnifiedUx.test.ts` | Réussi |
| `lib/openingStatsDashboard/__tests__/openingsStatsDataAudit.test.ts` | Réussi |
| `lib/openingStatsDashboard/__tests__/visualHistoryUxWiring.test.ts` | Réussi |
| `lib/openingTraining/__tests__/intelligentTrainingLot05.test.ts` | Réussi |
| `lib/openingTraining/__tests__/intelligentTrainingReliabilityLot05.test.ts` | Réussi |
| `lib/openingTree/__tests__/openingTreeCorrective.test.ts` | Échec reproduit sur le lot 12B |
| `lib/openingTree/__tests__/openingTreeLot07.test.ts` | Réussi |
| `lib/openingTree/__tests__/openingTreeLot07Reliability.test.ts` | Réussi |
| `lib/openingTree/__tests__/openingTreePr08.test.ts` | Réussi |
| `lib/openingTree/__tests__/openingTreePr09Perf.test.ts` | Réussi |
| `lib/openingTree/__tests__/openingTreeVisibilityUx.test.ts` | Réussi |
| `lib/openings/__tests__/eclipseFocusThemeLot12b.test.ts` | Réussi |
| `lib/openings/__tests__/openingTrainingTheory.test.ts` | Réussi |
| `lib/openings/__tests__/openingsHubLoadPerf.test.ts` | Réussi |
| `lib/openings/__tests__/openingsLearnRestructure.test.ts` | Échec reproduit sur le lot 12B |
| `lib/openings/__tests__/openingsLot12d.test.ts` | Réussi |
| `lib/openings/__tests__/vc21RecipeFixes.test.ts` | Réussi |
| `lib/openingsAssistance/__tests__/assistanceAndNav.test.ts` | Réussi |
| `lib/personalBackup/__tests__/personalBackupLot09.test.ts` | Réussi |
| `lib/personalBackup/__tests__/personalBackupLot09Perf.test.ts` | Réussi |
| `lib/repertoire/__tests__/openingFolderSheetsLot02.test.ts` | Échec reproduit sur le lot 12B |
| `lib/repertoire/__tests__/openingFolderSheetsReliability.test.ts` | Réussi |

</details>

Les seuils de durée de PR05 ont échoué pendant une première exécution concurrente avec le typecheck et les autres suites. Les deux fichiers PR05 repassent en séquentiel.

## Limites de la validation

Les cas longs de partitionnement du journal, qui montent jusqu’à 100 000 événements, sont distincts de la validation ciblée consignée ici.

Les corpus de 1 000 et 5 000 lignes mesurent la projection et deux plans intelligents dans Node. Ils ne mesurent pas les entrées-sorties SQLite, la latence cloud ou le rendu Android.

Les parcours réseau Lichess et Chess.com, les opérations de bout en bout avec synchronisation réelle et la recette native sur Pixel 8 Pro restent à vérifier. Les tests de catalogue utilisent des réponses HTTP simulées. La migration Supabase du lot 11 reste une dépendance de production. La [checklist Android](openings-0.0.8-cumulative-android-recipe.md#lot-12d--à-vérifier-sur-pixel-8-pro) liste les vérifications sur appareil.

# Lot 06 — Connaissances, statistiques et progression (0.0.8)

Branche : `cursor/openings-knowledge-stats-01-c3c4`  
Base : `major-update/0.0.8` après merge #191 (`ff7411f`, HEAD lot 05 `a242095`)  
PR brouillon #192 · Pas d’APK / EAS / bump `versionCode`. Recette Pixel **non déclarée**. Lot 07 **non démarré**.

## 0. Intégration lot 05

- HEAD validé : `a242095`
- Typecheck + tests lot 05 OK
- Fusionné dans `major-update/0.0.8` → `ff7411f`

## 1. Audit (matrice)

| Fonctionnalité | Statut | Action Lot 06 |
|----------------|--------|---------------|
| États pédagogiques exclusifs | Existant | Réutilisé (`derivePedagogicalStates`) |
| Donut + légende | Manquant → livré | `PedagogicalKnowledgeDonut` |
| Compteur activation séparé | Manquant sur hub → livré | `reviewActivation` + barre (éligibilité **effective**) |
| Par ouverture (barres) | Existant / amélioré | Arbre récursif complet + « Voir toutes les lignes » |
| KPIs performances (n/d) | Existant / clarifié | Cartes n/d + temps / lignes distinctes / exercices terminés / dernière activité |
| Play vs Récite | Partiel → affiché | `modeComparison` sur overview |
| 20 / 10 tentatives | Existant | Conservé |
| Détail tentative + bifurcation | Partiel → fiabilisé | `parseBifurcationAttribution` + libellés FR/EN |
| Erreurs fréquentes ≥3 | Existant | Conservé |
| Terminologie maîtrise → connaissances | Amélioré | FR/EN hub stats |
| Lien Mon entraînement | Manquant → livré | CTA overview |
| Graphiques évolution | Existant | Conservés (pas d’historique inventé) |
| Tokens couleurs Lot 07 | Livré | `visualTokens.ts` |

**Réutilisation** : `buildOpeningStatsDashboard`, pedagogy modules, frequent errors, visual history — **pas** de second pipeline.

## 2. Définitions

- **Connaissances** : états pédagogiques exclusifs (jamais travaillées / en apprentissage / à consolider / acquises) sur **toutes** les lignes du périmètre.
- **Activation effective** : même SoT que Mon entraînement / `listReviewPoolEntries` — dossier+fichier activés **et** ligne activée après migration. Store indisponible / non migré → `available: false`, compteurs à 0 (jamais « tout activé »).
- **Performances** : indicateurs de période (1er essai = coups ; sans aide / parfaites = exercices) + temps, lignes distinctes, exercices terminés, dernière activité.
- **Échéances** : SRS mode-spécifiques (hors partition connaissances).
- **Crédit bifurcation** (UI) : « Ligne entièrement évaluée » / « Évaluation partielle après transposition » / « Aucun crédit de révision » — **jamais** les enums `full` / `partial-from-join` / `withheld`.

## 3. Fiabilisation (passe #192)

1. Activation effective dans `buildDashboard` via `isLineEffectivelyActivatedForReview`.
2. Bifurcations : décodage exact Lot 04 ; noms d’ouvertures/variantes ; changements successifs ; consultation historique sans PGN.
3. Par ouverture : plus de `slice(0, 8)` silencieux ; arbre dépliable ; clear `stateFilter` au changement de dossier ; donut → filtre d’état exact.
4. Préservation métriques activité / historique / graphiques.
5. Couleurs communes documentées dans `lib/openingStatsDashboard/visualTokens.ts` pour Lot 07. Thème Éclipse — pas de refonte globale.

## 4. Tests

- `knowledgeStatsLot06.test.ts`
- `knowledgeStatsReliabilityLot06.test.ts` (activation, bifurcation réelle Lot 04, >8 dossiers, perf 1k/5k, isolation)
- Non-régression pedagogy / dashboard / lots 01–05
- typecheck + i18nCoverage

### Perf `aggregateFolderPedagogy`

- 1 000 lignes / 80 dossiers : ~3 ms
- 5 000 lignes / 200 dossiers : ~14 ms  
(Complexité O(lignes × profondeur), plus O(dossiers × lignes).)

## 5. Mock / Codex

- Spec : `docs/openings-lot06-connaissances-performances-mock.png`
- Passation graphique globale → lot 12

## 6. Hors scope

Pas de fusion lot 06. Pas d’APK. Pas de lot 07. Pas d’arbre interactif (lot 07).

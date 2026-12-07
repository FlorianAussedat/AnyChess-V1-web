# Lot 06 — Connaissances, statistiques et progression (0.0.8)

Branche : `cursor/openings-knowledge-stats-01-c3c4`  
Base : `major-update/0.0.8` après merge #191 (`ff7411f`, HEAD lot 05 `a242095`)  
PR brouillon · Pas d’APK / EAS / bump `versionCode`. Recette Pixel **non déclarée**. Lot 07 **non démarré**.

## 0. Intégration lot 05

- HEAD validé : `a242095`
- Typecheck + tests lot 05 OK
- Fusionné dans `major-update/0.0.8` → `ff7411f`

## 1. Audit (matrice)

| Fonctionnalité | Statut | Action Lot 06 |
|----------------|--------|---------------|
| États pédagogiques exclusifs | Existant | Réutilisé (`derivePedagogicalStates`) |
| Donut + légende | Manquant → livré | `PedagogicalKnowledgeDonut` |
| Compteur activation séparé | Manquant sur hub → livré | `reviewActivation` + barre |
| Par ouverture (barres) | Existant / amélioré | Carte overview + activated/last activity |
| KPIs performances (n/d) | Existant / clarifié | Cartes numérateur/dénominateur |
| Play vs Récite | Partiel → affiché | `modeComparison` sur overview |
| 20 / 10 tentatives | Existant | Conservé |
| Détail tentative + bifurcation | Partiel → livré | `bifurcation` / crédit |
| Erreurs fréquentes ≥3 | Existant | Conservé |
| Terminologie maîtrise → connaissances | Amélioré | FR/EN hub stats |
| Lien Mon entraînement | Manquant → livré | CTA overview |
| Graphiques évolution | Existant | Conservés (pas d’historique inventé) |

**Réutilisation** : `buildOpeningStatsDashboard`, pedagogy modules, frequent errors, visual history — **pas** de second pipeline.

## 2. Définitions

- **Connaissances** : états pédagogiques exclusifs (jamais travaillées / en apprentissage / à consolider / acquises) sur **toutes** les lignes du périmètre.
- **Activation** : opt-in Lot 03 — orthogonale.
- **Performances** : indicateurs de période (1er essai = coups ; sans aide / parfaites = exercices).
- **Échéances** : SRS mode-spécifiques (hors partition connaissances).

## 3. Tests

- `knowledgeStatsLot06.test.ts`
- Non-régression pedagogy / dashboard / lots 01–05
- typecheck + i18nCoverage

## 4. Mock / Codex

- Spec : `docs/openings-lot06-connaissances-performances-mock.png`
- Passation graphique globale → lot 12

## 5. Hors scope

Pas de fusion lot 06. Pas d’APK. Pas de lot 07. Pas d’arbre interactif (lot 07).

# Lot 05 — Mon entraînement intelligent (0.0.8)

Branche : `cursor/openings-intelligent-training-01-c3c4`  
Base : `major-update/0.0.8` après merge #190  
PR brouillon #191 · Pas d’APK / EAS / bump `versionCode`. Recette Pixel **non déclarée**. Lot 06 **non démarré**.

## Fiabilisation (passe revue)

1. **Périmètre** — side + dossier/famille récursif ; `OpeningSessionScope` conserve le filtre pendant toute la session libre (plan soft, live, ligne suivante). Pool vide → pas d’élargissement.  
2. **Concordance** — tableau de bord et lancement partagent `buildOpeningSessionPlan` ; 1ʳᵉ recommandation = tête du plan ; raisons factuelles.  
3. **Jouer / Réciter** — deux CTA ; SRS mode-pur (`play` | `recite-line`). Connaissances pédagogiques partagées ; échéances propres au mode.  
4. **Suggestions** — pédagogie sur **tout** le répertoire scoped (y compris désactivées) ; pas de `slice(0,3)` ; dernier dossier via activité `learn`.  
5. **Navigation** — `study?…&pathId=` ; dossier → `/openings/{folderId}` ; liens cours / fiche / manage.  
6. **FE / compteurs** — filtrés périmètre + activation + révision + mode ; lignes ≠ positions.  
7. **Calendrier** — jours locaux ; retards dans aujourd’hui ; légendes explicites.  
8. **Chargement** — génération anti-stale ; erreurs migration/SQLite/stats visibles ≠ répertoire vide.  
9. **Docs algo** — pondérations 75/25, pression retard, live vs plan (voir `openings-0.0.8-lot05-algorithm.md`).  
10. **Tests** — `intelligentTrainingLot05` + `intelligentTrainingReliabilityLot05` (scope, modes, FE, overdue, 1k/5k).

## Page

Route : `/openings/training`  
Filtres : Tout / Blancs / Noirs + sélecteur de dossier (sous-dossiers inclus) + mode Jouer/Réciter.  
CTA : **Jouer** | **Réciter** (session libre).

## Hors scope

Pas de fusion lot 05. Pas d’APK. Pas de lot 06. Recette Pixel → lot 13.

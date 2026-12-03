# Checklist Pixel — Statistiques unifiées 0.0.8

Cases: OK / BUG / NON TESTÉ. Priorité: P0 critique · P1 important · P2 confort.

Base Preview : vc13 (`30ef096`). Ne pas installer d’APK tant que la PR n’est pas validée.

## A. Navigation / filtres

| ID | Action | Attendu | Prio | □ |
|----|--------|---------|------|---|
| N1 | Ouvrir Statistiques | Onglets Vue d’ensemble / Progression / Par ouverture / Erreurs lisibles, **aucun texte coupé** (surtout « Vue d’ensemble ») | P0 | |
| N2 | Vérifier filtres | Périodes 7/30/90/Début + couleur + dossiers/tags. **Plus de filtre Jouer/Récite/Réviser** | P0 | |
| N3 | Grands textes Android | Libellés non tronqués | P1 | |
| N4 | FR ↔ EN | Traductions cohérentes, pas de clé brute | P1 | |

## B. Vue d’ensemble

| ID | Action | Attendu | Prio | □ |
|----|--------|---------|------|---|
| O1 | Maîtrise actuelle | Score global + maîtrisées / apprentissage / fragiles / non évaluées | P0 | |
| O2 | Performances période | 1er essai + autonome + lignes travaillées + sessions (évolution si données) | P0 | |
| O3 | Section « Avec ou sans échiquier » | Deux barres Play vs Récite + texte dynamique (points, pas %) | P0 | |
| O4 | Échantillon faible | Message « pas assez de données » sans inventer un écart | P0 | |

## C. Progression / erreurs

| ID | Action | Attendu | Prio | □ |
|----|--------|---------|------|---|
| P1 | Onglet Progression | Une courbe maîtrise, puis 1er essai, puis autonome — **pas** de légendes multi-modes | P0 | |
| P2 | Peu d’historique | État compact « Pas encore assez de données » (pas de grand graphique vide à 0 %) | P0 | |
| E1 | Erreurs | Coups regroupés entre modes, provenance conservée | P1 | |
| E2 | Par ouverture | Une maîtrise par ligne, pas de colonnes par mode | P1 | |

## D. Réviser / données

| ID | Action | Attendu | Prio | □ |
|----|--------|---------|------|---|
| R1 | Sessions Réviser | Compent dans sessions / temps / lignes travaillées | P0 | |
| R2 | Consultation passive | N’augmente pas les taux ni la maîtrise | P0 | |
| R3 | Après update | Stats et maîtrise historiques conservées (pas de reset) | P0 | |

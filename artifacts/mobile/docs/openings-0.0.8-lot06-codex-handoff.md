# Passation graphique Codex — Lot 06

## Objectif

Affiner l’écran `/openings/stats` (Éclipse) pour coller au mock connaissances / performances, sans changer les agrégations métier.

## Référence

`docs/openings-lot06-connaissances-performances-mock.png`

## Déjà livré (agent)

- Donut `PedagogicalKnowledgeDonut` + légende (palette `visualTokens`)
- Barre activation **effective** (indisponible si store non migré)
- Carte « Par ouverture » en arbre récursif + accès à toutes les lignes
- Cartes performances n/d + temps / lignes distinctes / exercices / dernière activité
- Comparaison Jouer / Réciter
- Lien Mon entraînement
- Terminologie connaissances (FR/EN)
- Bifurcation / crédit humain FR/EN sur fiche tentative (pas d’enums bruts)
- Tokens couleurs connaissances + tentatives prêts pour Lot 07

## À peaufiner (Codex / lot 12)

- Espacements / hiérarchie typographique vs mock
- Grille 2×10 des 20 tentatives (icônes + légende visuelle)
- Barres d’évolution hebdomadaires (highlight dernier jour)
- Fonds résiduels clairs sur écrans hérités / modales
- Safe areas / petits écrans

## Contraintes

Ne pas inventer d’historique de connaissances.  
Ne pas dupliquer les recommandations de Mon entraînement.  
Pas d’arbre interactif (lot 07) — réutiliser `visualTokens`.  
Refonte globale → lot 12.  
Conserver le thème Éclipse.

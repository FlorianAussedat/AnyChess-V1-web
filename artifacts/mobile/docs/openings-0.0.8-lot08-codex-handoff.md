# Passation graphique Codex — Lot 08

## Objectif

Affiner `/parties/import` et `/parties/repertoire-analysis` (Éclipse) pour coller aux maquettes Lot 08 / fiabilisation, sans changer les règles métier.

## Références

- `docs/openings-lot08-import-classification-mock.png`
- `docs/openings-lot08-analyse-repertoire-mock.png`
- `docs/openings-lot08-analyse-repertoire-mock-v2.png` (fiabilisation — score X/Y, pastille sortie, point de divergence, grille d’actions)
- `docs/openings-lot08-reliability-issues.png` (points corrigés côté moteur)

## Déjà livré (agent)

- Rapport : résumé / conformité explicite / chronologie complète / divergence / actions
- Couleurs : conforme vert, sortie perso orange, adverse bleu, fin gris, transposition bleu clair
- Toutes les continuations préparées ; sélecteur de variante
- CTA Retravailler (depuis début) / PGN / Analyser / Arbre / Cours / Fiche pédagogique
- États uncovered / empty / invalid-fen ; libellés FR/EN
- Message « ce n’est pas un mauvais coup »

## À peaufiner (Codex / lot 12)

- Densité typo score « 8 / 9 coups »
- Pastille « Sortie personnelle »
- Grille 2×2 d’actions secondaires + icônes
- Breadcrumb MES PARTIES / ANALYSE
- Safe areas / fonds hérités
- Captures Pixel (APK lot 13)
- Perf réelle sur Pixel avec gros répertoire (le `setTimeout(0)` du lot 08 ne rend pas l’index/analyse non bloquants)

## Contraintes

Pas de rouge « faute ». Pas de score sans dénominateur. Pas d’activation / ajout auto. Refonte globale → lot 12. Recette Android → lot 13.

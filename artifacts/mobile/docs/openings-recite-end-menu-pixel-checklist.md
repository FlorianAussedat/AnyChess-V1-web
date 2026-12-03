# Checklist Pixel — Menu de fin « Récite la ligne » 0.0.8

Cases: OK / BUG / NON TESTÉ. Ne pas merger ni builder d’APK avant validation.

Compat : base `major-update/0.0.8` (inclut #166 stats unifiées ; indépendant de #167 hub load).

## A. Menu de fin (aligné Jouer)

| ID | Action | Attendu | □ |
|----|--------|---------|---|
| M1 | Terminer une ligne parfaitement (Blancs) | Panneau in-screen (stats + actions), pas de dialog bilan | |
| M2 | Terminer une ligne parfaitement (Noirs) | Idem, orientation Noirs à la révélation | |
| M3 | Terminer après erreur(s) puis correction | Stats erreurs / 1er essai / révélations correctes | |
| M4 | Erreur non terminale | « Révéler la réponse » / nouvelle tentative inchangés | |
| M5 | Rejouer / Nouvelle ligne / Retour | Actions présentes et fonctionnelles | |
| M6 | Jouer l’ouverture | TheoryDecisionPanel inchangé (Stockfish / analyser / etc.) | |

## B. Révélation échiquier

| ID | Action | Attendu | □ |
|----|--------|---------|---|
| B1 | Pendant l’exercice | Aucun échiquier visible | |
| B2 | À la fin (défaut) | Échiquier masqué + CTA « Révéler l’échiquier » | |
| B3 | Révéler après réussite | Position finale ; orientation correcte | |
| B4 | Révéler après erreur | Position du 1er coup manqué + attendu marqué | |
| B5 | Coup précédent / suivant | Parcourt toute la ligne théorique | |
| B6 | Masquer | Cache à nouveau l’échiquier | |

## C. Stats / maîtrise

| ID | Action | Attendu | □ |
|----|--------|---------|---|
| S1 | Révéler / naviguer / masquer après fin | Aucun nouvel événement, pas de 2e persist | |
| S2 | Révéler un coup **pendant** l’exercice | Comptage révélation inchangé | |
| S3 | Rejouer la même ligne | Nouvelle session stats (pas de réouverture de l’ancienne) | |

## D. Divers

| ID | Action | Attendu | □ |
|----|--------|---------|---|
| D1 | Clavier + voix FR/EN | Inchangés pendant l’exercice | |
| D2 | Mode avion | Fin + révélation locales OK | |

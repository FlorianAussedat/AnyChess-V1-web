# Checklist Pixel — tableau de bord stats (post-vc18)

Installer la Preview qui contient cette PR **par-dessus** vc18 (`com.anychess.preview`), sans désinstaller.

## P0 — Fiabilité des compteurs

| Action | Résultat attendu |
|--------|------------------|
| Ouvrir Stats après mise à jour | Aucun reset ; SQLite / PGN / maîtrise inchangés |
| Vue d’ensemble : précision 1er essai | Même numérateur/dénominateur que fiche ligne (même filtre) |
| Comparer calendrier vs « exercices terminés » | Chiffres peuvent différer ; libellés distincts (entraînements ≠ exercices terminés) |
| Tentative interrompue avec coups | Visible en gris ; contribue à la précision si plies évaluables ; **pas** un exercice échoué |
| Modalités avec/sans échiquier après interruption | Affiche le taux si dénominateur > 0 ; sinon masque la carte vide |

## P0 — Progression

| Action | Résultat attendu |
|--------|------------------|
| Un seul jour d’activité | Graphique premier essai visible (1 point), axes et dates lisibles |
| Jour sans activité | Absence de point (pas 0 %) |
| Toucher un point | Détail avec effectifs (ex. 54/63) |
| Zéro acquisition | Message « Aucune ligne acquise pour le moment » |
| Qualité des exercices | Histogrammes vert / jaune / orange / rouge uniquement pour exercices terminés |

## P1 — UX

| Action | Résultat attendu |
|--------|------------------|
| Mon répertoire | Effectifs + barre ; hint « état actuel » |
| Mes performances | Hint « période » ; interruptions indiquées sans carte dédiée |
| Que travailler maintenant ? | Seulement buckets > 0 ; actions utiles |
| Par ouverture | Barres segmentées par dossier (effectifs, pas % orphelin) |
| Difficultés | Onglet renommé ; état vide encourageant ; ≥3 présentations |
| Calendrier | Mois en toutes lettres ; détail jour avec temps ; légende d’intensité |
| FR ↔ EN | Aucune clé brute ; Difficultés / Difficulties |

## Hors scope

Pas d’APK Dev / Stable / main avant revue produit. Recette native Android = preuve Pixel ; tests automatisés = preuve logique.

# AnyChess 0.0.8 — Checklist Pixel 8 Pro (PR09)

Cases: OK / BUG / NON TESTÉ. Priorité: P0 critique · P1 important · P2 confort.

Ne pas utiliser les vraies ouvertures pour les tests destructifs.
Ne jamais effacer les données réelles du téléphone pour tester une réinitialisation.

## APK publiée

| Champ | Valeur |
|-------|--------|
| Fichier | `AnyChess-Preview-0.0.8-vc14-164c7a3.apk` |
| Téléchargement | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.8-preview-164c7a3/AnyChess-Preview-0.0.8-vc14-164c7a3.apk |
| Release | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/tag/v0.0.8-preview-164c7a3 |
| Package | `com.anychess.preview` |
| VersionName / Code | 0.0.8 / **14** |
| SHA code | `164c7a34c5775457633d53cad0b22f14c3fc899c` |
| Certificat | `83:CB:…:31:2C` (identique vc13) |
| Contenu | PR #166 stats unifiées (+ #164 arbre + #165 layout) |
| Checklist stats unifiées | `artifacts/mobile/docs/openings-unified-stats-pixel-checklist.md` |

## A. RECETTE RAPIDE (~15–20 min) — P0

| # | Chemin | Action | Attendu | □ |
|---|--------|--------|---------|---|
| Q1 | Install Preview 0.0.8 vc14 | Mise à jour in-place depuis vc13 | Compte, PGN, prefs conservés | |
| Q2 | Ouvertures → Récite | Clavier + voix FR | Pas d’annotation révélatrice | |
| Q3 | Répertoire | Dossiers / favoris / tags | Sync offline puis online | |
| Q4 | Stats → reset ligne | Reset B d’une session A+B+C | A et C conservés | |
| Q5 | Arbre | Filtrer Noirs, entraîner | Lignes hors branche absentes | |
| Q6 | Mode avion | Jouer / Récite / Réviser / Stats / Arbre | Tout local, Stockfish+Vosk | |
| Q7 | Thème clair/sombre + FR/EN | Basculer | Lisibilité OK | |

## Recette complète

| ID | Chemin | Action | Attendu | Prio | □ |
|----|--------|--------|---------|------|---|
| A1 | Install Preview vc14 | Update in-place depuis vc13 | Compte/session/prefs/ouvertures OK | P0 | |
| A2 | Dev vs Preview | Deux packages | Données isolées | P0 | |
| A3 | Post-update | Aucune invite désinstall | Pas de wipe | P0 | |
| B1 | Ouvertures → Récite | Clavier | Pas d’annotations révélatrices | P0 | |
| B2 | Récite | Voix FR puis EN | Hors ligne, modèles embarqués | P0 | |
| B3 | Récite | Abandon avant 1er coup | Pas d’échec compté | P1 | |
| B4 | Fin Récite | Bilan | Cohérent fiche ligne / dashboard | P0 | |
| C1 | Gérer | Créer dossiers imbriqués | Arborescence stable | P0 | |
| C2 | Gérer | Classement manuel drag | sortIndex conservé après sync | P0 | |
| D1 | Gérer | Favori | Sidecar + miroir priority | P0 | |
| D2 | Gérer | Tags multi-fichiers | Pas de doublon catalogue | P1 | |
| E1 | Arbre → variante | Créer depuis chemin | Nouvelle ligne path-aware | P1 | |
| E2 | Doublons import | PGN déjà présent | Skip par défaut | P1 | |
| F1 | Annoter | Flèches / cases | Thèmes clair+sombre | P0 | |
| F2 | Récite après annotate | Lancer exercice | Annotations non révélées | P0 | |
| G1 | Export PGN | Multi-lignes | AnyChessSide/Folder/Tags/Favorite | P1 | |
| G2 | Réimport | Confirmer restore meta | Favoris/tags si Oui ; dossier user inchangé | P1 | |
| G3 | Import invalide | Persistance échoue | Rollback atomique | P1 | |
| H1 | Stats | Modes Récite/Jouer | Séparés | P0 | |
| H2 | Stats | Jamais évalué | null ≠ 0% | P0 | |
| H3 | Dashboard / fiche / arbre | Même ligne | Pas de double comptage | P0 | |
| I1 | Réviser | File SRS | Algorithme PR06 inchangé | P0 | |
| J1 | Stats hub | 4 sections + filtres | Dual entry OK | P0 | |
| J2 | Historique maîtrise | Date passée | Events ≤ date ; pas score actuel | P1 | |
| K1 | Arbre graphique | Pan / pinch | Pas de rebuild modèle | P1 | |
| K2 | Arbre liste | Déplier / sélection | IDs stables après exercice | P0 | |
| K3 | Transpositions | Nœud partagé | Affichage correct | P1 | |
| L1 | Reset ligne B (session A+B+C) | Confirmer | A+C gardés, B reset | P0 | |
| L2 | Reset dossier + sous-dossiers | Confirmer | Hors dossier intact | P0 | |
| L3 | Après reset | Nouvel entraînement | Résultats post-reset visibles | P0 | |
| M1 | Mode avion cold start | Compte déjà connecté | Répertoire/arbre/exercices/stats | P0 | |
| M2 | Offline edit puis online | Sync | Pas de résurrection tombstones | P0 | |
| N1 | Deux clients 0.0.8 | Concurrent edits | LWW prévisible | P1 | |
| N2 | 0.0.7 réécrit sans sortIndex | Sync avec 0.0.8 | Classement manuel conservé | P0 | |
| O1 | Thème clair/sombre | Parcourir ouvertures | Lisibilité | P0 | |
| O2 | FR / EN | Basculer | i18n openings | P0 | |
| O3 | Retour Android | Depuis exercices | Filtres conservés | P1 | |
| P1–P5 | Blind / Puzzles / Finales / Analyse / Records | Smoke | Pas de régression Records | P2 | |

## Corpus PGN/FEN (fictifs)

```
[Event "PR09-A"]
[AnyChessSide "white"]
[AnyChessFolder "Tests/PR09"]
[AnyChessTags "qa,tree"]
[AnyChessFavorite "1"]

1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 *
```

```
[Event "PR09-B custom"]
[FEN "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2"]
[SetUp "1"]

1. Nf3 Nc6 2. Bb5 *
```

Transposition:

```
1. d4 Nf6 2. c4 e6 *
1. c4 e6 2. d4 Nf6 *
```

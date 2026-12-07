# Lot 08 — Analyse des parties personnelles selon le répertoire

Branche : `cursor/games-repertoire-analysis-01-c3c4`  
Base : `major-update/0.0.8` après merge #193 (`ea11d3f`, HEAD lot 07 `1bf8951`)  
PR brouillon · Pas d’APK / EAS / bump `versionCode`. Recette Pixel **non déclarée**. Lot 09 **non démarré**.

## 0. Intégration lot 07

- HEAD validé : `1bf8951`
- Contrôles typecheck / tests lot 07 OK
- Fusionné → `ea11d3f` sur `major-update/0.0.8`
- Branche indépendante créée depuis ce HEAD

## 1. Audit

Voir `openings-0.0.8-lot08-audit.md`.

## 2. Fonctionnalités livrées

| Zone | Détail |
|------|--------|
| Import bibliothèque | Fichier / collage / multi-parties / prévisualisation / doublons → `GameLibraryStore` (pas le répertoire) |
| Plateformes | Liens Chess.com + Lichess « Ouvrir » ; fetch public Lichess ponctuel (max 20) ; Chess.com API reportée |
| Camp joueur | Explicit / username profil / modal si ambigu |
| Comparaison | Index camp (toutes lignes) + `lookupAlternateContinuations` |
| Rapport | `/parties/repertoire-analysis` — résumé, conformité, chronologie, divergence, actions |
| Pédagogie | PGN, analyseur, arbre, fiche dossier, retravailler variante (début de ligne) |
| Enrichissement | Action volontaire existante « ajouter aux ouvertures » — jamais auto |
| Isolation | `GAME_REPERTOIRE_ANALYSIS_ISOLATION` — pas SRS / stats / FE / records |

## 3. Règles de comparaison

1. Construire `AlternateMoveIndex` pour le **camp étudié** (dossiers `side`), **toutes** les lignes (activées ou non).
2. Pour chaque ply : lookup UCI sur `positionKey(fenBefore)` — jamais ECO / SAN seul comme preuve.
3. Classification :
   - `conforming` — coup dans la ligne suivie
   - `alternate-conforming` — autre ligne du répertoire
   - `personal-exit` — coup utilisateur hors répertoire alors que des SAN sont connus
   - `opponent-exit` — coup adverse hors répertoire
   - `end-of-preparation` — plus aucune continuation connue (feuille)
   - `transposition-return` — retour / transposition vers une position indexée
   - `undetermined` / `out-of-book` — hors couverture
4. Un coup hors répertoire **n’est pas** une faute Stockfish.
5. Taux de conformité = coups personnels conformes (+ alt / transpose in-book) / coups personnels jusqu’à (et y compris si personnelle) la première sortie. **Sortie adverse** : dénominateur = coups utilisateur **avant** la sortie adverse (pas de pénalité).

## 4. Exemple chiffré

Répertoire Noir : Maróczy `… g6 c4` (+ variante `… d6`).  
Partie : `1.e4 c5 2.Nf3 Nc6 3.d4 a6` (Noir = utilisateur).

| Métrique | Valeur |
|----------|--------|
| Coups personnels conformes | 2 (`c5`, `Nc6`) |
| Premier coup hors répertoire | ply de `a6` (sortie personnelle) |
| Continuations préparées à la divergence | ex. `cxd4` |
| Cause | `personal` |
| Impact SRS / stats exercices | aucun |

## 5. Plateformes

Voir `openings-0.0.8-lot08-platform-feasibility.md`.

## 6. Performances (benches Node)

| Lignes index | Index (ms) | Analyse 1 partie (ms) |
|--------------|------------|------------------------|
| 1 000 | ~260 | ~7 |
| 5 000 | ~1 390 | ~5 |

Source : `gameRepertoireAnalysisLot08.test.ts` (`[lot08-bench]`). Stockfish **non** lancé.

## 7. Tests

- `lib/gameRepertoireAnalysis/__tests__/gameRepertoireAnalysisLot08.test.ts`
- Typecheck OK ; suites lots 02–07 pertinentes + `analysesLibraryUi`

## 8. Maquettes / Codex

- `docs/openings-lot08-import-classification-mock.png`
- `docs/openings-lot08-analyse-repertoire-mock.png`
- Passation : `openings-0.0.8-lot08-codex-handoff.md` (lot 12)

## 9. Limitations

- Chess.com : pas de fetch public branché (pagination mensuelle) — liens export + PGN manuel.
- Captures Pixel / APK reportées au lot 13.
- Retravail / exercice depuis le **début** de ligne (milieu non fiable, aligné lot 07).
- Cache rapports mémoire invalidé par fingerprint répertoire (pas encore sync cloud lots futurs).

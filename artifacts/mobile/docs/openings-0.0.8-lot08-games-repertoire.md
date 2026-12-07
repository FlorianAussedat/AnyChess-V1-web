# Lot 08 — Analyse des parties personnelles selon le répertoire

Branche : `cursor/games-repertoire-analysis-01-c3c4`  
Base : `major-update/0.0.8` après merge #193 (`ea11d3f`, HEAD lot 07 `1bf8951`)  
PR brouillon #194 · Pas d’APK / EAS / bump `versionCode`. Recette Pixel **non déclarée**. Lot 09 **non démarré**.

## 0. Intégration lot 07

- HEAD validé : `1bf8951` → fusionné `ea11d3f`
- Branche indépendante depuis ce HEAD

## 1. Audit

Voir `openings-0.0.8-lot08-audit.md`.

## 2. Fonctionnalités + passe de fiabilisation

| Zone | Détail |
|------|--------|
| Import bibliothèque | Fichier / collage / multi → `GameLibraryStore` (≠ répertoire) |
| Plateformes | Liens export + fetch Lichess public ponctuel ; Chess.com reporté |
| Camp | Explicit / pseudo / modal |
| Comparaison | Toutes les lignes ; `preferActivated: false` sans malus désactivé |
| Rapport | Chronologie complète ; états uncovered / empty / invalid-fen ; FR |
| Pédagogie | `n{ply}` analyseur ; arbre focus FEN ; cours `pathId`+`ply` ; fiche lot 02 |
| Variantes | `divergenceLines` + toutes SAN préparées + choix UI |
| Cache | Fingerprint account + game + contentRevision + activation **structurelle** (statut, move, rename, portes folder/file, PGN) ; LRU 32 |
| Isolation | Pas SRS / stats / FE / records / activation auto ; invalidation compte / partie |
| Chronologie | `moveNumber` / camp au trait issus de la FEN (y compris départ custom) |
| Cours | Ancre = `line.divergencePlyIndex` par variante (transpositions incluses) |
| Retravail | Éligibilité **recalculée** live avant lancement (pas le flag du rapport) |

## 3. Règle de conformité (unique)

- **Numérateur** : coups user `conforming` \| `alternate-conforming` \| `transposition-return`
- **Dénominateur** : numérateur + `personal-exit` uniquement
- **Exclus** : fin de préparation, sortie adverse, uncovered, out-of-book
- Retour transposition compté **une fois** (transition hors → dans)

## 4. Exemple

Répertoire Noir Najdorf/Dragon ; partie jusqu’à `… Nc3 h6` :

| Métrique | Valeur |
|----------|--------|
| Conformes | coups noirs jusqu’à Nf6 |
| Préparés à la divergence | `a6` · `g6` |
| Cause | `personal` |
| Taux | conformes / (conformes + 1 sortie) |

## 5. Perf

| Lignes | Index | Analyse |
|--------|-------|---------|
| 1 000 | ~260 ms | ~7 ms |
| 5 000 | ~1,4 s | ~5 ms |

Index différé via `setTimeout(0)` : décale le démarrage **après** le tick de rendu, mais le travail d’index/analyse reste **synchrone et bloquant** une fois lancé (pas de chunking / worker). Fingerprint calculé **avant** rebuild index.

**Recette Pixel (lot 13)** : vérifier jank / ANR sur appareil réel avec gros répertoire ; ne pas déclarer la perf mobile OK dans ce lot.

## 6. Tests

- `gameRepertoireAnalysisLot08.test.ts`
- `gameRepertoireAnalysisLot08Reliability.test.ts`
- `gameRepertoireAnalysisLot08Validation.test.ts` (sortie→retour→conformes, FEN, ply par variante, fingerprint structurel, éligibilité live)
- Typecheck OK ; non-régression lots 04 / 07 / i18n / analysesLibraryUi

## 7. Maquettes / Codex

- `docs/openings-lot08-analyse-repertoire-mock-v2.png`
- `docs/openings-lot08-reliability-issues.png`
- Passation : `openings-0.0.8-lot08-codex-handoff.md`

## 8. Limitations restantes (acceptées 0.0.8)

- Import Chess.com **manuel** (fetch public reporté)
- Retravail depuis le **début** de la variante
- Graphisme définitif → lot 12
- Recette Android / captures Pixel → lot 13
- Focus arbre dépend du modèle reconstruit avec le bon camp/dossier
- Pas de sync cloud des rapports (fingerprint local)
- `setTimeout(0)` ≠ calcul non bloquant (voir §5)

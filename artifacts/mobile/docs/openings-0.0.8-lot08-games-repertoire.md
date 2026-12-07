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
| Cache | Fingerprint account + game + contentRevision + activation ; LRU 32 |
| Isolation | Pas SRS / stats / FE / records / activation auto |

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

Index différé (`setTimeout(0)`) ; fingerprint **avant** rebuild index.

## 6. Tests

- `gameRepertoireAnalysisLot08.test.ts`
- `gameRepertoireAnalysisLot08Reliability.test.ts`
- Typecheck OK ; non-régression lots 04 / 07 / i18n / analysesLibraryUi

## 7. Maquettes / Codex

- `docs/openings-lot08-analyse-repertoire-mock-v2.png`
- `docs/openings-lot08-reliability-issues.png`
- Passation : `openings-0.0.8-lot08-codex-handoff.md`

## 8. Limitations restantes

- Chess.com fetch public toujours reporté
- Captures Pixel / APK → lot 13
- Retravail depuis le **début** de ligne (annoncé clairement)
- Focus arbre dépend du modèle reconstruit avec le bon camp/dossier
- Pas de sync cloud des rapports (fingerprint local)

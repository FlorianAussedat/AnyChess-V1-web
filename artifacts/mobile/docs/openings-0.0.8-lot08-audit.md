# Lot 08 — Audit de l’existant (parties vs répertoire)

Branche : `cursor/games-repertoire-analysis-01-c3c4`  
Base : `major-update/0.0.8` après merge #193 (`ea11d3f`, HEAD lot 07 `1bf8951`)  
PR brouillon · Pas d’APK / EAS / bump `versionCode`. Recette Pixel **non déclarée**. Lot 09 **non démarré**.

## Synthèse

La bibliothèque de parties (`GameLibraryStore`, import PGN, analyseur Stockfish, lecteur, annotations) et les index de répertoire (Lot 04 `AlternateMoveIndex`, Lot 07 arbre) sont **réutilisés**.  
Lot 08 ajoute une **analyse de correspondance** distincte de Stockfish — jamais une seconde bibliothèque ni un second moteur.

## Matrice

| Capacité | Statut | Action Lot 08 |
|----------|--------|---------------|
| Bibliothèque de parties | **EXISTS** | Réutiliser `gameLibraryStore` / fingerprints / dossiers |
| Import fichier PGN + multi-parties | **EXISTS** | `PgnImportPanel` + `importPgnText` ; sauvegarde bibliothèque |
| Collage PGN / prévisualisation / sélection | **EXISTS** | Conservé via panel partagé |
| Doublons | **EXISTS** | Fingerprints inchangés |
| Métadonnées (joueurs, date, résultat, ECO, cadence, commentaires) | **EXISTS** | Conservées à l’import |
| Analyseur Stockfish | **EXISTS** | Non lancé pendant la comparaison répertoire |
| Lecteur PGN / commentaires | **EXISTS** | Liens pédagogiques vers analyser / coups |
| Import répertoire d’ouvertures | **EXISTS** (séparé) | Ne jamais confondre avec import parties |
| `AlternateMoveIndex` / transpositions / alternatives | **EXISTS** (Lot 04) | Index camp complet, lignes activées **et** désactivées |
| Arbre interactif | **EXISTS** (Lot 07) | CTA « Voir dans l’arbre » |
| Enrichissement manuel variante | **EXISTS** | Bouton bibliothèque → dossier ouvertures (volontaire) |
| Chess.com / Lichess sync auto | **ABSENT** (volontaire) | Liens export + fetch Lichess public ponctuel optionnel |
| Analyse « Jusqu’où ai-je respecté ma préparation ? » | **DONE** | `analyzeGameAgainstRepertoire` + écran rapport |

## Réutilisation lots 01–07

| Lot | Asset | Usage Lot 08 |
|-----|--------|--------------|
| 01 | `cachedTrainingPathsForPgn`, `positionKey` | Index positions |
| 02 | Fiches dossier | CTA cours |
| 03 | Activation | Annotée `reviewEligible` ; **jamais** filtre d’exclusion ; pas d’activation auto |
| 04 | `lookupAlternateContinuations` | Correspondance / alt / transposition |
| 05 | Programme intelligent | **Non** utilisé comme filtre |
| 06 | Stats connaissances | **Non** alimentées par parties réelles |
| 07 | Arbre | Navigation pédagogique |

## Hors scope

Pas de fusion Lot 08. Pas d’APK. Pas de Lot 09. Pas de sync permanente de comptes externes. Pas d’IA générative. Pas de pollution SRS / records / erreurs fréquentes d’exercices.

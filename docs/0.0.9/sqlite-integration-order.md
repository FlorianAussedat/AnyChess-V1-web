# Intégration SQLite 0.0.9 — ordre des dépendances

Objectif : Preview complète et fiable, sortie progressive de Rehearsal.  
**Aucune activation Preview/production, aucune fusion, aucun bump `versionCode` sans GO explicite.**

## Ordre

| Étape | Contenu | Dépend de | Point de contrôle |
| --- | --- | --- | --- |
| **Lot 03** | Imports produit PGN / Lichess / Chess.com → SQLite (`importPgnText` → `addGames` + journal) | Lots 1–2 (journal / abandon / reprise) | Tests Node `lot03ImportPipeline` + KV `importPipelineLot13cBis` verts |
| **Migration réelle** | Design + preuve de migration de bibliothèques AsyncStorage non synthétiques (hors `synthetic_only`) | Lot 03 (imports déjà SQLite-safe) | Rapport migration + GO avant tout chemin Preview |
| **Lot 06** | Sync bibliothèque publiée (pagination, conflits) | Migration réelle + refus cloud actuel | Suite sync + garde « sync refusée tant que non prêt » |
| **Retour arrière** | Procédure documentée « rester sur KV / ne pas publier / archives » | Tous les lots ci-dessus | Checklist GO/NO GO Preview |
| **Compatibilité** | Ouvertures, stats, progression, préférences, sauvegardes `.anychess` | Chemins ci-dessus | Matrice de non-régression Node + Rehearsal ciblé |
| **Candidate Preview** | Binaire Preview avec SQLite encore **désactivé** ou activation explicite | GO Florian | `versionCode` Preview seulement après validation |

## Règles d’exécution

1. Pas d’APK Rehearsal à chaque lot — tests locaux / CI automatisés d’abord.
2. Réutiliser les preuves A–J émulateur et H–J/Stockfish Pixel ; ne pas rejouer sans cause de non-régression.
3. Rehearsal reste le banc de preuve produit isolé jusqu’à activation Preview.
4. Les lots suivants démarrent seulement après le rapport et les blocages du lot courant.

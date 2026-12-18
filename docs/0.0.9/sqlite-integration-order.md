# Intégration SQLite 0.0.9 — ordre des dépendances

Objectif : Preview complète et fiable, sortie progressive de Rehearsal.  
**Aucune activation Preview/production, aucune fusion, aucun bump `versionCode` sans GO explicite.**

## Ordre

| Étape | Contenu | Dépend de | Point de contrôle | État |
| --- | --- | --- | --- | --- |
| **Lot 03** | Imports produit PGN / Lichess / Chess.com → SQLite | Lots 1–2 | [lot03-import-sqlite-report.md](./lot03-import-sqlite-report.md) | **GO technique** |
| **Migration réelle** | Bibliothèques AsyncStorage produit-shaped → SQLite (gates fermés) | Lot 03 | [real-migration-report.md](./real-migration-report.md) | **GO technique** |
| **Lot 06** | Garde sync + suspension blob ; protocole paginé futur | Migration réelle | [lot06-sync-report.md](./lot06-sync-report.md) | **GO garde** / **NO GO** sync complète |
| **Retour arrière** | Rester sur KV / ne pas publier / archives / `.anychess` | Lots ci-dessus | [sqlite-rollback-procedure.md](./sqlite-rollback-procedure.md) | **GO** procédure |
| **Compatibilité** | Ouvertures, stats, progression, préférences, sauvegardes | Chemins ci-dessus | [sqlite-compatibility-matrix.md](./sqlite-compatibility-matrix.md) | **GO** matrice Node |
| **Candidate Preview** | Binaire Preview ; SQLite encore **désactivé** sauf GO activation | GO Florian | [sqlite-preview-candidate-verdict.md](./sqlite-preview-candidate-verdict.md) | **NO GO** activation |

## Règles d’exécution

1. Pas d’APK Rehearsal à chaque lot — tests locaux / CI automatisés d’abord.
2. Réutiliser les preuves A–J émulateur et H–J/Stockfish Pixel ; ne pas rejouer sans cause.
3. Rehearsal reste le banc de preuve produit isolé jusqu’à activation Preview.
4. Arrêt obligatoire avant fusion, activation SQLite, bump `versionCode`, compilation candidate Preview.

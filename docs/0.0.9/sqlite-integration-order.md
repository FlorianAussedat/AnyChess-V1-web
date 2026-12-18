# Intégration SQLite 0.0.9 — ordre des dépendances

Objectif : Preview complète et fiable, sortie progressive de Rehearsal.  
**Aucune activation Preview/production, aucune fusion, aucun bump `versionCode` sans GO explicite.**

## Ordre

| Étape | Contenu | Point de contrôle | État |
| --- | --- | --- | --- |
| **Lot 03** | Imports produit → SQLite | [lot03](./lot03-import-sqlite-report.md) | **GO technique** |
| **Migration réelle** | Bibliothèques produit-shaped | [real-migration](./real-migration-report.md) | **GO technique** |
| **Lot 06 garde blob** | Suspension KV + autres docs | [lot06](./lot06-sync-report.md) | **GO garde** |
| **Lot 06 sync paginée** | Protocole client + Memory remote | [lot06-paginated](./lot06-paginated-sync-report.md) | **GO technique** / **NO GO** serveur |
| **Activation contrôlée** | Flags Preview OFF + hook démarrage | [activation](./preview-sqlite-activation.md) | **GO mécanisme** / **NO GO** ON |
| **Retour arrière** | Rester KV / archives / `.anychess` | [rollback](./sqlite-rollback-procedure.md) | **GO** |
| **Compatibilité** | Matrice Node | [matrix](./sqlite-compatibility-matrix.md) | **GO** |
| **Upgrade Preview** | Harnais interrupt/resume/sync | [upgrade](./preview-upgrade-qualification.md) | **GO technique** |
| **Candidate Preview** | Compilation / activation | [qualification V0.0.9](./v009-final-qualification.md) | **NO GO** produire la candidate |

## Règles

1. Pas d’APK à chaque lot — tests Node d’abord.  
2. Réutiliser preuves Rehearsal A–J / Pixel H–J ; ne pas rejouer sans cause.  
3. Arrêt avant fusion, activation, bump `versionCode`, compilation candidate sans GO.

# Lot 02C · Raccordement de la bibliothèque

## Périmètre de cette passe

Base vérifiée `6c9b7dce7760bebacc22d73d4642836ec6c31bb1` de #231, qui contient #230 à `56b9468415eaa63cbe279e46bc022509318a8f27`. Cette branche s'appuie sur les deux brouillons pour isoler son diff. Avant intégration, vérifier de nouveau l'ascendance et réexaminer les changements propres au Lab. Aucun accord de fusion ou d'activation ne découle de cette passe.

Le singleton distribué reste sur le document historique. La nouvelle entrée explicite `GameLibraryStore.forPublishedFixture` exige une base isolée déjà publiée et un environnement Lab ou Node avec stockage mémoire. Aucune installation de schéma, migration automatique, publication ou suppression au démarrage. Cette passe ne corrige donc pas encore le quota des imports des utilisateurs.

| Chemin | Comportement |
|---|---|
| Démarrage et façade KV | Contrôle indépendant du marqueur Lab. Un schéma incohérent, une opération du propriétaire ou une preuve de bascule bloquent le chemin historique. Les anciennes installations sans tables de bibliothèque gardent le chemin KV. |
| Bibliothèque et dossiers | Une seule vue cohérente par chargement. Les lectures tardives invalidées sont écartées. Les liens de dossiers ne bouclent pas sur un parent déjà visité. |
| Lecteur, analyseur et sélection pédagogique | Accès par identifiant quand celui-ci est connu. Vérification du SHA du PGN SQLite et contrôle de la validité de la vue avant présentation. |
| Recherche et édition sur fixture publiée | Recherche par pages, renommage transactionnel limité aux colonnes du titre, de la date et de la révision. Échec de relecture ou changement de contexte annule la transaction. |
| Imports, mutations non compatibles, sauvegarde, restauration et synchronisation | Refus du chemin document pour une bibliothèque réservée ou publiée. Aucun nouveau contrat distant. Le refus d'accès à la clé ne prouve pas l'atomicité de toutes les opérations multi-documents. |

La projection locale de compatibilité est limitée provisoirement à 1 000 lignes par table et 8 Mio cumulés de colonnes variables, vérifiés dans la transaction. Ces seuils de test ne constituent pas une limite produit. Au-delà, refus explicite de la vue complète sans troncature. La recherche paginée et l'accès individuel restent disponibles via le store. L'écran complet doit encore adopter une navigation paginée avant une activation réelle.

## Vérifications sur données synthétiques

Dans `artifacts/mobile`, typecheck TypeScript réussi, `npm run test:game-library-sqlite` 7 fichiers sur 7 et `npm run test:storage-lab` 14 sur 14. Onze autres fichiers passent pour le démarrage 02A, l'invité, les comptes, la sauvegarde, la bibliothèque, les dossiers et l'analyse. Le lanceur compte les fichiers.

Les huit cas de `lib/gameLibrary/sqlite/__tests__/product02c.test.ts` couvrent invité et compte sur SQLite fichier, source compressée avec quota simulé puis lecture de la clé interdite, renommage après réouverture, refus de restauration en cours, A → B → A, interruption et publication sans marqueur Lab, projection trop grande, rollback sur PGN altéré, lecture historique retardée, génération modifiée, preuve et schéma endommagés. Les tests de conservation comparent aussi les clés physiques avant et après. Seules les fixtures de test sont altérées.

Le test supplémentaire `analysesLibraryUi.test.ts` donne 7 réussites et 1 échec sur cette branche et sur la base. Le test « Lot 08/13C parties import saves to library and fetches platforms in-app » attend le motif `importPgnText`. La suite générale n'a pas été rejouée dans cette passe. Aucun essai natif de ces modifications. La [recette vc13](lot02c-storage-lab-vc13.md) concerne le moteur précédent.

## Avant activation

- Éprouver le routage dans les écrans natifs avec des comptes isolés, notamment les sessions de lecteur, la navigation après changement de compte et les listes paginées.
- Garantir l'exclusion des écritures KV déjà engagées pendant une future bascule. La vérification de routage seule ne constitue pas un verrou atomique entre deux moteurs.
- Valider les opérations multi-documents de sauvegarde, restauration, changement de compte et synchronisation avant de les autoriser. Garder les sources historiques et les extensions originales.
- Tester les bibliothèques anciennes, les PGN longs, les limites natives de lecture, le manque de mémoire et la saturation réelle sur environnement synthétique Android. Aucune nouvelle campagne de très gros volumes requise ici.
- Revoir la [feuille de route](roadmap.md) avant toute décision explicite d'activation. Le lot 03 reste à part.

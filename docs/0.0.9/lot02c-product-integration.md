# Lot 02C · Raccordement de la bibliothèque

## Première passe

Base vérifiée `6c9b7dce7760bebacc22d73d4642836ec6c31bb1` de #231, qui contient #230 à `56b9468415eaa63cbe279e46bc022509318a8f27`. Cette branche s'appuie sur les deux brouillons pour isoler son diff. Avant intégration, vérifier de nouveau l'ascendance et réexaminer les changements propres au Lab. Aucun accord de fusion ou d'activation ne découle de cette passe.

Le singleton distribué reste sur le document historique. La nouvelle entrée explicite `GameLibraryStore.forPublishedFixture` exige une base isolée déjà publiée et un environnement Lab ou Node avec stockage mémoire. Aucune installation de schéma, migration automatique, publication ou suppression au démarrage. Cette passe ne corrige donc pas encore le quota des imports des utilisateurs.

| Chemin | Comportement |
|---|---|
| Démarrage et façade KV | Contrôle indépendant du marqueur Lab. Un schéma incohérent, une opération du propriétaire ou une preuve de bascule bloquent le chemin historique. Les anciennes installations sans tables de bibliothèque gardent le chemin KV. |
| Bibliothèque et dossiers | Une seule vue cohérente par chargement. Les lectures tardives invalidées sont écartées. Les liens de dossiers ne bouclent pas sur un parent déjà visité. |
| Lecteur, analyseur et sélection pédagogique | Accès par identifiant quand celui-ci est connu. Vérification du SHA du PGN SQLite et contrôle de la validité de la vue avant présentation. |
| Recherche et édition sur fixture publiée | Recherche par pages, renommage transactionnel limité aux colonnes du titre, de la date et de la révision. Échec de relecture ou changement de contexte annule la transaction. |
| Imports, mutations non compatibles, sauvegarde, restauration et synchronisation | Refus du chemin document pour une bibliothèque réservée ou publiée. Aucun nouveau contrat distant. Le refus d'accès à la clé ne prouve pas l'atomicité de toutes les opérations multi-documents. |

La projection locale de compatibilité est limitée provisoirement à 1 000 lignes par table et 8 Mio cumulés de colonnes variables, vérifiés dans la transaction. Ces seuils de test ne constituent pas une limite produit. Au-delà, refus explicite de la vue complète sans troncature. La recherche paginée et l'accès individuel restent disponibles via le store. La seconde passe traite la navigation paginée.

## Vérifications de la première passe

Dans `artifacts/mobile`, typecheck TypeScript réussi, `npm run test:game-library-sqlite` 7 fichiers sur 7 et `npm run test:storage-lab` 14 sur 14. Onze autres fichiers passent pour le démarrage 02A, l'invité, les comptes, la sauvegarde, la bibliothèque, les dossiers et l'analyse. Le lanceur compte les fichiers.

Les huit cas de `lib/gameLibrary/sqlite/__tests__/product02c.test.ts` couvrent invité et compte sur SQLite fichier, source compressée avec quota simulé puis lecture de la clé interdite, renommage après réouverture, refus de restauration en cours, A → B → A, interruption et publication sans marqueur Lab, projection trop grande, rollback sur PGN altéré, lecture historique retardée, génération modifiée, preuve et schéma endommagés. Les tests de conservation comparent aussi les clés physiques avant et après. Seules les fixtures de test sont altérées.

Le test supplémentaire `analysesLibraryUi.test.ts` donne 7 réussites et 1 échec sur cette branche et sur la base. Le test « Lot 08/13C parties import saves to library and fetches platforms in-app » attend le motif `importPgnText`. La suite générale n'a pas été rejouée dans cette passe. Aucun essai natif de ces modifications. La [recette vc13](lot02c-storage-lab-vc13.md) concerne le moteur précédent.

## Deuxième passe sur #233

Départ vérifié à `03b45826349f1b0c432ce381d79224fad51374e4`. Le singleton AnyChess reste sur la bibliothèque historique. Le chemin SQLite reste réservé aux fixtures isolées. Le schéma et la taille des lots de migration sont inchangés.

### Lecture et navigation

La liste des parties et le sélecteur pédagogique demandent des pages de 25 parties. Les liens de dossiers remontent les parents par identifiant avec détection des cycles. Un échec de lecture a son propre état. Avec le document historique, le décodage complet reste nécessaire et les dossiers restent disponibles pour le déplacement.

Sur la fixture publiée, les dossiers sont lus par tranches de 25 avec une ligne supplémentaire pour détecter la suite. Les parties sont ordonnées par date d'import puis identifiant décroissants. Le sélecteur filtre les résumés par tranches de 100, avec les mêmes champs que précédemment, notamment événement et date. Seules les parties affichées font l'objet d'une lecture détaillée avec contrôle du PGN. Une recherche rare peut encore parcourir tous les résumés dans une transaction. Les pages limitent le nombre de lignes, sans garantir une limite en octets pour un PGN exceptionnel. La création et la suppression de dossiers, le déplacement et la suppression de parties restent indisponibles sur cette projection.

### Exclusion et récupération

La façade garde la transaction SQLite ouverte jusqu'à la fin de l'appel à la clé historique sur le stockage sous-jacent. La réservation reprend la preuve de source sous `BEGIN IMMEDIATE` et contrôle l'identité avant de créer le journal. Une modification antérieure à la réservation interrompt la tentative avec `modified_during_copy` et permet de recommencer sur le nouveau contenu. Après réservation, les preuves durables suspendent la façade historique, y compris après réouverture. La vérification indépendante avant publication demeure.

Les appels multi-documents ne peuvent pas conserver cette transaction pendant leurs propres accès au corpus. La façade coordonne leur admission avec la réservation dans le même environnement JavaScript, sans attente mutuelle. Le verrou est commun aux espaces de ce processus. Une opération déjà admise empêche la réservation jusqu'à sa sortie, y compris sur erreur. Cela ne protège pas contre un autre processus ou un accès direct au stockage brut. Un échec du commit SQLite ne peut pas annuler une écriture KV déjà terminée. La relecture de la source reste donc obligatoire.

La création et l'application d'une sauvegarde personnelle, la synchronisation et le stationnement passent par ce contrôle. Par prudence, le remplacement documentaire d'espace et les connexions ou déconnexions associées sont suspendus dès la présence du schéma de bibliothèque, même avant publication. Le produit distribué ne crée pas ce schéma. Il reste à définir un parcours compatible par propriétaire avant de l'installer. Aucun export ou rétablissement complet depuis SQLite n'est revendiqué.

### Preuves Node

- TypeScript sans émission réussi. Les suites SQLite et Storage Lab passent respectivement sur 8 et 14 fichiers. Onze autres fichiers passent pour 02A, comptes, sauvegardes, bibliothèque et analyse.
- Les six cas de `secondPass02c.test.ts` comparent les identifiants, PGN et analyses de 1 001 parties, parcourent 54 dossiers racine, vérifient la recherche, le retour invité après changement de compte, les pages historiques de 51 parties et le rejet d'une source devenue obsolète. Une opération multi-documents annulée libère l'accès à la réservation.
- Après interruption ou publication, les appels de sauvegarde, restauration, changement d'espace et synchronisation sont refusés. Les clés physiques et le contrôle du propriétaire sont comparés avant et après. Le test de restauration utilise une entrée factice pour vérifier le refus avant traitement.
- Le test supplémentaire `analysesLibraryUi.test.ts` conserve son échec connu sur le motif `importPgnText` (7 cas réussis sur 8). La suite générale et le rendu natif ne sont pas qualifiés par ces tests.

### Recette Android à préparer avant toute autorisation

1. Prévoir un environnement séparé, sans secrets, réseau ni données personnelles. Confirmer sur le binaire testé que l'activation automatique est absente. Consigner SHA, version, état de départ, propriétaire synthétique et empreintes.
2. Sur une fixture publiée de 1 001 parties, vérifier navigation avant et arrière, ouverture du lecteur, recherche par événement, dossiers imbriqués et changement A → B → A pendant une lecture. Mesurer latence, mémoire et durée des verrous avec PGN volumineux.
3. Retarder une écriture historique avant réservation. Exiger le refus de la copie périmée puis la réussite sur la nouvelle source. Interrompre après commit d'un lot, rouvrir et contrôler le curseur, les refus multi-documents et la conservation des clés.
4. Reprendre puis vérifier indépendamment génération, digests, projections, intégrité et clés étrangères après réouverture. Refuser toute lecture historique après renommage SQLite. Suspendre si le propriétaire, la sauvegarde restaurable ou l'exclusion des autres écrivains restent incertains.
5. Conserver les deux sources. Une qualification native sur fixture et une décision distincte sont nécessaires avant toute activation réelle. La recette vc13 antérieure ne couvre pas ces changements.

## Avant activation

- Éprouver le routage dans les écrans natifs avec des comptes isolés, notamment les sessions de lecteur, la navigation après changement de compte et les listes paginées.
- Garantir l'exclusion des écritures KV déjà engagées pendant une future bascule. La vérification de routage seule ne constitue pas un verrou atomique entre deux moteurs.
- Valider les opérations multi-documents de sauvegarde, restauration, changement de compte et synchronisation avant de les autoriser. Garder les sources historiques et les extensions originales.
- Tester les bibliothèques anciennes, les PGN longs, les limites natives de lecture, le manque de mémoire et la saturation réelle sur environnement synthétique Android. Aucune nouvelle campagne de très gros volumes requise ici.
- Revoir la [feuille de route](roadmap.md) avant toute décision explicite d'activation. Le lot 03 reste à part.

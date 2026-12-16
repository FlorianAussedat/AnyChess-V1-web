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

## Troisième passe sur #233 — sauvegardes et comptes

Départ vérifié à `bd1959e6861f0c1921f81a7f7dc342270ae2960e`. Le périmètre est la bibliothèque de parties dans un fichier SQLite synthétique, sous Node. Les espaces invités et de comptes ont chacun un stockage mémoire isolé. Leurs générations SQLite sont déjà publiées et identifiées. La façade documentaire distribuée reste bloquée sur un espace migré. Aucun changement de schéma, de format de fichier ou d'activation.

### Sauvegarder une bibliothèque publiée

`backupPublishedFixture` reconstruit le document depuis les lignes immuables `archive.*` de la génération active. Le document historique de la bibliothèque peut être illisible. Les lectures SQLite sont groupées par 32 clés. L'ordre original des dossiers, les champs inconnus, les valeurs nulles ou absentes, les annotations, analyses, suppressions et PGN sont conservés. La comparaison porte sur le contenu JSON, sans garantie de reproduction des espaces ni de l'ordre des propriétés.

Le renommage est la seule édition SQLite prise en charge ici. La même transaction inscrit sous `title.<génération>.<id>` une empreinte du propriétaire, de la génération, de l'identifiant et des trois colonnes modifiées. L'export contrôle cette empreinte, la progression de la révision et les autres projections, puis vérifie compteurs, chaîne des lots, intégrité et clés étrangères. Toute divergence inexpliquée suspend l'export, y compris un renommage ancien sans preuve. Les vérifications de migration et de publication n'acceptent aucun écart de projection.

Le créateur de sauvegarde personnelle lit ce document et les autres documents de la fixture, sans accéder au profil global. L'archive compressée est redécodée et soumise à la validation métier. Le document extrait doit correspondre exactement au texte fourni. Les limites existantes s'appliquent, dont 16 Mio par document. Le traitement matérialise encore le document et maintient une transaction pendant l'encodage. Une archive en mémoire ne prouve pas que le fichier a été enregistré durablement sur Android. Les digests détectent les altérations accidentelles, sans authentifier l'auteur du fichier.

### Restaurer uniquement la bibliothèque

1. Conserver le fichier cible et une sauvegarde de sécurité récente avec son jeton de génération, d'opération et d'époque. `restorePublishedLibraryFixture` valide les deux archives et leur propriétaire. Une bibliothèque absente entraîne un refus. Les répertoires, préférences et événements de score ne sont pas appliqués.
2. Vérifier le document actif contre la copie de sécurité sous transaction. Refuser une modification concurrente. Réserver une génération distincte avec `restore_lock`. Le pointeur de publication existant reste intact et les consommateurs sont suspendus.
3. Réutiliser le journal et les lots de 100, la fermeture physique, la réouverture et la vérification indépendante du coordinateur. Recontrôler la copie de sécurité avant de publier atomiquement le nouveau pointeur, la preuve, le journal et la levée du verrou.
4. Après une interruption, représenter les mêmes archives et le même jeton. Le curseur validé est réutilisé. Après publication, un rejeu vérifie l'opération publiée sans réappliquer le fichier. Les anciens journaux et générations sont conservés. Une nouvelle restauration explicite de la copie de sécurité peut récupérer les modifications antérieures. Aucun retour automatique.
5. Si les fichiers ou le jeton sont perdus après réservation, laisser la restauration suspendue. La conservation durable des entrées, le parcours de récupération et la preuve de sauvegarde sur support externe restent indispensables avant activation.

### Changer d'espace

`switchPublishedFixture` vérifie les espaces source et cible et leur identité durable dans une seule transaction SQLite. Le changement d'époque invalide les lecteurs précédents, même après retour au premier compte. Un échec de contrôle de la cible annule aussi le changement d'époque. Les espaces mémoire restent séparés et ne sont jamais recopiés. Cela ne qualifie pas la transition entre session native, espaces historiques stationnés, ouvertures et documents partagés de l'application. Le changement d'espace relit actuellement les deux bibliothèques et reste soumis aux limites de l'export.

### Vérification reproductible

Depuis `artifacts/mobile`, exécuter `node --experimental-strip-types --import ./scripts/register-tsx-loader.mjs lib/gameLibrary/sqlite/__tests__/workspace02c.test.ts`. Les cinq scénarios couvrent les points suivants.

- Comparaison complète de 1 001 parties avec source compressée puis rendue illisible, réouverture, renommage, refus de projection altérée et conservation des clés.
- Restauration de 103 parties avec deux interruptions injectées, après commit et pendant publication, refus d'une autre archive à la reprise, réouverture et rejeu sans duplication.
- Trois espaces dans le même fichier, retour A → invité → B → A sans fermeture intermédiaire, ancienne lecture refusée, mauvais propriétaire rejeté et contrôle après réouverture.
- Enveloppes personnelles v1 et v2, bibliothèque historique v1, contrôle du digest, préférence inchangée, édition concurrente et restauration de la copie de sécurité.
- Refus de rattachement après changement de génération d'espace avec le même propriétaire.

Le contrôle TypeScript sans émission passe. Les 37 fichiers ciblés passent, dont 9 SQLite, 14 Storage Lab et 14 pour le démarrage, les comptes, les sauvegardes, les parties et l'analyse. Le fichier supplémentaire `analysesLibraryUi.test.ts` conserve 7 cas réussis sur 8 avec la même assertion `importPgnText`. Suite générale non rejouée.

Les interruptions sont des exceptions contrôlées sous Node. La validation Android devra inclure un arrêt physique, la reprise depuis des fichiers persistés hors du processus et le contrôle indépendant des autres données de chaque compte. Pas de validation sur données personnelles.

## Avant activation

- Éprouver le routage dans les écrans natifs avec des comptes isolés, notamment les sessions de lecteur, la navigation après changement de compte et les listes paginées.
- Garantir l'exclusion des écritures KV déjà engagées pendant une future bascule. La vérification de routage seule ne constitue pas un verrou atomique entre deux moteurs.
- Valider les opérations multi-documents de sauvegarde, restauration, changement de compte et synchronisation avant de les autoriser. Garder les sources historiques et les extensions originales.
- Tester les bibliothèques anciennes, les PGN longs, les limites natives de lecture, le manque de mémoire et la saturation réelle sur environnement synthétique Android. Aucune nouvelle campagne de très gros volumes requise ici.
- Revoir la [feuille de route](roadmap.md) avant toute décision explicite d'activation. Le lot 03 reste à part.

## Passe 4 du 14 décembre 2026 · raccordement isolé

Le [rapport de maturité](lot02c-readiness-report.md) remplace les conclusions de la passe 3 pour décider d’une recette. Les résultats antérieurs restent historiques. L’application distribuée conserve son routage. Aucun appel de migration au démarrage.

### Parcours de restauration de l’espace publié

1. Le port explicite de `workspaceRecovery.ts` reçoit la base, sa réouverture, le namespace local et éventuellement le journal de score. `workspaceBackup` exporte la bibliothèque vérifiée par `publishedDocument` et le corpus via `OpeningsCorpusKeyValueStorage` dans la même transaction. La passe 3 lisait les documents voisins uniquement dans le KV fourni. Le collecteur personnel relit deux fois les documents. Le journal de score est comparé avant et après la collecte, sans profil global.
2. L’appelant confirme une sauvegarde de sécurité de l’état **actuel**. `prepareWorkspaceRestore` vérifie les deux enveloppes, la portée, la génération distante, les documents et le score. Une archive ancienne peut remplacer un contenu plus récent uniquement avec cette confirmation exacte. Une suppression implicite de document bloque. Une sauvegarde v1 sans score conserve le journal courant. Une v2 avec score exige le port et une sécurité couvrant le score. La restauration sélective antérieure reste distincte.
3. `game_library_meta`, génération 0 par propriétaire, conserve les textes cible et sécurité et le plan, référencés par SHA-256. Chaque texte est fractionné en au plus 4 096 segments de 32 768 unités UTF-16 sans couper de paire. Chaque relecture vérifie le digest. `restore_intent` est validé dans la même transaction. Les fichiers externes peuvent ensuite disparaître. Les copies locales partagent le disque de la base et ne protègent pas de sa perte.
4. `workspaceRestoreStatus` lit le plan et le journal sans importer ni écrire. `resumeWorkspaceRestore` revalide le propriétaire, l’époque et les copies. Le coordinateur antérieur conserve le curseur, les digests et la publication SQL par génération. Seule la reprise correspondant au plan peut contourner le blocage de lecture. La publication de la bibliothèque laisse la route suspendue tant que les documents voisins ne sont pas vérifiés.
5. Le corpus SQL est réappliqué en transaction, index avant corps PGN. Chaque valeur KV doit coïncider avec la sécurité ou la cible puis passer par `updateItem`. La reprise déduit ce qui reste des contenus relus. Une valeur tierce suspend. Le journal de score compare l’image active et l’image préparée sous le verrou d’écriture avant remplacement. Après fermeture et réouverture, les contrôles du corpus, de la bibliothèque, des documents, du score et de l’identité précèdent l’enregistrement de `completed.<id>` et la levée du verrou dans une même transaction.
6. Un échec conserve les preuves et les générations. Les moteurs indépendants ne partagent aucune transaction globale. Un autre lecteur KV, un store de score ou un cache hors du périmètre de cette route pourrait voir un état intermédiaire. Avant activation il faut une barrière commune dans l’application et une décision utilisateur en cas de conflit. Aucun retour automatique vers le KV historique.

### Espaces et consommateurs

`CloudSyncEngine.forPublishedRehearsal` emploie les méthodes publiques hydrate, signIn, signOut, sync et dispose avec une branche dédiée. `IsolatedSession` exige des espaces connus et distincts. Le dernier login ne peut créer un rattachement. L’authentification et le transport sont en mémoire. Le cache local expiré sert uniquement à identifier un espace vérifié hors ligne. La transition stationne le corpus SQL actif par digest et reconstruit la projection du destinataire sous le même verrou que l’époque. Une destination sans preuve avec un corpus actif non vide est refusée. Les KV de chaque espace restent séparés.

Le store renvoyé par cette session est la vue publiée restreinte. `GameLibraryStore.forWorkspaceRehearsal` ouvre séparément les éditions étendues v2. Dossiers, déplacement, ajout de parties déjà constituées et suppression explicite avec tombstones passent par une génération vérifiée complète. Le renommage d’une partie utilise le sceau du titre existant. Les dossiers de destination sont lus par pages SQL de 25 puis réunis en mémoire. Les champs historiques sont contrôlés dans l’archive complète. La vue typée du lecteur ignore les extensions libres et fournit notamment la date d’import en l’absence de date de modification. Ne jamais reconstruire une sauvegarde depuis cette vue.

La synchronisation documentaire attend une bibliothèque entière et engage une résolution de conflit par document. Elle ne connaît ni génération publiée ni opérations de reprise. L’instance isolée ne pousse rien. Les anciens accès restent protégés par `legacyAccess.ts`. Imports directs, remplacement global du snapshot et consommateurs sans liaison valide doivent rester suspendus sur SQLite. L’injection dans les écrans et l’invalidation de tous les caches restent à vérifier avant toute activation.

## Passe 5 · coordination, mutations ciblées et préparation Android

Voir [lot02c-storage-coordination.md](lot02c-storage-coordination.md), [lot02c-mutation-performance.md](lot02c-mutation-performance.md), [lot02c-android-rehearsal.md](lot02c-android-rehearsal.md) et le [rapport de maturité](lot02c-readiness-report.md).

- `runStorageExclusive` / `inspectDurableStorageBarrier` coordonnent les opérations exclusives et diagnostiquent une restore interrompue au démarrage sans reset.
- `applyRehearsalEdit` mutes la génération active via SQL (`publishedStore` consommateur `mutate`) et scelle `mutation.*` sans réécrire `archive.*`.
- Les sauvegardes live projettent l’état SQL après mutations ; les extras documentaires restent lus depuis les archives scellées.
- `createPublishedStorageBundle` unifie library + corpus pour un espace isolé. Les écrans distribués restent sur le singleton historique.
- `androidRehearsalPrep` documente package, DB et KV isolés ; `ANDROID_PRODUCT_REHEARSAL` reste `false`. Aucun APK.
- Verdict passe 5 : **B — encore bloqué avant APK de recette** (écrans natifs, package Expo, preuves physiques).

## Passe 6 · recette physique rendue possible

Voir [lot02c-android-rehearsal.md](lot02c-android-rehearsal.md) et le [rapport de maturité](lot02c-readiness-report.md).

- Variante Expo/EAS `rehearsal` : package `com.anychess.storage.rehearsal`, DB/score isolés, Supabase/cloud off, entry produit.
- Écrans bibliothèque / import / sélecteur / lecteur / analyseur via `getActiveGameLibraryStore()`.
- `ensureProductRehearsalSession` au boot (`_layout`) publie une bibliothèque synthétique et injecte `ProductStorageBundle` uniquement si `isProductRehearsalRuntime()`.
- Gates `gateStorageWrite` sur score et préférences ; frontiers `physicalRehearsal` sur restore.
- Boot produit : sceau `fixture.02c` accepté seulement en runtime rehearsal ; inventaire natif résout `rehearsal-openings.db`.
- Aucun APK. **Verdict A — prêt pour une APK de recette isolée**, sous accord explicite.

# AnyChess 0.1.0 — Contre-audit des lots 01 à 04

> Rapport historique au SHA 843350dc, avant les corrections 04 bis et la création du tag. Voir le [suivi des corrections](lot04bis-stockage.md) pour les résultats actuels.

## Décision proposée au propriétaire

Clore fonctionnellement le lot 04 sur le périmètre Pixel vc5 et conserver ce point de retour. Conserver major-update/0.1.0, déjà consolidée à la tête de #266 lors de la mission précédente. La présente vérification ne modifie aucune référence distante. Autoriser la conception et une implémentation isolée du lot 05 sous les conditions de conception ci-dessous. Ne pas activer la synchronisation sur les données utilisateur ni publier en production à ce stade.

| Décision | Avis | Portée |
|---|---|---|
| Clôture fonctionnelle 04 | GO | Recette propriétaire sur un Pixel 8 Pro, sans certification multi-appareils |
| Consolidation Git | GO confirmé | Déjà effectuée, aucune nouvelle fusion requise pour les lots 01 à 04 |
| Conception 05 | GO | Contrats, scénarios de conflit et de reprise |
| Implémentation 05 | GO conditionnel | Prototype désactivé par défaut, avec garde de schéma et règles de restauration dès les premières écritures |
| Production | NO-GO | Reprise du journal à renforcer, qualification capacité et deux appareils à compléter |

Source auditée et testée en copie isolée : **843350dc65a120481c4790c88798b078c075edd0**. Arbre Git dae2160fb017961b04a0a2fc280742eb89eb09c7. La compilation Preview com.anychess.next.preview vc5 est attribuée à **1b35f08f217795f6c2ed7ce8223f5a05e55d9e89**, ancêtre prouvé. Différence de quatre documents lot04, 147 ajouts et 35 retraits. Le chiffre de trois documents dans la validation concernait une tête antérieure. Aucun APK reconstruit ni empreinte de binaire revérifiée.

Le propriétaire confirme création locale et distante, doublons, changements, renouvellement, réseau interrompu, comptes et variantes séparés, désinstallation, récupération et persistance après redémarrage. Le signalement d’isolation vc4 a été retiré. La fermeture vc4 n’a pas été reproduite en vc5 et sa cause native reste inconnue. Aucune raison de rejouer toute la recette. Les documents de fiabilisation, de recette, de sauvegarde et de validation vc5 décrivent des étapes différentes. La trajectoire #259 est une proposition antérieure aux preuves récentes.

## Architecture et limites des garanties

Chemins relatifs à artifacts/mobile/lib, principalement sqlitePreview. Les références de lignes désignent la tête auditée.

- **Autorité locale.** bindGuestProductStorage, guestAsyncStorage et guestAccess raccordent les consommateurs historiques à la session propriétaire SQLite. La façade de compatibilité écrit notamment kv_docs en transaction (guestAccess:466–502). Le répertoire des comptes, la session et le catalogue ont leur propre cycle de vie. Aucun repli métier AsyncStorage identifié dans le parcours Preview examiné. Les chemins historiques restent dans le dépôt. CloudSyncEngine:504,1325,1434 sépare le runtime SQLite des mécanismes historiques de synchronisation, hydratation et déconnexion. Maintenir les tests Metro, notamment pour les imports directs et les stores conservés entre propriétaires. Le nom de la façade et la coexistence des moteurs compliquent la lecture mais leur remplacement global serait disproportionné.
- **Création.** guestAccess:503 et openingsSqlite/ExpoSqlDatabase:150 placent SQLite Online Backup dans la file de la connexion admise. nativeBackupRuntime:211–233 ouvre une destination indépendante et la ferme en sortie. Les transactions déjà en file précèdent la copie, les suivantes peuvent la suivre. Le WAL est pris en compte par SQLite. Pas de garantie que les modifications encore en mémoire soient incluses. guestSnapshotValidate:275 et suivantes vérifie intégrité, clés étrangères, identité, origine, schéma et cohérence métier. Le protocole local generationBackupProtocol publie des générations avec catalogue, verrou et reprise. Le cloud produit d’abord une sauvegarde locale puis un second snapshot. Deux instants cohérents peuvent différer en présence d’écritures.
- **Transfert.** sqliteCloudBackupRemote:250–380 utilise des octets en ArrayBuffer, avec copie de la vue utile, et relit le binaire. sqliteCloudBackupSession:200–252,300–395 vérifie taille et SHA-256 après transfert avant insertion des métadonnées. Le stockage précède l’indexation. Une intention locale conserve identifiant et chemin pour un même SHA, compte et variante. Une réponse perdue peut être résolue à la tentative suivante par recherche du SHA ou relecture d’un objet déjà présent. Une collision d’insertion déclenche une nouvelle recherche. Un changement de SHA entre essais peut laisser l’ancien objet non indexé. Le journal d’opération renseigne l’étape, sans constituer un ordonnanceur de reprise automatique.
- **Restauration cloud.** sqliteCloudBackupSession:403–490 relit la liste, contrôle compte, variante, génération, taille et SHA, valide un fichier intermédiaire puis sauvegarde le local avant fermeture. guestAccess:233–252 refuse les nouvelles opérations, vide les écritures admises, attend les accès et ferme. sqliteCloudRestoreProtocol:217–337 valide le candidat, conserve la famille précédente (.cloud-pre-restore, rotation .retained), déplace db, WAL, SHM et journal, puis revérifie la copie. Les phases candidate et active-moved déclenchent un retour en arrière lors de la reprise. swapped est revérifiée avant adoption de l’espace restauré. sqliteCloudBackupResume adopte cet espace avant de retirer le journal. Le remplacement est volontaire, sans fusion des changements. Le dernier vidage peut être postérieur à la copie locale de précaution. La famille conservée est alors le dernier recours pour ces changements.
- **Différence locale.** guestBackupSession:135 et suivantes lit la publication avant fermeture, réalise la restauration avec identité attendue puis réassocie et recharge les stores. Un échec après échange peut rappeler recoverActiveFromRollback. Côté cloud, le journal est effacé après adoption et avant reopen, qui réassocie puis recharge les stores. Une erreur de rechargement peut donc être remontée alors que le changement est déjà effectif. Ne pas promettre le retour automatique à l’état initial sur toute erreur.
- **Sessions et contrats.** SupabaseCloud:506 mutualise le renouvellement par génération. Le transport réessaie après expiration. L’invité est refusé, le propriétaire est rapproché de l’utilisateur, les retours de liste et plusieurs étapes de transfert sont recontrôlés. Les créations identiques en vol partagent une promesse par compte, les créations et restaurations cloud passent par une file commune. Cette file ne couvre pas à elle seule les opérations locales et les transitions de session. Conserver les contrôles de génération au moment de publier un résultat. Les tests couvrent fermetures, changements, résultats tardifs et reprises de déconnexion.
- **Contrat Supabase lu sur disque.** supabase/migrations-prepared/20261226-sqlite-cloud-backups.sql prévoit des lignes appartenant à auth.uid(), lecture et insertion authentifiées, un bucket privé avec premier dossier utilisateur, app_id preview/dev, unicité utilisateur × variante × SHA physique et chemin unique. Le client filtre par utilisateur et variante et construit utilisateur/variante/id.db. La séparation Dev/Preview pour un même utilisateur est un contrat applicatif, les politiques de propriété portent sur le compte. Les contrôles effectués portent sur le code, le SQL préparé et des doubles locaux. Aucun compte, aucune requête au service réel, aucune vérification du déploiement ni modification Supabase.

## Empreinte logique et expérience indépendante

sqliteCloudLogicalDigest.ts v1 utilise des projections explicites, triées par clé primaire complète, par pages de 100. Les clés des objets sont triées, les chaînes échappées et le null SQL distinct de la chaîne « null ». Les documents JSON restent des chaînes, donc une différence de sérialisation ou d’horodatage peut créer une copie supplémentaire. Les octets de pages, en-têtes, index et ordre d’insertion restent hors empreinte. Le répertoire des comptes n’appartient pas au snapshot propriétaire.

Sur SQLite en mémoire avec les deux DDL réels openingsSqlite/schema.ts et gameLibrary/sqlite/schema.ts, j’ai modifié successivement chaque colonne d’une ligne synthétique par table et annulé chaque modification par savepoint. Les clés étrangères étaient désactivées pour isoler les colonnes. **91 changements détectés sur 91, 12 tables**. Le test examine la projection, sans prétendre valider des données métier synthétiques. Les tables sont meta, folders, files, sync_deleted, kv_docs, migration_operations, game_library_meta, game_folders, games, game_sources, game_annotations et game_deleted_entities. Les variantes sont représentées entre autres par les coups, le PGN brut et has_variations. Les annotations incluent kind et payload_json. La progression, les statistiques et préférences écrites en documents sont incluses par clé et valeur. Une donnée non persistée reste hors de cette garantie.

Vérifications complémentaires réussies sur null contre texte et réinsertion inversée de 202 documents. L’ajout synthétique d’une colonne future renseignée dans kv_docs laisse l’empreinte inchangée. Cela démontre une limite d’évolution et non un faux doublon observé dans le schéma actuel. La version intervient dans le calcul et la lecture. L’écriture de logicalVersion est littéralement 1 dans sqliteCloudBackupSession:372. Un changement de version doit modifier les trois usages ensemble.

## Anomalies et risques par priorité

Aucun P0 constaté. Aucun cas reproduit de perte définitive ni de doublon erroné sur des lignes valides du schéma actuel.

| Niveau | Constat et preuve | Action proportionnée |
|---|---|---|
| P1 avant diffusion élargie | sqliteCloudRestoreProtocol:95–108 réécrit le journal en place via nativeBackupRuntime:112–116, sans implémentation native de syncFile. Sur une simulation du lecteur réel avec système de fichiers injecté, un journal vide donne idle et un JSON partiel donne sqlite_cloud_restore_journal_unreadable. Entre déplacement de la base et écriture de la phase, une interruption peut laisser la reprise sans décision exploitable. L’interruption native à cet instant reste hypothétique. | Publier chaque phase via fichier temporaire vérifié et remplacement atomique qualifié sur Android, garder un état exploitable, distinguer vide et absent. Tester arrêt et disque plein pendant chaque écriture, y compris avec base active absente. Ne jamais initialiser un espace vide dans cette situation. |
| P2 dès évolution du schéma | La projection v1 ignore une nouvelle colonne. Une modification limitée à celle-ci pourrait empêcher une nouvelle sauvegarde. | Comparer automatiquement tables et colonnes aux projections et exclusions documentées. Centraliser la version. Sur schéma inconnu, renoncer à la déduplication logique jusqu’à prise en charge. |
| P2 intégrité distante | findDuplicateBackup retourne une ligne physique ou logique sans relire l’objet correspondant. Une ligne dont l’objet est devenu indisponible peut donc donner une assurance erronée. Une course entre appareils peut laisser un objet non référencé. | Vérifier la disponibilité/intégrité avant d’affirmer qu’une copie est récupérable. Prévoir rapprochement des objets et métadonnées avec délai de grâce, sans suppression automatique pendant l’audit. |
| P2 capacité | Limite 32 Mio contrôlée après lecture. Base64 natif, buffers, copie de hachage et téléchargement peuvent coexister. Le staging cloud et les fichiers legacy sont écrits avant certains blocs de nettoyage. Un arrêt ou une écriture partielle peut laisser des résidus. | Estimer la place avant création, limiter la rétention, nettoyer les candidats identifiés comme inactifs, tester ENOSPC à la préparation et au remplacement. |
| P2 coût historique | Pour K anciennes copies sans empreinte reconnue, jusqu’à K téléchargements séquentiels et la somme de leurs tailles à chaque comparaison, en plus de la relecture d’un nouvel envoi. Deux hachages par ligne, pagination OFFSET de coût cumulé potentiellement quadratique. Liste sans pagination explicite. | Mesurer sur appareil, mettre en cache par propriétaire, variante, SHA et version, paginer par clé et gérer les limites de liste. Pas de chiffre CPU ou mémoire Android mesuré. |
| P2 reprise et concurrence | La clôture du journal avant réouverture et la distinction entre file cloud, sauvegarde locale et vidage des stores rendent ambigu le résultat d’une restauration en erreur tardive. | Injecter un échec de rechargement après adoption, des écritures différées et un changement de compte pendant les attentes. Distinguer dans l’interface copie appliquée et rechargement incomplet. |
| P3 fiabilité des tests | sqlitePreviewLot03SharedProfile.test.ts:240 exige exactement 2000 ms alors que retryAfterMs soustrait Date.now(). Une exécution a produit 1999 ms. | Injecter une horloge fixe et vérifier aussi l’échéance. |
| P3 documentation et CI | AGENTS.md garde les consignes 0.0.8 à côté des nouvelles identités. | Documenter l’autorité de la branche 0.1.0 après décision et les contrôles à chaque PR. |

## Reproduction indépendante de la panne de reprise

Le protocole réel restoreVerifiedCloudSnapshot a été exécuté dans un processus Node avec deux fichiers SQLite synthétiques différents. La validation métier a été remplacée par integrity_check pour isoler le protocole de fichiers. Le processus est arrêté volontairement au moment de publier active-moved, après le déplacement du fichier actif. Le parent invoque resumeInterruptedCloudRestore et relit la valeur initiale dans SQLite.

| État injecté lors de l’arrêt | Retour du protocole | Fichier actif après reprise | Donnée initiale |
|---|---|---|---|
| Dernier journal complet conservé | rolled-back | Présent | Lisible dans live.db |
| Journal ramené à zéro octet | idle | Absent | Lisible dans live.db.cloud-pre-restore |
| Journal limité aux 12 premiers caractères | sqlite_cloud_restore_journal_unreadable | Absent | Lisible dans live.db.cloud-pre-restore |

Le défaut de reprise automatique est reproduit au niveau du protocole. La fréquence de cette interruption sur Android et le comportement de l’interface au redémarrage restent inconnus. Aucun lien causal établi avec la vc4. boot.ts:62–74 lance la reprise cloud avant la reprise locale du propriétaire. Le critère de correction est de retrouver une base valide au chemin attendu ou un état de récupération explicite, y compris après deux redémarrages, sans initialisation vide ni suppression de la famille de secours.

Les sondes jointes reprise-010.mjs et empreinte-010.mjs sont exécutables avec Node 24 depuis la racine d’une copie isolée du dépôt, après y avoir placé les deux fichiers. Elles utilisent exclusivement des données synthétiques.

## Tests exécutés

Le nouveau passage complet a réussi dès la première exécution sur la copie documentaire d99dbe80. Son seul écart avec 843350dc est ce rapport. Les incidents de lancement et l’assertion à 1 ms près ci-dessous appartiennent au passage initial.

Installation pnpm 11.25.0 avec verrou figé et scripts d’installation désactivés, Node 24.19.0, copie de #266. Commandes depuis artifacts/mobile.

| Contrôle | Résultat |
|---|---|
| pnpm run typecheck | Succès des deux configurations TypeScript, application et tests |
| pnpm run test:sqlite-preview | Dernier passage 237/237, 44 suites, puis Metro 8/8, 5 suites. Aucun ignoré. Metro aussi relancé séparément avec succès |
| pnpm run check:android-pipeline | Succès |
| pnpm run check:android-autolinking | Succès après relance, com.anychess.next.preview et com.anychess.next.dev, modules de développement exclus de Preview |
| lib/cloud/__tests__/authFlow.test.ts | Exécution Node séparée avec register-tsx-loader, succès |
| Sondes indépendantes | DDL, mutations, ordre, null, extension de schéma et lecture des journaux décrits ci-dessus |

Le premier passage en bac à sable a échoué sur les sorties vides de deux processus enfants Reader et sur Expo (répertoire puis JSON vide). La relance hors bac a validé ces contrôles, avec 236/237 sur la première phase à cause de Retry-After. Le passage complet suivant a réussi. Aucune modification des tests. La suite couvre notamment lots 03/04, authentification, isolation, WAL, publications concurrentes, renommages interrompus, redémarrage, transferts, déduplication historique, restauration, variantes Android et liaison Metro. SQLite Node et les tests de reprise apportent davantage qu’un simple contrôle de mocks. Les doubles de transport, les contextes injectés qui court-circuitent certaines vérifications natives et les fichiers simulés ne prouvent pas le comportement de Hermes, Expo et Storage en conditions réelles. La suite mobile historique intégrale, les workflows GitHub, les migrations, une compilation et les essais sur appareils n’ont pas été exécutés.

## Cartographie Git après consolidation

Fetch des branches et têtes de PR dans des références locales d’audit, historique non superficiel. 274 branches distantes au relevé. 23 PR ouvertes, brouillons inclus. Chaque SHA de PR a été rapproché de la liste GitHub. Pour chaque ligne, git merge-base, git merge-base --is-ancestor et git rev-list --left-right --count ont été appliqués aux références récupérées. Les nombres portent sur les commits et ne mesurent pas l’équivalence fonctionnelle des correctifs.

### État vérifié et décisions encore soumises à accord

1. Aucun tag distant du relevé ne pointe exactement sur la compilation. Proposer preview/0.1.0-vc5 sur 1b35f08f217795f6c2ed7ce8223f5a05e55d9e89 après validation. Aucun tag créé.
2. major-update/0.1.0 existe au SHA 843350dc65a120481c4790c88798b078c075edd0. Les 265 commits depuis major-update/0.0.9 sont conservés. Vérifier les protections et définir la CI avant les futures intégrations.
3. Les avances rapides précédentes depuis #242 ont intégré les 17 PR du tableau final. GitHub les marque fermées. Leurs têtes sont toutes ancêtres de la branche, sans commit exclusif restant. Aucune opération supplémentaire sur ces PR.
4. Les anciennes #242, #241, #239, #237, #236, #235, #234, #233, #231 et #230 sont incluses par ascendance. Conserver les PR historiques tant que leur rôle sur les autres cycles reste à arbitrer.
5. Isoler #240 (d448c735, sauvegardes personnelles et diagnostic) et #244 (7f506076 tests, 4376e2ab durcissement vc33). Leurs commits sont hors de la pile. Comparer les scénarios de régression pertinents avant archivage, sans importer les anciens chemins de stockage. #224, #178, #172, #152, #151 et #147 divergent également. Aucun rattachement automatique. L’ascendance seule ne prouve pas qu’un comportement ancien subsiste.
6. #259 reste en brouillon sur main. Ses sept commits propres depuis 9ce652c0 modifient uniquement six documents de docs/audit-sante-architecture. Les 28 commits absents de #266 incluent de l’historique de main. Extraire et actualiser uniquement la trajectoire après accord. Garder les critères de convergence, conflits, coûts, fonctionnement hors ligne et deux appareils.
7. #263 est fusionnée dans main, tête 50130f9b27d870c59a9cd4d36918a302009bb226, fusion 00ef985193e672ea1729f998960e574d305c25d2. Ancêtre commun main/#266 b5970262, écarts 24/601. Les neuf fichiers touchés par la fusion diffèrent de #266. Les liens Dev et Preview existent dans les deux pages mais les deux assertions correspondantes de scripts/build-confirm-site.mjs présentes sur main manquent à #266. La page produit contient aussi le traitement recoverRejected. Prévoir une PR ciblée pour réconcilier les assertions et tester les deux parcours avant toute livraison web. Préserver le verrou pnpm produit et les différences de récupération de mot de passe. Aucun merge global.
8. Le workflow preview-apk.yml est manuel et la liste de branches de confiance à cette tête cite main et major-update/0.0.8. library-sync-isolated-supabase.yml est manuel ou limité à des branches et chemins historiques. Aucun des deux ne garantit les tests 0.1.0 à chaque PR. Ajouter ultérieurement un contrôle sans publication pour typecheck, SQLite, Metro et Android. Revoir séparément l’autorisation de compilation. Ne pas étendre implicitement les droits de publication.
9. #267 est un brouillon de Cursor à f6a92dad, un commit exclusivement documentaire de sept fichiers au-dessus de #266. La base déclarée reste cursor/lot04-cloud-backup-vc4-a38b. Proposer de la recibler après accord sur major-update/0.1.0, actuellement identique. Le plan de restauration prévoit déjà l’invalidation du curseur et la réconciliation des opérations. Exiger que le marqueur de restauration et les opérations locales survivent à une panne entre échange et réconciliation. Aucun changement de cette PR.

### Prérequis du lot 05

La base peut accueillir une synchronisation incrémentale. Les révisions de games et game_folders ne constituent pas encore une horloge commune. sync_deleted ne porte qu’un identifiant et les documents sont écrits par clé. Il manque un contrat couvrant aussi les annotations, variantes, préférences et suppressions.

- Avant la première mutation synchronisable, classifier les données répliquées, locales et propres à l’appareil. Définir identifiants stables, propriétaire, variante, espace logique, génération locale et révision serveur. Décider quels états de synchronisation peuvent être restaurés et lesquels doivent être reconstruits. Installer le contrôle de projection du digest dès la première migration.
- Écrire mutation et opération sortante durable dans la même transaction. Clé idempotente, révision attendue, accusé durable, curseur de lecture atomique avec application locale. Préserver les suppressions pour les clients retardataires. Traiter explicitement conflit annotation/annotation, édition/suppression, doublon et réponse perdue.
- Après restauration ou changement de compte, suspendre la publication, invalider les tâches anciennes, réconcilier curseurs et opérations en attente. Empêcher la republication automatique d’une ancienne sauvegarde par-dessus des changements récents. Garder le moteur historique désactivé. Corriger le P1 avant d’autoriser ce flux sur données utilisateur.
- Valider d’abord deux clients isolés puis deux appareils avec dossier, partie, annotation seule, suppression et reprise hors ligne. Ajouter les injections de manque de place ciblées. Le cache des anciennes empreintes, l’optimisation des pages et le découpage progressif de CloudSyncEngine peuvent attendre les mesures. Aucune réécriture générale requise.

### Annexe — 23 PR ouvertes au nouveau relevé

B/T indique les commits propres à la base et à la tête de PR. Hors 266 compte les commits de la PR absents de #266. Les SHA sont abrégés pour la lecture.

| PR | Branche | Base | Tête | Ancêtre avec base | B/T | Ancêtre avec 266 | Hors 266 | Incluse |
|---|---|---|---|---|---|---|---|---|
| 267 | cursor/lot05a-sync-architecture-c9c6 | cursor/lot04-cloud-backup-vc4-a38b | f6a92dad | 843350dc | 0/1 | 843350dc | 1 | non |
| 259 | cursor/audit-sante-architecture-252d | main | a44f0028 | 9ce652c0 | 3/7 | b5970262 | 28 | non |
| 244 | cursor/preview-vc33-stabilisation-7282 | cursor/storage-chantier-d2-d7-7282 | 4376e2ab | 72df70e1 | 0/2 | 72df70e1 | 2 | non |
| 242 | cursor/storage-chantier-d2-d7-7282 | cursor/physical-diag-d1-7282 | 72df70e1 | 47fb77cf | 0/16 | 72df70e1 | 0 | oui |
| 241 | cursor/physical-diag-d1-7282 | cursor/preview-vc32-candidate-7282 | 47fb77cf | 9fb9928d | 0/1 | 47fb77cf | 0 | oui |
| 240 | cursor/storage-recovery-diag-7282 | cursor/preview-vc32-candidate-7282 | d448c735 | 9fb9928d | 0/1 | 9fb9928d | 1 | non |
| 239 | cursor/preview-vc32-candidate-7282 | cursor/preview-pixel-backup-sync-7282 | 9fb9928d | 2d7f8f88 | 0/2 | 9fb9928d | 0 | oui |
| 237 | cursor/preview-pixel-backup-sync-7282 | cursor/sqlite-lot1-atomicity-7282 | 2d7f8f88 | 8e7bec61 | 0/1 | 2d7f8f88 | 0 | oui |
| 236 | cursor/sqlite-lot1-atomicity-7282 | cursor/sqlite-lot0-test-reliability-7282 | 8e7bec61 | c219d297 | 0/48 | 8e7bec61 | 0 | oui |
| 235 | cursor/sqlite-lot0-test-reliability-7282 | cursor/rehearsal-session-recovery-trace-7282 | c219d297 | b54566b6 | 0/4 | c219d297 | 0 | oui |
| 234 | cursor/rehearsal-session-recovery-trace-7282 | cursor/library-product-02c-252d | b54566b6 | 83d2ce1d | 0/1 | b54566b6 | 0 | oui |
| 233 | cursor/library-product-02c-252d | cursor/storage-lab-android-ea59 | 83d2ce1d | 6c9b7dce | 0/65 | 83d2ce1d | 0 | oui |
| 231 | cursor/storage-lab-android-ea59 | cursor/library-migration-02c-252d | 6c9b7dce | 56b94684 | 0/35 | 6c9b7dce | 0 | oui |
| 230 | cursor/library-migration-02c-252d | major-update/0.0.9 | 56b94684 | 6761a35e | 0/3 | 56b94684 | 0 | oui |
| 224 | cursor/supabase-production-readiness-252d | major-update/0.0.8 | 527d45c6 | 9ee178cb | 0/11 | 9ee178cb | 11 | non |
| 178 | cursor/openings-storage-quota-fix-4ccb | major-update/0.0.8 | f0180bee | 289310c8 | 155/1 | 289310c8 | 1 | non |
| 177 | cursor/openings-stats-visual-history-4ccb | cursor/openings-stats-pedagogy-proposal-4ccb | 506b5420 | 48c69c93 | 0/6 | 506b5420 | 0 | oui |
| 175 | cursor/openings-stats-pedagogy-proposal-4ccb | cursor/openings-stats-data-audit-4ccb | 48c69c93 | 7fb14753 | 0/9 | 48c69c93 | 0 | oui |
| 172 | cursor/openings-stockfish-resume-exercise-4ccb | major-update/0.0.8 | 0a6b28b8 | 23dcc4e9 | 183/1 | 23dcc4e9 | 1 | non |
| 152 | cursor/preview-apk-0.0.8-a12f | major-update/0.0.8 | 62fccde9 | 7486dd12 | 240/2 | 7486dd12 | 2 | non |
| 151 | cursor/dev-apk-signing-recovery-a12f | major-update/0.0.8 | defed531 | 7486dd12 | 240/1 | 7486dd12 | 1 | non |
| 147 | cursor/tts-listen-reconstruct-252d | major-update/0.0.7 | d0b43243 | 68f37da3 | 0/1 | 68f37da3 | 1 | non |
| 118 | major-update/0.0.7 | main | 68f37da3 | b5970262 | 24/69 | 68f37da3 | 0 | oui |

### 17 PR fermées lors de la consolidation précédente, vérifiées de nouveau

Les bases et les écarts indiqués sont ceux du relevé préalable à la consolidation.

| PR | Branche | Base | Tête | Ancêtre avec base | B/T | Ancêtre avec 266 | Hors 266 | Incluse |
|---|---|---|---|---|---|---|---|---|
| 266 | cursor/lot04-cloud-backup-vc4-a38b | cursor/anychess-010-lot04-cloud-backup-ef01 | 843350dc | 5784eca5 | 0/6 | 843350dc | 0 | oui |
| 264 | cursor/anychess-010-lot04-cloud-backup-ef01 | cursor/anychess-010-lot03-auth-ef01 | 5784eca5 | f24df6b3 | 0/9 | 5784eca5 | 0 | oui |
| 262 | cursor/anychess-010-lot03-auth-ef01 | cursor/anychess-010-lot02bis-android-ef01 | f24df6b3 | 3875be98 | 0/12 | f24df6b3 | 0 | oui |
| 261 | cursor/anychess-010-lot02bis-android-ef01 | cursor/anychess-010-lot02-2544 | 3875be98 | 544caa59 | 0/8 | 3875be98 | 0 | oui |
| 260 | cursor/anychess-010-lot02-2544 | cursor/sqlite-accounts-isolation-2544 | 544caa59 | 3f7311a2 | 0/1 | 544caa59 | 0 | oui |
| 258 | cursor/sqlite-accounts-isolation-2544 | cursor/sqlite-backup-restore-2544 | 3f7311a2 | fa6e55c6 | 0/23 | 3f7311a2 | 0 | oui |
| 257 | cursor/sqlite-backup-restore-2544 | cursor/sqlite-vc6-2544 | fa6e55c6 | c9c322f3 | 0/10 | fa6e55c6 | 0 | oui |
| 255 | cursor/sqlite-vc6-2544 | cursor/sqlite-vc5-2544 | c9c322f3 | 4b5a1136 | 0/3 | c9c322f3 | 0 | oui |
| 254 | cursor/sqlite-vc5-2544 | cursor/sqlite-structure-2544 | 4b5a1136 | 2b65eee4 | 0/2 | 4b5a1136 | 0 | oui |
| 253 | cursor/sqlite-structure-2544 | cursor/sqlite-parity-2544 | 2b65eee4 | 961858f1 | 0/2 | 2b65eee4 | 0 | oui |
| 252 | cursor/sqlite-parity-2544 | cursor/sqlite-app-vc4-2544 | 961858f1 | 40e61506 | 0/2 | 961858f1 | 0 | oui |
| 251 | cursor/sqlite-app-vc4-2544 | cursor/sqlite-library-vc3-2544 | 40e61506 | 1e168de9 | 0/1 | 40e61506 | 0 | oui |
| 250 | cursor/sqlite-library-vc3-2544 | cursor/sqlite-library-vc2-2544 | 1e168de9 | d664f05f | 0/1 | 1e168de9 | 0 | oui |
| 249 | cursor/sqlite-library-vc2-2544 | cursor/sqlite-c2-backup-2544 | d664f05f | 9d9f9a60 | 0/2 | d664f05f | 0 | oui |
| 248 | cursor/sqlite-c2-backup-2544 | cursor/sqlite-independent-s0bis-2544 | 9d9f9a60 | b17b03d6 | 0/2 | 9d9f9a60 | 0 | oui |
| 246 | cursor/sqlite-independent-s0bis-2544 | cursor/sqlite-preview-s0-s1-2544 | b17b03d6 | cf8114c8 | 0/2 | b17b03d6 | 0 | oui |
| 245 | cursor/sqlite-preview-s0-s1-2544 | cursor/storage-chantier-d2-d7-7282 | cf8114c8 | 72df70e1 | 0/3 | cf8114c8 | 0 | oui |

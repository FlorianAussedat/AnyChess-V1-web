# 02C · décision après la quatrième passe de #233

Base vérifiée sur GitHub avant écriture et localement, `f8b401a276e809a42337fe014e30b3ee9b7eecff`, branche `cursor/library-product-02c-252d`. PR brouillon. Le SHA de livraison est consigné sur la PR. Aucun changement de schéma, de version distribuée, de Supabase ou de politique d’activation.

**Décision du 14 décembre 2026 — lot ouvert, activation refusée à ce stade.** La preuve nouvelle porte sur des services exécutés avec SQLite sous Node et des dépendances synthétiques. Les mécanismes de vc13 n’attestent aucune nouvelle vue native. La future recette demande encore un point d’entrée isolé et une exclusion commune des accès aux différents moteurs.

## Maturité

« Service » signifie que la classe utilisée par AnyChess contient le chemin, accessible par injection explicite uniquement. « Produit » désigne le chemin par défaut. Le statut Android concerne la fonctionnalité exacte de la ligne.

| Fonctionnalité | Implémentée et testée sous Node | Testée sur Android | Raccordée au produit | Suspendue volontairement | Restant à implémenter ou prouver | Bloquante avant activation |
|---|---|---|---|---|---|---|
| Copie et publication par lots, reprise SQLite | Oui | Lab vc13 | Moteur isolé | Oui | Admission native et ressources | Oui |
| Protection des anciens accès, démarrage | Oui | Pas sur ce SHA | Produit, garde seule | Bascule | Contrôler tous les accès déjà engagés | Oui |
| Bibliothèque, recherche, pagination | Oui | Non | Service GameLibraryStore | Singleton SQLite | Navigation et listes réelles | Oui |
| Lecteur, analyseur et sélection pédagogique | Lecture et tests de sessions | Non | Services partiels | Écriture d’analyse via markAnalyzed | Injection et invalidation des sessions UI | Oui |
| Renommage de partie | Oui, titre scellé | Non | Service | Client distribué | Relecture écran et durée de vie des caches | Oui |
| Création, déplacement, dossiers, retrait explicite et tombstones | Oui sur v2 | Non | Fabrique distincte du store de session | Hors recette | Unifier les stores, borner le coût des éditions | Oui |
| Import PGN et plateformes après publication | Garde et parcours historique | Non | Historique uniquement | Oui sur SQLite | Contrat spécifique du lot 03 | Maintenir la suspension jusqu’à compatibilité |
| Export personnel v1/v2, projections et extensions | Oui | Non | Collecteur personnel injecté | Espace SQLite distribué | Vérifier fichier réel et partage Android | Oui |
| Restauration du corpus, SRS, historique, préférences et bibliothèque | Oui, sous-ensemble représentatif | Non | Services de documents et corpus | Parcours UI | Verrou commun et couverture exhaustive des familles | Oui |
| Score v2 et conservation v1 | Oui, port du store de score | Non | Store réel, ouverture substituée | Pas de liaison native isolée | Reprise de la seconde base après mort physique | Oui |
| Journal durable, copies et diagnostic | Oui, fichiers Node | Non | Point d’entrée explicite | Démarrage automatique | Écran de reprise et résolution des conflits | Oui |
| Compte, invité, stationnement et cache | Oui, sessions simulées | Non | Branche de CloudSyncEngine | Transport et provisioning | Espace natif, caches globaux et renouvellement réel | Oui |
| Synchronisation de bibliothèque SQLite | Refus testé | Non | Garde | Oui | Contrat de génération, suppression et conflit du lot 06 | Oui pour le cloud, maintien du refus pour le local |

## Audit des frontières

- **Storage Lab.** `storageLab/constants.ts` définit `fixture.02c`. `labKv.ts` propose un stockage mémoire par défaut et un support AsyncStorage isolé. `harnessNode.ts` et `openingsSqlite/NodeOpeningsSqlDatabase.ts` emploient `node:sqlite`. Le Lab natif dispose de son propre cycle d’ouverture, de preuves de reprise et d’un environnement sans synchronisation. Les sondes `envProbe.ts` et `report.ts` indiquent le backend crypto. `personalBackup/integrity.ts` dispose d’un repli dynamique Node et `fingerprints.ts` évite l’import statique côté mobile.
- **Fixtures.** `storage/KeyValueStorage.ts` définit MemoryKeyValueStorage, réexporté dans storage/index. `migrationCoordinator.ts` et `publishedStore.ts` exigent sous Node ce type, l’environnement Node et le sceau SQL. Le chemin Lab préexistant vérifie le runtime dédié et le sceau. Le coordinateur matérialise encore le document d’entrée restauré en mémoire à partir des octets vérifiés. Cette instance est reconstruite à chaque reprise. Les tests `lab02c.ts` utilisent une sous-classe mémoire et un adaptateur SQLite, les tests de processus ajoutent fs et child_process.
- **Nouvelle admission.** `isolatedRuntime.ts` exige le KV mémoire sous Node. Pour Android il exige simultanément le runtime Lab, StorageLabKeyValue et la constante compilée `ANDROID_PRODUCT_REHEARSAL` à faux. Le contrôle SQL est répété pour les copies, le stationnement et la reprise. `runStorageMigrations.ts` refuse le sceau de fixture dans le client normal. Modifier la constante seule ne crée ni cible Android ni routage d’écrans.
- **Produit.** `legacyAccess.ts` protège les documents historiques. Les classes GameLibraryStore et CloudSyncEngine proposent des fabriques séparées. Le mode isolé utilise MemoryCloudAuth et MemoryCloudRemote, des namespaces préparés et un stockage par défaut qui refuse les accès. L’authentification réelle, les listeners et le rabattement des écrans vers une nouvelle session ne sont pas qualifiés. Le système de sauvegarde habituel n’appelle pas automatiquement le coordinateur.
- **Couverture documentaire.** `readSyncableDocs` découvre les clés fixes de `cloud/syncableKeys.ts`, les lots statistiques, les corps PGN et les données de génération. La bibliothèque contient les variantes, annotations, métadonnées et analyses présentes dans les enregistrements. Les connaissances, enrichissements, feuilles, activations, statistiques, préférences, profil documentaire, traductions, quiz, exercices, historiques de puzzles, finales, culture et références communautaires suivent leur contrat existant. Les secrets, caches de session et documents externes à cette liste ne sont pas ajoutés. Le profil global est exclu de l’injection. Une comparaison générique des documents ne constitue pas un essai métier de chaque famille. Les plafonds du score restent à 100 000 événements et 48 Mio.

## Résultats reproductibles

Mesures sur Linux, Node 24.19.0, depuis `artifacts/mobile`. Les comptes du lanceur global portent sur des fichiers. Le lanceur `--test` encapsule les tests chargés par tsx. Les résultats directs par cas sont indiqués séparément.

| Contrôle | Résultat |
|---|---|
| Démarrage 02A, invité, isolation et cycle du compte, sauvegardes, score, bibliothèque, dossiers, lecteur et analyse | 24 fichiers sur 24, dont les trois de personalBackup et les trois de gameRepertoireAnalysisLot08 |
| `npm run test:storage-lab` | 14 fichiers sur 14, tests Node uniquement |
| `npm run test:game-library-sqlite` | 10 fichiers sur 10, incluant 02B, 02C, restauration, reprise et non-régression 02A |
| Rejeu score et sauvegardes après renforcement de la comparaison transactionnelle | 4 fichiers sur 4, déjà inclus ci-dessus |
| Exécution directe recovery04 | 8 cas sur 8, quatre SIGKILL successifs sur la restauration et un autre pendant une transition de compte |
| Exécution directe analysesLibraryUi | 8 cas sur 8 |
| TypeScript | `tsc --noEmit` réussi |
| Metro Android | `expo export:embed --entry-file artifacts/mobile/index.js --platform android --dev false --max-workers 1`, environnement de développement hors ligne, valeurs de configuration fictives. 2 844 modules, 9 609 944 octets, SHA-256 `aa918187d72267bb35741cc11125186a75f278ecea1f20d33cdbc369bf36e011`. Aucun APK ni test natif. |

### Comparaison générale

| Exécution contrôlée | Fichiers | Réussis | Échecs | Annulés | Durée |
|---|---:|---:|---:|---:|---:|
| Base f8b401a | 314 | 297 | 17 | 0 | 279,52 s |
| Passe 4, deuxième exécution | 314 | 298 | 16 | 0 | 278,00 s |

La suite générale reste en échec. Le seul fichier retiré de la liste est analysesLibraryUi. Aucun nouveau fichier en échec. Les suites SQLite et Lab sont exécutées séparément. Le diagnostic de reprise ajouté pendant cette comparaison est couvert par le dernier rejeu SQLite et le dernier contrôle TypeScript et Metro.

Même liste de package.json, mêmes dépendances, Node et paramètres dans le worktree de référence et dans la branche de travail. Insérer `--test-timeout=60000 --test-concurrency=4` après `--test` de la commande npm test. La limite ne préempte pas toutes les boucles synchrones. Le test syncResilience dépasse le budget sur les deux versions. Le lancement sans borne de la référence aboutit aussi à 17 fichiers en échec sur 314.

Un premier passage concurrent avec Metro et les autres vérifications a donné 297/314 sur la branche, avec un échec supplémentaire de `openingStatsPr05Validation` et la disparition de `analysesLibraryUi`. Le lanceur global ne localise pas l’assertion de performance. Rejeu séquentiel direct du premier fichier, 21/21 des deux côtés. L’écriture de 10 000 événements prend 9 682 ms sur la base et 9 276 ms sur la branche pour un seuil inchangé de 15 000 ms. Le second passage global valide également ce fichier. Sensibilité à la charge probable, aucune modification des seuils.

L’assertion statique `importPgnText` était obsolète. Les deux chemins de PersonalGameImport appellent persistPgnImportVerified. Le test suit maintenant cette délégation dans importPipeline, vérifie l’import, l’invalidation, la relecture et la présence des identifiants. Le code de l’import reste inchangé. Ce contrôle ne qualifie aucune importation réseau.

Échecs communs à surveiller, regroupés par fichier sans assimiler un même nom à une preuve d’identité de toutes les erreurs internes.

- Cloud et comptes — authHost.integration échoue sur l’écoute locale EPERM puis réussit en exécution locale autorisée sur les deux versions. pixelSignOut constate une clé workspaceGeneration supplémentaire à null. storageQuota attend 24 entrées et en compte 25. Les échecs authReliability, conditionalRemote, largeRestore et syncResilience restent ouverts. Les considérer avant activation, même avec une isolation synthétique réussie.
- Répertoires — openingFolderTree, openingPr02Hardening et uniformReviewDraw concernent la sélection des études, les déplacements et le tirage de lignes.
- Écrans et textes — navigationHubCopy, openingRevisionPlanNote, openingsLearnRestructure et appDialog contrôlent descriptions, exercices, stratégie et dialogues.
- Moteur — whitePerspective.engine et postGameGrade.engine restent en échec. Les tests ciblés du contrôleur et du transfert vers l’analyseur réussissent.

## Risques et conditions de sortie

1. **Critique** — Le verrou de bibliothèque ne couvre pas tous les accès directs des autres moteurs. Un lecteur de préférences ou un producteur de score indépendant peut opérer entre deux commits. Installer une admission commune au démarrage, bloquer les caches et les écritures en vol puis démontrer que l’état partiel est inaccessible, même avec deux reprises concurrentes.
2. **Critique** — L’injection de namespaces et d’identités reste synthétique. Relier les espaces stationnés natifs et la session à la même fabrique de stores. Contrôler les retours UI retardés, les conflits de compte et les preuves avant toute attribution.
3. **Élevé** — Les copies locales sont sur le même disque et sans chiffrement supplémentaire. Prévoir une confirmation lisible des données plus récentes, une procédure de fourniture d’une copie vérifiable et une résolution de conflit. Après SIGKILL, reprendre uniquement le plan scellé comme décrit dans les [tests](lot02c-recovery-tests.md).
4. **Élevé** — L’édition étendue relit une bibliothèque et conserve une génération par opération. Les lectures SQL se font par pages mais la validation et les archives sont matérialisées. Mesurer disque et mémoire, borner les coûts et traiter les limites natives avant tout usage régulier. Aucun nettoyage proposé.

**Avant une APK isolée**, suivre les prérequis de la [checklist](lot02c-pixel-checklist.md), en particulier l’isolation de tous les fournisseurs et la barrière commune. **Pour clore 02C**, exiger la matrice native des consommateurs, l’arrêt physique aux frontières de publication et de score, la relecture indépendante de toutes les familles de documents, la maîtrise des coûts et une décision sur les échecs restants. Les consommateurs incompatibles doivent rester fermés. L’activation sur une installation réelle et l’ouverture d’un lot suivant nécessitent des décisions séparées.

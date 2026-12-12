# 02A · Tests de récupération et recette Android

## Exécution reproductible

Linux, Node 24.19.0. Depuis artifacts/mobile, avec les dépendances verrouillées. Le poste avait des types de routes Expo obsolètes et le paquet expo-sqlite manquait dans node_modules. Déclarations régénérées localement à partir de app, paquet 16.0.10 rétabli après comparaison SHA-512 avec pnpm-lock.yaml. Aucune dépendance ajoutée. Seule la liste des tests dans package.json change.

```bash
node_modules/.bin/tsc --noEmit
node --experimental-strip-types --import ./scripts/register-tsx-loader.mjs --test --test-isolation=none lib/storage/__tests__/storageHygiene.test.ts lib/openingsSqlite/__tests__/openingsSqliteCorpus.test.ts lib/openingScore/__tests__/revisionScoreStore.test.ts lib/personalBackup/__tests__/personalBackupLot09.test.ts lib/storage/__tests__/startup02a.test.ts lib/preferences/__tests__/preferencesStore.test.ts lib/cloud/__tests__/previewCompatibility.test.ts lib/storage/__tests__/guest02a.test.ts lib/cloud/__tests__/personalPgnOwnership.test.ts lib/openings/__tests__/openingsHubLoadPerf.test.ts
```

TypeScript réussi. Dernier passage ciblé, 132 tests réussis sur 132, 18 suites, aucune exclusion. Le fichier startup02a.test.ts apporte 26 tests. Les autres couvrent notamment stockage historique, corpus jusqu’à 10 000 lignes, préférences, score, compatibilité Preview et restauration personnelle. Les tests préexistants de transition ont été remplacés par des comparaisons de conservation avec deux refus consécutifs.

|Scénario synthétique|Observation attendue et vérifiée|
|---|---|
|Vierge puis redémarrage sans réseau|Marqueur 2 uniquement au premier démarrage. Liaison invité durable. Redémarrage possible avec setItem interdit.|
|0, 1, futur, marqueur incomplet, vide, non numérique ou absent avec historique|Refus avant chargement. Comparaison de toutes les entrées KV et des lignes folders, files, kv_docs, sync_deleted avant/après.|
|Marqueur natif temporairement illisible|Aucun appel de récupération, chargement ou activation. Nouvelle tentative réussie et contenu identique.|
|Corps historique dans les deux moteurs, session étrangère, journal invalide, énumération impossible|Arrêt contrôlé, aucune publication d’une liste vide. Cas SQL seul sans marqueur conservé.|
|Quota simulé|Refus d’initialisation vierge sans faux succès. Une v2 existante peut établir la liaison SQL avec toutes les écritures KV refusées.|
|Écriture concurrente|Le premier écrivain est annulé. L’opération extérieure suivante reste validée. Un dossier parent absent déclenche une erreur FK.|
|Projection PGN|Déclencheur BEFORE UPDATE en erreur. L’ancienne enveloppe et le texte du fichier sont identiques après rollback. Une divergence préexistante bloque le chargement.|
|Propriétaire modifié pendant sauvegarde|Contrôle final dans la transaction, annulation de la modification. Un changement durable laissé en attente bloque l’ouverture suivante.|
|Échec d’ouverture et versions SQL futures|Une ouverture rejetée est suivie d’une nouvelle tentative réussie. user_version futur et moteur inconnu sont refusés.|
|Arrêts et reprises|Exceptions à cinq frontières du démarrage. Processus tués à l’ouverture, après BEGIN, après écriture et après COMMIT. Autres SIGKILL pendant la liaison SQL, après inspection, en reprise, au chargement et à l’activation. Deux réouvertures, contrôle du texte, des IDs, du compteur témoin et des suppressions. PRAGMA integrity_check réussi sur le fichier du corpus.|
|Diagnostic et préférences|Jeton témoin absent des messages. Préférences consultables sans réécrire le document. Inventaire simulé avec score isolé, annexe seule ou base courante absente refusé.|

Les processus enfants utilisent le véritable SQLite de Node et une interface asynchrone de test reliée à l’adaptateur applicatif. Les clés sont synthétiques, en mémoire, reconstruites à l’identique et interdites en écriture dans le test interprocessus. Les callbacks de récupération et d’activation de ce test sont des points d’arrêt simulés. Les tests des archives exercent séparément le coordinateur. Aucun compte réel, téléphone ou serveur Supabase utilisé.

## Suite mobile élargie

Comparaison avec deux extractions Git détachées, mêmes modules, Node 24.19, cinq processus concurrents. Pour chaque fichier de scripts.test de son propre commit, reprendre la commande jusqu’à --test inclus et ajouter --test-isolation=none puis le fichier. Échéance externe 105 s, 300 s pour LedgerShard. Base d6b6054, 289 fichiers réussis sur 306. Candidat avec startup02a et guest02a, 308 fichiers. Voir le bilan du SHA final dans la PR. Les 17 échecs de la base se décomposent ainsi.

|Fichier|Constat|
|---|---|
|authHost.integration|Écoute du serveur factice refusée par le bac à sable, EPERM. Rejouer avec écoute locale permise.|
|whitePerspective.engine|Stockfish ne démarre pas sous 45 s.|
|postGameGrade.engine|Suite Stockfish interrompue à 15 s, trois cas de notation affectés.|
|navigationHubCopy|Trois comparaisons de textes français, accueil, catégories et modes.|
|analysesLibraryUi|Recherche statique de importPgnText absente du panneau.|
|openingRevisionPlanNote|Recherche statique de strategyDescIntelligent.|
|openingsLearnRestructure|Identifiant review-pool-summary absent.|
|openingsHubLoadPerf|Ancien motif ternaire signedIn absent dès la base. Contrat corrigé vers canManage et complété par le parcours invité réel des services.|
|uniformReviewDraw|Motif de code uniformLineIndex(candidates.length absent.|
|openingFolderTree|Entraînement des descendants, zéro étude au lieu de deux.|
|openingPr02Hardening|Après déplacement de dossier, même écart de sélection. Ces deux échecs fonctionnels restent à instruire.|
|authReliability|Nouvelle tentative après abandon refusée et état signed_out au lieu de synced après synchronisation manuelle. Un troisième échec intermédiaire sur les caches de traduction venait de connexions appelées sans démarrage et sans vérifier leur résultat. La fixture initialise la liaison, vérifie chaque bascule et conserve les assertions sur les traductions de A et B.|
|conditionalRemote|Le scénario HTTP à deux moteurs n’observe aucun conflit attendu.|
|largeRestore et storageQuota|Les deux comparent 25 documents sauvegardés à 24 clés fixes, sans la génération ajoutée dynamiquement. Les assertions suivantes restent non prouvées.|
|pixelSignOut|Deux comparaisons de copies, clé workspaceGeneration.v1 supplémentaire à null, y compris sous quota simulé.|
|syncResilience|Dépasse 105 s. Avec --test-timeout=25000, le huitième cas attend deux lectures simultanées malgré la coordination globale. Le cas de fusion de sauvegarde échoue aussi sur la clé de génération supplémentaire.|

## Parcours et mesures vc30

guest02a.test.ts utilise les services de production, l’adaptateur Expo sur SQLite Node et un KV mémoire. Installation vierge, import d’ouverture et de partie, historique mensuel et maîtrise, trois réouvertures physiques avec révision, A → B → A → invité, refus d’une écriture depuis l’ancien store. Comparaison exacte des documents actifs de ces familles. Session expirée avec et sans jeton de renouvellement, transport simulé indisponible, déconnexion sans session, génération étrangère, consultation sur bibliothèque corrompue et refus d’une copie ambiguë. Un cas v2 sans liaison utilise la racine snapshot-chunks, les fragments de 64 K unités et la bibliothèque compressée lisible avec écriture KV interdite. Échec imbriqué intercepté, écrivain indépendant et panne de rollback sont vérifiés sur fichier.

Depuis artifacts/mobile, lancer `node --expose-gc --experimental-strip-types --import ./scripts/register-tsx-loader.mjs scripts/measure-startup02a.mjs`. Médianes par colonne de trois passages à chaud, SQLite en mémoire et bibliothèque de 2 000 parties dérivées d’un import, 2 308 845 unités UTF-16. Les variations mémoire après moins avant ne mesurent pas le pic. SQL compte les appels au pilote, KV les lectures physiques et énumérations. Déflations lues comptées par bloc compressé sur ces passages réussis.

|Fichiers|Mode|ms|Autorisation écran ms|Δ tas / RSS Mio|SQL|KV|Décompressions|
|---:|---|---:|---:|---:|---:|---:|---:|
|100|Normal|49,80|49,80|14,38 / 8,23|214|60|36|
|1 000|Normal|62,94|62,94|15,54 / 6,27|2 014|60|36|
|5 000|Normal|112,74|112,74|77,43 / 42,25|10 014|60|36|
|100|Secours|1,73|—|0,66 / 0|213|18|0|
|1 000|Secours|19,66|—|5,93 / 0,50|2 013|18|0|
|5 000|Secours|75,85|—|28,24 / 2,88|10 013|18|0|
|100|Reprise|56,08|56,08|14,53 / 6,79|215|75|36|
|1 000|Reprise|75,39|75,39|15,76 / 9,84|2 015|75|36|
|5 000|Reprise|118,51|118,50|77,42 / 40,88|10 015|75|36|

Normal inclut inspection approfondie et préférences. Reprise simule la fin du journal en mémoire puis rejoue l’inspection, sans chronométrer la restauration. Secours mesure le contrôle approfondi du corpus et la première page. Le signal enable précède le rendu. Ouverture native, sessions d’activité, polices, rendu, transport et premier écran réel ne sont pas mesurés.

Le contrôle normal coûte 2N + 14 appels sur cette fixture. Étudier en premier des lectures groupées bornées. Pour réutiliser une preuve, couvrir toutes les écritures avec une révision transactionnelle par propriétaire, schéma et projection, des empreintes des blocs immuables et une invalidation avant toute écriture multi-moteur. Une révision seule ne détecte pas une corruption hors application. Sans preuve vérifiable, après interruption, changement d’identité ou divergence, conserver le contrôle intégral. Aucun raccourci activé ici.

## Vérifications physiques encore nécessaires

Uniquement sur un profil de test isolé et expressément autorisé. Ne jamais utiliser la bibliothèque réelle du Pixel, désinstaller, réinitialiser, saturer physiquement le disque ou rétrograder. Aucune exécution Android ou web dans ce lot.

1. Identifier la variante et la version du client disponible. Vérifier que le chemin Expo SQLite, ExponentFileSystem et la lecture de taille fonctionnent sur Android. Relever les emplacements sans publier de chemins privés. Vérifier que la base vide fraîche est distinguée d’une base manquante sur v2.
2. Préparer un manifeste synthétique indépendant par espace, dossiers, historique et score. Comparer IDs, nombres, SHA-256 des textes et suppressions avant/après chaque essai. Vérifier une installation v2 compatible vc30 en place, un invité et deux comptes factices en mode avion.
3. Injecter erreurs de lecture, CursorWindow, quota simulé, SQLITE_BUSY et ENOSPC via doubles de test. Vérifier le bouton Réessayer, la disparition du splash, les codes, aucune écriture cloud sur rejet et aucune fuite des valeurs.
4. Interrompre le processus sur les frontières ci-dessus, y compris l’intervalle entre remplacement de documents et identité active. Redémarrer deux fois. Vérifier que l’état incomplet reste bloqué et que les copies de sûreté sont intactes.
5. Forcer deux écrivains et un échec de projection. Vérifier foreign_keys, foreign_key_check et integrity_check sur l’espace synthétique. Contrôler score et corpus après reprise.
6. Mesurer temps jusqu’au premier écran, mémoire PSS, nombre de lectures, coût de décompression et blocage du fil JS aux paliers 1 000, 10 000 et 100 000 événements. Conserver le SHA et les résultats anonymisés. Suspendre toute diffusion à la première perte, attribution ambiguë ou régression non expliquée.

Ni SDK Android, ni adb, ni émulateur, ni /dev/kvm disponibles ici. Avant toute Preview, utiliser un émulateur dédié avec client de test autorisé, services distants simulés et profils synthétiques distincts. Répéter le parcours invité à 100, 1 000 et 5 000 PGN avec la bibliothèque volumineuse, à froid puis à chaud. Mesurer jusqu’à la première image interactive, vérifier la sélection du PGN et les deux langues du secours sous quota. Comparer le manifeste après chaque arrêt forcé et vérifier zéro requête réseau en cas de refus. Un échec de lecture du répertoire SQLite ou une différence de contenu suspend la recette.

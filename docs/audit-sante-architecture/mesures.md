# Mesures, reproductibilité et limites

[Retour au bilan](README.md) · [Références Git](historique.md)

## Inventaire statique

Repères M, 8, 9, P et E définis dans le registre. Racine `artifacts/mobile`. Extraction des fichiers JS, JSX, TS, TSX, CJS et MJS dans app, lib, components, services, hooks, sqlitePreview et storageLab. Sont exclus node_modules, dist, ios, android, .expo, déclarations, tests et dossiers __tests__. Comptage des lignes physiques, commentaires et données générées compris. Les tests comptent les fichiers .test. ou .spec. des mêmes extensions dans tout le mobile, hors dépendances et plateformes natives. La dernière colonne compte les fichiers sources mentionnant le paquet AsyncStorage, pas tous les appels transitifs.

|Instantané|Sources|Lignes|≥ 1 000 lignes|Fichiers de test|Dont readFileSync|AsyncStorage direct ou mention|
|---|---:|---:|---:|---:|---:|---:|
|M|715|108 351|5|193|75|2|
|8|1 054|188 410|14|315|111|6|
|9|1 067|192 376|15|323|114|5|
|P|1 160|213 403|18|386|135|8|
|E|1 299|226 938|18|425|144|9|

Le volume de E inclut des outils et routes d’essai. Il ne mesure ni les octets chargés sur un appareil ni une croissance de 18 % du temps de calcul. Les tests lisant des fichiers incluent des fixtures parfaitement légitimes. Un test de présence de chaîne ne prouve pas l’exécution du chemin correspondant. Aucun doublon intégral de fichier d’au moins 30 lignes trouvé sur ces cinq périmètres par empreinte du texte. Les duplications de logique entre flux demeurent possibles.

## Dépendances vérifiées

Analyse syntaxique TypeScript sur 9 et E. Imports et réexports statiques relatifs et alias `@/`, résolution des extensions et index locaux courants. Exclusion des instructions explicitement type-only. Les imports mixtes peuvent subsister. Calcul des composantes fortement connexes par parcours du graphe et de sa transposée. Ne couvre ni tous les require, ni les imports dynamiques, ni la résolution native Metro. Une composante n’est pas un incident d’exécution.

- Sur 9, trois composantes de 8, 3 et 2 fichiers. La première relie `cloud/{syncableKeys,workspaceGeneration}`, `communityRepertoires/{downloadCounterRetry,provenance}`, `openingsSqlite/OpeningsCorpusKeyValueStorage` et `storage/{AsyncKeyValueStorage,sharedDocuments,storageDiagnostics}`. Sur E elle atteint 11 avec `cloud/accountSession`, `storage/blockLifecycle` et `storage/storageCategories`. Sortir définitions de clés, catégories et politiques de synchronisation vers un module sans import du stockage concret.
- Le clavier lie `moveInput/{chessMoveKeypad,keypadPromotion,moveKeypadAutoSubmit}`. Séparer les règles pures de la commande d’envoi. Dans `repertoire/RepertoireDeviationAnalyzer.ts:10–15`, l’analyseur importe la façade qui le réexporte dans `index.ts:233`. Importer les primitives depuis leur module feuille.
- Sur 9, 209 fichiers dépendent statiquement de `hooks/useColors.ts`, 170 de `hooks/useTranslation.ts`, 53 de `lib/openingStats/identity.ts`, 51 de `hooks/useAppSafeInsets.ts`, 49 de `lib/storage/AsyncKeyValueStorage.ts`. Ces points permettent des changements transversaux, mais exigent des tests de contrat.
- Candidats sans import entrant détecté dans ce graphe de 9 : `lib/pgnImport/importPgnBatch.ts`, `lib/pgn/exportPositionPgn.ts`, `lib/repertoire/folderNameFromPgnFilename.ts`, `lib/profile/pickProfileImage.ts`. Une recherche par nom dans app et lib hors tests n’a retrouvé que les définitions de ces symboles. Vérifier scripts, réexports, variantes et accès dynamiques avant toute suppression. Le même algorithme manque aussi certains adaptateurs Node, d’où la prudence.

## Tests exécutés pendant cet audit

Révision 9 extraite en répertoire temporaire. Node 24.19.0 sur Linux, dépendances de l’installation locale existante réutilisées, sans installation propre de chaque branche. Les chemins ci-dessous sont relatifs au mobile. Commande par fichier : `node --experimental-strip-types --import ./scripts/register-tsx-loader.mjs <fichier>`. Chaque fichier est exécuté dans un processus distinct. **310 cas réussis dans 17 fichiers terminés**, aucun cas ignoré dans ces fichiers. Le dix-huitième fichier, non terminé, est rapporté séparément. Sélection ciblée, sans pourcentage de couverture des lignes ou des branches.

|Fichier|Réussites|
|---|---:|
|`lib/gameLibrary/sqlite/__tests__/gameLibrarySqlite.test.ts`|18|
|`lib/gameLibrary/sqlite/__tests__/gameLibrarySqlitePerf.test.ts`|2|
|`lib/gameLibrary/sqlite/__tests__/gameLibrarySqliteReliability.test.ts`|31|
|`lib/gameLibrary/sqlite/__tests__/gameLibrarySqliteResidualFixes.test.ts`|9|
|`lib/gameLibrary/sqlite/__tests__/lot02aNonRegression.test.ts`|4|
|`lib/voice/__tests__/parseChessVoice.test.ts`|98|
|`lib/repertoire/__tests__/reviewPool.test.ts`|15|
|`lib/theoreticalEndgame/domain/__tests__/fenLegality.test.ts`|12|
|`lib/theoreticalEndgame/persistence/__tests__/store.test.ts`|19|
|`lib/repertoire/__tests__/openingPgnMultivariantPr04.test.ts`|16|
|`lib/openingRevision/__tests__/openingRevisionPr06.test.ts`|25|
|`lib/puzzles/__tests__/puzzleStreaks.test.ts`|4|
|`lib/analysis/__tests__/analysisController.test.ts`|10|
|`lib/engines/stockfish/__tests__/uciHarness.test.ts`|6|
|`lib/speech/__tests__/speechCancel.test.ts`|8|
|`lib/personalBackup/__tests__/personalBackupLot09.test.ts`|25|
|`lib/cloud/__tests__/accountIsolation.test.ts`|8|

### Échec indépendant à conserver

Sur 9, `lib/cloud/__tests__/syncResilience.test.ts` a produit sept succès puis est resté en attente. Arrêt du processus d’audit après plus d’une minute. Rejeu isolé de `--test-name-pattern='converges after concurrent devices'` avec limite externe de 24 s : code 124 sur 9. Même filtre sur E : 1/1, code 0. Les lignes 129–147 attendent deux lectures d’un même état distant avant de débloquer les clients. Le verrou unique de `operationCoordinator.ts:137–142,377` est incompatible avec cette simulation à deux stockages dans un processus. E a une table de verrous par stockage (ligne 141). Deux téléphones ne partagent pas ce singleton. Le constat bloque la preuve de convergence sur 9, il ne démontre pas un blocage entre appareils physiques.

### Deux sondes supplémentaires sur 9

1. Injecter dans `PuzzleHistoryStorage` un stockage Map asynchrone dont getItem retourne la valeur ou null et setItem la remplace. Sur un stockage vierge, exécuter deux `pushRecentId` A/B et deux `appendHistory` avec objets témoins identifiés A/B. En série, lecture B,A dans les deux listes. Sur un autre stockage vierge, appels par paire via Promise.all, seule B subsiste dans les deux listes. La course est dans la lecture puis réécriture de la liste, pas dans la taille maximale. Ce test n’établit pas la fréquence de simultanéité dans l’UI.
2. Injecter par `__setActivitySessionsStorageForTests` un adaptateur qui lit null et rejette chaque écriture avec une erreur « full ». Appeler `upsertActivitySession` pour une activité classique en cours. Une tentative, promesse résolue, identifiant visible par `getActivitySession`, aucune donnée durable. Le commentaire de `ActivitySessionsStore.ts:110–125` confirme que ce compromis est intentionnel. Sans indication de sauvegarde en attente, l’utilisateur peut croire la reprise garantie.

## Performances réellement observées

Une exécution de `lib/gameLibrary/sqlite/__tests__/gameLibrarySqlitePerf.test.ts:39–149` sur 9, sans isolation du bruit de la machine. Jeux synthétiques. Horloge en millisecondes. L’implémentation Async est en mémoire. Ce ne sont pas des mesures de stockage Android. Les opérations à 0 ms sont sous la résolution utile.

|Scénario|Import|Édition|Page ou liste|Recherche|Tas JS relevé|
|---|---:|---:|---:|---:|---:|
|1 000, monolithe mémoire|105 ms|34 ms|2 ms|non mesuré|non isolé|
|1 000, dépôt SQL|6 910 ms|9 ms|8 ms|5 ms|74 Mio en fin de scénario combiné|
|10 000, dépôt SQL|18 808 ms|4 ms|44 ms, médiane de 5 pages de 50|23 ms|114 Mio|

À 1 000, déplacement SQL 5 ms et deux écritures instrumentées. Édition SQL une écriture aux deux volumes. À 10 000, lots de 1 000, identifiants synthétiques uniques, détection de doublons explicitement désactivée. Ne pas extrapoler au parsing avec commentaires, variantes profondes, répétitions de FEN, analyse ni migration complète. Le champ `heapUsedMb` mesure le tas V8 à un instant, même si une variable locale s’appelle rss. Il n’inclut pas le pic du processus, Hermes, Vosk ou le moteur natif. Les valeurs sont plus lentes que les ordres de grandeur de `docs/0.0.9/lot02b-performance.md`. Sans matériel comparable cela ne prouve pas de régression.

### Ce qui manque pour une décision de capacité

- Chronométrer lancement à froid et à chaud jusqu’au premier écran interactif, puis temps de réouverture d’une partie. Publier p50/p95 sur au moins 30 passages, version, appareil, mode release, état thermique et données identiques.
- Tester 1k, 10k et 50k parties, avec et sans déduplication, PGN volumineux et arbre profond. Relever temporaires, WAL, mémoire Java/native/JS, durée de blocage du fil JS, images lentes et temps d’annulation. Comparer pagination réelle et écrans matérialisant toutes les lignes.
- Mesurer 100 transitions lecteur/analyse/voix et 100 changements de propriétaire, avant/après récupération mémoire. Examiner les ressources qui ne reviennent pas à un plateau. Pour les écrans, profiler les commits React et leurs causes avant mémoïsation.
- Aucun APK dans l’arbre Git de 9. Le fichier Web Stockfish WASM fait 7 295 411 octets et le logo horizontal 1 912 506 octets dans Git. Cela ne donne pas la taille APK. Mesurer téléchargement, installation, modèles hors ligne et données créées sur appareil à partir d’artefacts signés. Aucun APK produit ou installé ici.

## Détail des domaines de 9

Sous-répertoires directs de `artifacts/mobile/lib`. Tests du même dossier uniquement, les tests transversaux vivent aussi ailleurs. Les données générées et dictionnaires expliquent certains gros fichiers.

|Domaine|Sources|Lignes|Tests locaux|Plus grand fichier et lignes|
|---|---:|---:|---:|---|
|activitySessions|7|664|3|ActivitySessionsStore.ts (282)|
|analysis|22|2861|9|AnalysisController.ts (732)|
|app|6|562|12|devDeepLink.ts (239)|
|blind|8|604|2|types.ts (104)|
|brand|3|122|7|splashTiming.ts (57)|
|chess|1|125|1|notation.ts (125)|
|chessCulture|18|6166|3|i18nEnBank.ts (1759)|
|classic|4|569|2|clockEngine.ts (272)|
|cloud|37|7783|28|CloudSyncEngine.ts (1532)|
|communityRepertoires|16|2828|1|downloadRepertoire.ts (453)|
|continueLine|11|1620|5|ContinueLineSession.ts (900)|
|defendDraw|39|5998|7|pool.generated.ts (709)|
|difficulty|3|145|0|PlayerDifficultyProfile.ts (56)|
|endgameTraining|42|5816|14|EndgameTrainingSession.ts (817)|
|engines|28|3243|15|ChessEngineService.ts (666)|
|evaluation|3|258|1|UniversalEvalGauge.tsx (129)|
|feedback|3|93|1|moveFeedback.ts (55)|
|files|4|365|3|chessFileTransfer.ts (143)|
|game|16|672|6|undoPlayerTurn.ts (146)|
|gameLibrary|33|6084|14|SqliteGameLibraryRepository.ts (1980)|
|gameReader|10|2407|4|parseReaderPgn.ts (510)|
|gameRepertoireAnalysis|12|1783|5|fetchPublicGames.ts (462)|
|gameTree|1|159|1|index.ts (159)|
|i18n|3|8586|1|messages.ts (8561)|
|mentalPosition|8|1880|2|PositionQuestionGenerator.ts (757)|
|moveInput|6|639|6|chessMoveKeypad.ts (372)|
|moveNaming|8|567|2|MoveNamingSession.ts (271)|
|moves|3|719|0|OpeningOpponent.ts (480)|
|navigation|2|67|1|routes.ts (55)|
|openingExerciseNav|5|608|1|endActions.ts (295)|
|openingPedagogy|22|3099|10|qualifyPresentation.ts (361)|
|openingQuiz|14|1213|5|OpeningIdentificationRun.ts (288)|
|openingRevision|18|2033|2|select.ts (256)|
|openingScore|6|1352|3|store.ts (544)|
|openingStats|14|2574|4|OpeningStatsStore.ts (943)|
|openingStatsDashboard|19|2907|10|buildDashboard.ts (505)|
|openingStudy|12|1634|4|openingEditorState.ts (601)|
|openingTraining|8|1080|2|buildProgramme.ts (393)|
|openingTree|22|3324|9|visibility.ts (481)|
|openings|6|332|8|presentReviewLineBilan.ts (106)|
|openingsAssistance|5|334|1|assistLevels.ts (130)|
|openingsSqlite|9|1101|1|openingsCorpus.ts (327)|
|personalBackup|15|3275|3|restoreBackup.ts (622)|
|pgn|2|200|0|PgnExporter.ts (173)|
|pgnComments|18|2304|5|PgnTranslationQueue.ts (716)|
|pgnImport|2|120|0|preparePgnLoad.ts (97)|
|playMove|7|455|1|PlayMoveSession.ts (221)|
|preferences|8|931|5|PreferencesStore.ts (563)|
|presentation|1|125|1|synchronizedSequence.ts (125)|
|profile|14|1854|6|avatarImage.ts (436)|
|puzzles|14|1664|8|PuzzleSession.ts (418)|
|records|4|599|2|scoreDocument.ts (257)|
|repertoire|74|12868|35|RepertoireService.ts (1635)|
|replay|2|151|0|replayLine.ts (144)|
|review|4|341|0|useInteractiveAnalysis.ts (239)|
|speech|8|1880|8|offlineModelSession.ts (672)|
|storage|16|2381|5|runStorageMigrations.ts (540)|
|theoreticalEndgame|38|9991|19|pool.generated.ts (2293)|
|timedChallenge|5|78|1|TimedChallengeTimer.ts (44)|
|ui|2|136|1|appDialogStore.ts (89)|
|voice|10|1766|1|extractMoveIntent.ts (378)|

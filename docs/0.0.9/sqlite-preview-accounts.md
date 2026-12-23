# SQLite Essai — comptes locaux et isolation

Branche `cursor/sqlite-accounts-isolation-2544`. Base : `cursor/sqlite-backup-restore-2544` à `fa6e55c6348ccc3cab98223e069a5890e802fd1d`. Reprise depuis `9d68184d35e0570f1453f011c6545b145be94e05`. Aucune compilation APK. Aucune fusion. Aucune écriture Supabase de production. La synchronisation et les sauvegardes cloud restent fermées.

La vc7 a validé sur Pixel la sauvegarde et la restauration invitées. Les corrections d’ergonomie et de rafraîchissement de la PR #257 restent pour la livraison suivante. Ce lot ne compile pas de vc8.

## Audit

### Système historique

Les écrans `app/utilisateur.tsx` et `app/creer-compte.tsx` portent le parcours de compte AnyChess : en-tête, champ mot de passe, profil, création. Ils appellent `useCloudAccount`, `submitCreateAccount` et le client Supabase. La variante SQLite Essai retire les clés publiques Supabase. `bindGuestProductStorage` refuse un client configuré avec `sqlitepreview_supabase_refused`. Remonter ces écrans tels quels contacterait le projet déjà configuré, ce que ce lot n’autorise pas.

L’isolation historique des comptes repose sur `lib/cloud/accountSpace.ts` et le stationnement des documents AsyncStorage. Le corpus actif n’avait pas de propriétaire SQL. La PR #244 a fermé des fenêtres de remise inter-comptes sur ce stockage, sans ouvrir SQLite. Les drapeaux SQLite y restaient coupés.

### Expérimentations SQLite

- PR #245 : espace invité `sqlitepreview-guest.db`, propriétaire `guest`, origine `native_blank_v1`. Aucun compte.
- PR #246 : `SessionAuthority` et catalogue de session Node. Un ticket périmé est refusé. La publication du compte suivant attend la fin de la remise. Ce catalogue n’était pas encore le coordinateur Android.
- `docs/0.0.9/sqlite-preview-future-requirements.md` : intention durable avant le changement de propriétaire, contrôle de session avant toute lecture métier, aucune livraison du cache du compte précédent, échec fermé si le retour arrière est impossible.

### Réemploi

Les routes Essai `utilisateur`, `creer-compte`, `profil` et `open` restent les routes historiques. L’écran réutilise `ScreenHeader`, `PasswordField` et les jetons navy/orange. Mes données, la communauté et la synchronisation restent fermées.

## Architecture

Chaque propriétaire a son propre fichier SQLite. Les fichiers ne sont jamais fusionnés.

| Propriétaire | Base métier | Sauvegardes |
| --- | --- | --- |
| `guest` | `sqlitepreview-guest.db` | `backups/` |
| compte `acct-…` | `sqlitepreview-account-<owner>.db` | `backups/accounts/<owner>/` |

Les comptes fictifs et la session vivent dans `sqlitepreview-session.db`, distinct des bases métier. Le mot de passe est salé puis haché en SHA-256. Ce stockage local ne remplace pas l’authentification distante.

Chaque admission ouvre un contexte de session explicite : propriétaire, `spaceId`, génération, époque, connexion SQLite et cycle de vie `active`, `closing`, `closed` ou `protected`. Une opération métier capture ce contexte au départ et le conserve pendant toute son exécution, y compris après plusieurs lectures, écritures et attentes. Le contexte est transmis explicitement. Aucun stockage asynchrone global ne choisit le propriétaire. Metro n’utilise plus de substitut `AsyncLocalStorage`. Une instance de magasin privé, une référence de stockage ou un handle obtenus sous A restent liés à A. Après la fermeture de A, ils ne lisent ni n’écrivent le propriétaire suivant.

La frontière de stockage exige une session propriétaire active. La façade Metro ne se lie plus toute seule. Une référence `GuestKeyValueStorage` non liée refuse chaque appel et ne reprend pas la session vivante. `withGuestDatabase` n’admet plus un espace absent. `serializedUpdate` capture la session au moment de la demande. Sans session active, la demande est refusée et ne peut plus s’attacher à une admission ultérieure. L’action reçoit le stockage lié à la session capturée. Si cette session n’est plus active, le refus intervient avant la lecture ou l’écriture. La signature du callback n’est pas la garantie : le stockage passé à l’action est déjà lié, et une session fermée refuse l’opération même si le callback rappelle la façade. `AsyncKeyValueStorage` lie le même stockage au début de chaque méthode. Après une liaison, la façade reste fermée jusqu’à la fin du tour courant, afin qu’une continuation commencée avant cette liaison ne puisse pas écrire dans la session nouvellement admise. `bindGuestProductStorage` attend cette ouverture avant de relire les magasins.

Les magasins privés ne sont plus des singletons partagés entre propriétaires. Chaque session crée ses propres instances, avec un stockage lié à cette session et jamais reboundé. Les imports historiques (`preferencesStore`, `repertoireService`, et les autres façades) restent les mêmes objets. Chaque appel résout l’instance de la session vivante au moment de l’entrée, puis cette instance conserve son stockage jusqu’à la fin. La fermeture de session retire ces instances. Un appel ultérieur sur une ancienne instance est refusé. La façade Metro ne se rouvre plus après une temporisation.

Un nouvel appel direct à la façade, après l’admission, appartient à la session alors liée. Une opération commencée plus tôt doit avoir capturé son stockage à son entrée. Les lectures AsyncStorage historiques capturent ce stockage au début de l’opération. Les écrans historiques gardent leur import. Sur SQLite Essai, Metro résout cet import vers la façade liée à la session.

Cette architecture ne dépend plus d’une correction ajoutée magasin par magasin après chaque défaut. Un magasin privé entre par la même fabrique de session, reçoit le même stockage immuable, et devient inutilisable à la fermeture. Un consommateur absent de cette fabrique est soit un cache vidé à la fermeture, soit un traitement hors session classé dans la matrice.

Une seule connexion métier est acquise pour la session vivante. Les acquisitions sont sérialisées. Le changement de propriétaire et la restauration écrivent d’abord les sauvegardes encore en attente du lecteur, des activités et du journal de score. Ils refusent ensuite tout nouvel accès métier, laissent aboutir les opérations déjà admises sur ce propriétaire, puis ferment la connexion et scellent le contexte. Une acquisition commencée avant la restauration et encore en cours d’ouverture est refusée. Dès que cette barrière est terminée, plus aucun accès à l’ancien propriétaire. Si l’espace invité ne s’ouvre pas, la session passe immédiatement à `protected`, sans attendre un redémarrage.

Les magasins privés suivent le cycle de vie du contexte. Un cache n’est lisible que pour l’époque encore ouverte. Cette règle vaut aussi pour un magasin futur qui consulte l’époque de session, sans inscription dans une liste de vidage. `favoritesStore` et `sessionAnalysisStore` suivent cette époque. Un magasin inconnu qui ne fait que ce contrôle ne restitue pas les données du propriétaire précédent.

Avant tout remplacement de la base active, y compris `resumeInterruptedRestore` et `recoverActiveFromRollback`, la copie `.pre-restore` est validée sur une duplication. Une copie étrangère, vide ou illisible ne prend jamais la place de la base active, même temporairement. La validation n’ouvre pas la copie de retour elle-même, afin de conserver ses fichiers WAL. L’ordre de démarrage E5 et la remise en place E6 restent en vigueur.

Une création écrit l’intention et le compte dans la même transaction, avant le fichier. Le fichier préparé est contrôlé avant l’admission. Un fichier vide, une copie tronquée ou une création interrompue se reprennent avec le même propriétaire. Seul un fichier de compte incomplet peut être retiré. Les données invitées sources restent en place.

Une interruption au démarrage reprend la cible si elle s’ouvre. Si la cible d’une connexion est illisible, la session revient au propriétaire précédent. Après une déconnexion engagée, si l’espace invité ne s’ouvre pas, la session passe à l’état `protected`. Elle ne rouvre pas le compte précédent. L’écran affiche la protection et attend une action explicite. Aucun fichier n’est supprimé. Aucun repli AsyncStorage.

Une création écrit un journal `account_creations`. Une reprise authentifie le même e-mail, conserve le même `owner_id`, et termine le fichier ou l’adoption sans créer un second compte.

L’adoption des données invitées est volontaire et limitée à la création. La copie laisse `sqlitepreview-guest.db` en place. Le compte adopté conserve l’identifiant d’espace invité pour que le contrôle des lignes reste vrai. L’isolation repose alors sur le fichier et sur le propriétaire, pas sur l’identifiant d’espace seul.

Chaque cache privé est lié à une époque de données. Un instantané chargé sous le propriétaire précédent n’est plus lisible après le changement, même si un vidage manuel a été omis. Après connexion, déconnexion ou changement de propriétaire, les caches sont aussi vidés et les écrans sont remontés. Cette relecture ne renvoie pas vers Mes sauvegardes. Une restauration conserve ce retour.

Avant de remplacer la base active, le retour arrière `.pre-restore` est validé. Une copie illisible ou d’une autre identité laisse la base active en place. Au démarrage, le journal de restauration du propriétaire de session est repris avant l’ouverture de sa base métier. La correction qui remet la base précédente lorsque la réouverture après restauration échoue reste en place.

## Défauts reproduits sur `cc428bfa`

| Défaut | Reproduction avant correction |
| --- | --- |
| Opération en plusieurs étapes | Une lecture sous l’invité, puis le passage au compte, a écrit `from-a` dans la base du compte. |
| Handle conservé | Après le changement d’admission, l’ancien handle restait utilisable et a écrit `from-a` dans le fichier invité. |
| Favoris | `favoritesStore` a renvoyé `pos-a` après le passage au compte, sans vidage. |
| Retour arrière | `resumeInterruptedRestore` a placé la base du compte `acct-dddddddddddd` sur le chemin actif invité. |
| Création | `registerLocalAccount` a laissé un compte sans ligne `account_creations`. |

## Défauts reproduits sur `2f3b4264`

| Défaut | Reproduction avant correction |
| --- | --- |
| Préférences d’arbre | `saveOpeningTreeUiPrefs` demandé sous l’invité, mis en file, puis le passage au compte `acct-aaaaaaaaaaaa` a écrit les préférences invitées dans la base du compte. Le fichier invité est resté vide. |
| Pseudonyme de plateforme | `savePlatformUsername` demandé sous l’invité a écrit `guest-handle` dans la base du compte après le changement de propriétaire. |
| URI Android | La suppression d’un fichier de compte incomplet a d’abord tenté le chemin sans `file://`. L’interface Expo simulée a rejeté cette URI, et les fichiers annexes n’ont pas été retirés. |
| Connexion SQLite | Un échec de `PRAGMA journal_mode` après l’ouverture a laissé la connexion ouverte. |

## Défauts reproduits sur `e3d324d6`

| Défaut | Reproduction avant correction |
| --- | --- |
| `guestLibraryStore` | La même instance créée sous l’invité a renvoyé la bibliothèque du compte suivant. |
| Validation à froid | Un fichier de compte légitime, validé sans admission, a été refusé parce que le propriétaire attendu était déduit comme `guest`. |
| Metro | Le substitut `asyncHooksShim` gardait un seul `current` global, incompatible avec des opérations concurrentes. |
| N1 | `acquireGuestDatabase` renvoie une enveloppe de session. La sauvegarde native exigeait `ExpoSqlDatabase` et échouait. |
| N2 | L’ouverture native refusait aussi les ouvertures internes du coordinateur pendant une transition. |
| N3 | Le nettoyage d’un fichier de compte incomplet visait `documentDirectory`, pas le répertoire SQLite canonique. |

## Défauts reproduits sur `56694128`

| Défaut | Reproduction avant correction |
| --- | --- |
| C1 | Une écriture mise en file sous l’invité, puis le passage au compte `acct-bbbbbbbbbbbb`, a terminé avec `from-a` dans la base du compte. |
| C2 | Une acquisition commencée sur le fichier invité a installé un handle dont le propriétaire était `guest` après le changement d’admission. |
| C3 | `PgnCommentTranslationStore` a conservé `Bonjour A` après le passage au compte, sans vidage. |
| E4 | `recoverActiveFromRollback` a remplacé la base active par `not-a-database` avant d’échouer. |
| E5 | L’ouverture d’une base de compte cassée échoue avec `file is not a database`. `boot.ts` reprenait le journal du compte après `readBootAccountSpace`. |
| E7 | Une création interrompue après l’enregistrement refusait la reprise avec `sqlitepreview_account_exists`. |
| E8 | Une déconnexion interrompue, puis un échec d’ouverture invitée, republiait le compte précédent à l’état `open`. |

## Défauts reproduits sur `8386fd2e`

| Défaut | Reproduction avant correction |
| --- | --- |
| File sans session | Une écriture `serializedUpdate` demandée sans session, puis l’admission invitée, a écrit `inherited` dans la base invitée. |
| Continuation de façade | Une écriture commencée sous l’invité, reprise après l’admission du compte `acct-ffffffffffff` et la reliaison de la façade, a écrit `from-previous` dans la base du compte. |
| Stockage non lié | `guestKeyValueStorage`, rappelé après le changement de propriétaire, a écrit `from-previous` dans la base du compte. |
| Façade automatique | Après `clearGuestAsyncStorageSession`, un appel de façade s’est relié tout seul à la session encore active. |
| Double fermeture | `readNativeGuestBackupInventory` a fermé deux fois la connexion Expo simulée après `sqlite_init_failed`. |

## Défaut reproduit sur `ecf7b25b`

| Défaut | Reproduction avant correction |
| --- | --- |
| `PreferencesStore` | L’invité avait la langue `fr`. Une mise à jour commencée sous l’invité a été retenue avant l’écriture. Après l’admission du compte `acct-eeeeeeeeeeee`, l’écriture a réussi et a remplacé le document anglais du compte par le document invité, `coordinatesEnabled: false`. Le fichier invité est resté inchangé. Le singleton tenait `defaultKeyValueStorage`, et chaque appel relisait la session vivante. |

## Matrice des magasins privés

Chaque ligne indique le cycle de vie, la dépendance de stockage, le travail asynchrone, la capture de session, le comportement après fermeture, et le test. Aucun consommateur privé n’est laissé sans classe.

| Consommateur | Cycle de vie | Stockage | Asynchrone | Capture | Après fermeture | Test |
| --- | --- | --- | --- | --- | --- | --- |
| `PreferencesStore` | Instance de session, façade historique | Stockage corpus de la session | Chargement, migration, file d’écriture | Stockage de l’instance, pris à la construction | Instance retirée, appel refusé | `sqlitePreviewPrivateStores.test.ts` |
| `ProfileStore` | Instance de session | Même stockage | Chargement et écriture | Construction | Refus | Même fabrique, rechargement propriétaire |
| `OpeningFolderSheetStore` | Instance de session | Clé corpus sur la base de la session | Chargement, chaîne d’écriture | Construction | Refus | `sqlitePreviewPrivateStores.test.ts` |
| `OpeningEnrichmentStore` | Instance de session | Clé corpus | Chargement et écriture | Construction | Refus | Fabrique de session |
| `OpeningReviewLineActivationStore` | Instance de session | Clé corpus | Chargement et écriture | Construction | Refus | Fabrique de session |
| `OpeningMasteryStore` | Instance de session | Clé corpus | Chargement et écriture | Construction | Refus | Fabrique de session |
| `OpeningStatsStore` | Instance de session | Méta et lots corpus | Chargement, lots, écriture | Construction | Refus | Fabrique de session |
| `RepertoireService` | Instance de session | `SqliteRepertoireStorage` lié à la session | Chargement, migration, écriture | Fournisseur de base et stockage de session | Refus | Metro `sqlitePreviewPrivateStores.test.ts` |
| `PgnCommentTranslationStore` | Instance de session | Stockage de session | Chargement et écriture | Construction | Refus | Fabrique de session |
| `PgnTranslationQueue` | Instance de session | Stockage et magasin de traduction de session | File, délai fournisseur | Construction | Travail retenu abandonné, appel refusé | Fabrique de session |
| `GuestGameLibraryStore` | Instance de session, magasin actif | Connexion de la session | Lecture et écriture SQL | Session passée à la création | Handle refusé | Tests bibliothèque et finalisation |
| `gameLibraryStore` historique | Façade vers la bibliothèque de session | Même session | Comme la bibliothèque | Résolution à l’entrée | Refus | Fabrique de session |
| `ActivitySessionsStore` | État de module lié à la session | Stockage capturé au début de l’opération | Chargement et file d’écriture | `bindActivitySessionsSessionStorage` | Écriture sur stockage fermé refusée | Rechargement propriétaire |
| `PuzzleStreakStore` | Instance de session | Stockage de session | Lecture et écriture | Construction | Refus | Fabrique de session |
| `QuestionFeedbackStore` | Instance de session | Stockage de session | Lecture et écriture | Construction | Refus | Fabrique de session |
| `QuizHistoryStore` | Instance de session | Stockage de session | File d’écriture | Construction | Refus | Fabrique de session |
| `continueLineRecentStorage` | Instance de session | Stockage de session | Lecture et écriture | Construction | Refus | Fabrique de session |
| Records `AnyChessRecords` | Instances reconstruites à l’admission | Stockage de session | Lecture et écriture | `bindAnyChessRecordsStorage` | Instances suivantes liées à la nouvelle session ; anciennes références de stockage refusent | Fabrique de session |
| `EndgameTrainingStore` | Cache de module | Stockage capturé au chargement | Chargement, migration, écriture | Capture au chargement, écriture sur ce stockage | Stockage fermé refuse | Fabrique de session |
| `TheoreticalEndgameStore` | Cache de module | Stockage capturé au chargement | Chargement, migration, écriture | Capture au chargement | Stockage fermé refuse | Fabrique de session |
| `favoritesStore` | Cache d’époque | Stockage capturé au début | Lecture puis écriture | `captureProductAsyncStorage` | Capture de session fermée refuse | Tests favoris |
| `sessionAnalysisStore` | Mémoire de session | Aucun disque | Aucun | Époque | Cache illisible, reset à la fermeture | Tests d’analyse |
| `trainingPathsCache` | Mémoire d’époque | Aucun disque | Construction | Époque | Invalidation à la fermeture | Rechargement propriétaire |
| `reportCache` | Mémoire d’époque | Aucun disque | Construction | Époque | Invalidation à la fermeture | Rechargement propriétaire |
| `folderRepertoireCache` | Mémoire d’époque | Aucun disque | Construction | Époque enregistrée à l’écriture | Lecture d’une autre époque refusée | Fermeture de session |
| `treeUiPrefs` / `platformUsernamePrefs` / `openingLibrarySortStore` | Fonctions | Façade capturée | Lecture, écriture sérialisée | Capture au début | Session fermée refuse | Tests Metro différés |
| Journal `openingScore` | Fichier par propriétaire de score | SQLite Expo séparé | File par propriétaire | Propriétaire de session lié à l’admission | Propriétaire de session fermée refuse | Liaison `activeScoreOwner` |
| `cloudStore` | Session cloud historique | Stockage par défaut | Hydratation | Variante refuse un client Supabase configuré | Exception : cloud fermé sur SQLite Essai | `sqlitepreview_supabase_refused` |
| Sauvegarde personnelle historique | Journaux et artefacts de fichiers | Stockage fourni par l’appelant | Création et restauration | Chemin historique, hors admission SQLite Essai | Exception : la restauration Essai passe par la sauvegarde invitée | Tests de sauvegarde invitée |
| `openingsDbSingleton` | Connexion partagée de compatibilité | Base liée à l’admission | Ouverture | Les magasins de session n’utilisent pas ce singleton | Réouverture à l’admission suivante | Tests de structure |
| Façade `guestAsyncStorage` | Liée explicitement à la session | `GuestKeyValueStorage` de la session | Chaque appel | Liaison à l’admission, sans temporisation | Appel refusé | Matrice Metro |
| `sharedReaderPosition` | Instance de session : stockage, cache mémoire, minuteur, écriture en cours, flush et démontage | Stockage de session | Chargement, sauvegarde, autosave 300 ms, flush qui attend l’écriture | Construction de l’instance ; le démontage garde le magasin capturé à l’ouverture | Minuteur abandonné, écriture en cours attendue par le flush, instance retirée, appel refusé | `sqlitePreviewReaderSession.test.ts` |
| `PuzzleHistoryStorage` | Instance de session, façade historique | Stockage de session | Lecture et écriture | Construction ; les instances d’écran capturent à l’entrée | Refus | `sqlitePreviewReaderSession.test.ts` |
| `folderTreeExpanded` | Fonctions | Stockage capturé | Lecture et écriture | Capture au début | Session absente ou fermée refuse | `sqlitePreviewReaderSession.test.ts` |
| Records d’écran (`nommer`, `jouer`, `records`, `quelle`, `BlindSequenceContext`) | Instances construites par l’écran | Stockage produit capturé à chaque opération | Lecture puis écriture | Capture au début de l’opération | Session fermée refuse ; la nouvelle session relit ses records | `sqlitePreviewReaderSession.test.ts` |
| `mental.tsx` | Écran | Stockage capturé | Lecture puis écriture de la séquence récente | Capture avant la lecture | Refus | Capture d’opération |
| Journal `openingScore` sans session | Propriétaire de session | Fichier score du propriétaire | File par propriétaire | `activeScoreOwner` et contrôle du propriétaire passé | Aucun repli invité | Couverture et session lecteur |
| Inventaire automatisé | Contrôle de couverture | Fichiers produit | Parcours des routes SQLite Essai | Liste `privateConsumerInventory.ts` | Consommateur absent fait échouer le test | `sqlitePreviewPrivateConsumerCoverage.test.ts` |
| `activeLibraryStore` | Pointeur de module | Bibliothèque de session injectée à l’admission | Liaison à l’admission | Fermeture remet `null` ; la façade refuse sans session | Fabrique de session |
| Répétition produit (`productRehearsal*`, `publishedWorkspace`, `workspaceRecovery`, `migrationCoordinator`, `productStorageServices`) | Hors admission SQLite Essai | Stockage fourni par l’appelant de répétition | Le démarrage Essai n’appelle pas ces chemins | Exception justifiée : la variante n’active pas la répétition produit | Inventaire automatisé |

## Inventaire des données privées en mémoire

- Handle partagé `guestAccess` et singleton `openingsDbSingleton`.
- `sharedReaderPosition`, `PuzzleHistoryStorage`, `folderTreeExpanded`.
- Records construits dans les écrans de visualisation et de quiz, journal `openingScore`.
- `PgnCommentTranslationStore`, `PgnTranslationQueue`.
- `RepertoireService`, `OpeningMasteryStore`, `OpeningEnrichmentStore`, `OpeningFolderSheetStore`, `OpeningReviewLineActivationStore`, `OpeningStatsStore`.
- `PreferencesStore`, `ProfileStore`, `ActivitySessionsStore`.
- `GameLibraryStore` et `guestLibraryStore`.
- `trainingPathsCache`, `reportCache`.
- Travaux de traduction en cours, écritures différées `kv_docs`, acquisitions SQLite.

L’isolation ne repose pas seulement sur la liste de vidage. Chaque lecture de cache compare l’époque de données. Une écriture différée dont l’époque a changé n’est pas persistée. Le singleton d’ouvertures SQLite Essai passe par `acquireGuestDatabase`, donc par le propriétaire admis.

Une sauvegarde est publiée depuis la base du propriétaire admis. Une restauration dont le propriétaire du manifeste diffère de la session active est refusée avant le remplacement. Un compte adopté refuse aussi la sauvegarde invitée, même si l’identifiant d’espace est le même.

## Compatibilité future

La synchronisation multi-appareils et les sauvegardes cloud restent fermées. Un lot ultérieur pourra lier `owner` à l’identifiant Supabase sans changer le découpage des fichiers. Conditions à conserver :

- une sauvegarde cloud porte le propriétaire et l’identifiant d’espace, et n’est restaurable que dans le fichier de ce propriétaire. `sqlitePreviewCloudBackupIdentity` prépare cette identité. Le cloud n’est pas activé ;
- un appareil ne reprend pas la base d’un autre propriétaire pour combler une session absente ;
- l’adoption invitée reste un geste explicite, jamais une fusion silencieuse à la connexion ;
- le catalogue de session reste distinct des bases métier, pour qu’une époque périmée refuse une lecture commencée sous le propriétaire précédent.

Tant que ces règles ne sont pas qualifiées, ce lot n’active ni la sync ni la sauvegarde cloud.

## Décisions

- Comptes locaux fictifs uniquement, adresses `*@example.test` dans les tests.
- Un fichier métier par propriétaire, plutôt qu’un fichier unique filtré par propriétaire.
- Le fichier invité de la vc7 n’est pas renommé.
- Les écrans Supabase historiques ne sont pas remontés.
- Le passage entre deux comptes passe par la déconnexion, puis la connexion à l’autre compte. Les deux fichiers restent en place.

## Risques

- La reprise native, l’écran de compte et la copie d’adoption Android (`backupDatabaseAsync`) ne sont pas encore qualifiés sur Pixel.
- Le hachage local ne remplace pas une authentification serveur.
- Une création interrompue se reprend avec le même propriétaire. Un mot de passe différent refuse la reprise. Aucun fichier n’est effacé pour compenser.
- Une déconnexion dont l’espace invité est indisponible reste `protected` jusqu’à une action explicite.
- Une session `transitioning` dont les deux fichiers sont illisibles, hors déconnexion, reste en échec ou revient au propriétaire précédent selon la cible.
- Les tests Node ne prouvent pas le runtime Expo.
- Une fois la façade Metro rouverte pour la session admise, un nouvel appel appartient à cette session. Une opération différée qui rappelle la façade après cette ouverture doit avoir capturé son stockage au départ. La fermeture d’un tour empêche seulement la continuation reprise avant cette ouverture.
- Chaque connexion d’instantané est fermée par un seul propriétaire : `ExpoSqlDatabase.connect` en cas d’échec d’initialisation, puis l’appelant après une ouverture réussie.

## Tests reproductibles

```
cd artifacts/mobile
pnpm run test:sqlite-preview
pnpm exec tsc -p tsconfig.json --noEmit
```

`sqlitePreviewAccounts.test.ts` couvre la création, la connexion, la déconnexion, le passage entre deux comptes, la relecture après fermeture, l’usage hors réseau, l’adoption volontaire, l’interruption de connexion, de déconnexion et de changement de compte, le refus d’une restauration d’un autre propriétaire, et le refus d’une sauvegarde invitée sur un compte adopté qui a conservé l’identifiant d’espace invité.

`sqlitePreviewAccountIsolationHardening.test.ts` rejoue l’écriture retardée, le handle obsolète, la frontière des traductions, parties, préférences, statistiques et ouvertures, le refus d’un retour arrière invalide, la reprise d’une restauration interrompue dans un processus séparé, la reprise d’une création interrompue dans un processus séparé, l’état protégé après déconnexion, et les six refus de restauration étrangère.

`sqlitePreviewSessionStructure.test.ts` rejoue l’opération en plusieurs étapes, le handle et la référence de stockage conservés, les favoris et l’analyse de session, un magasin futur hors inventaire, les ouvertures concurrentes, les changements répétés de propriétaire, le retour arrière étranger de `resumeInterruptedRestore`, la création sans intention, le fichier vide, la copie tronquée, et l’interdiction d’accès dès l’intention de déconnexion.

`sqlitePreviewOwnerFinalization.test.ts` rejoue l’ancien `guestLibraryStore`, le magasin témoin, les modules Metro `guestAsyncStorage` et le contexte explicite, la validation à froid d’une copie légitime et d’une copie étrangère avant admission, et les contrats Expo N1, N2 et N3.

`sqlitePreviewOwnerBinding.test.ts` vérifie que la capture a lieu avant la file, que la façade ne se relie pas toute seule, que le stockage non lié ne reprend pas la session vivante, et que tout consommateur AsyncStorage mis en file utilise le stockage capturé.

`sqlitePreviewBoundaryMatrix.test.ts` parcourt la session invitée active, le compte actif, la transition sans propriétaire admis, la session fermée, la session protégée, la restauration en cours et la nouvelle session admise. Pour ces états, il vérifie les lectures, les écritures, une opération différée, le cache, l’acquisition de connexion, le refus d’une référence construite avant admission, et le fonctionnement légitime des sessions actives.

`sqlitePreviewAndroidAdapters.test.ts` injecte des interfaces Expo simulées. Il couvre la normalisation d’URI avant suppression, la fermeture après un échec d’initialisation, de pragma, de copie ou d’admission, et la fermeture unique de `readNativeGuestBackupInventory` et de `validateNativeSnapshot`.

Le chemin Metro est rejoué à part, parce que le lanceur Node ordinaire remplace AsyncStorage par le substitut de test :

```
ANYCHESS_VARIANT=sqlitepreview EXPO_PUBLIC_ANYCHESS_VARIANT=sqlitepreview \
  node --experimental-strip-types --import ./scripts/register-metro-sqlite-loader.mjs \
  --test lib/sqlitePreview/__tests__/metro/*.test.ts
```

`sqlitePreviewDeferredOwner.test.ts` résout les imports historiques vers `guestAsyncStorage`, rejoue les deux écritures différées, lit directement les fichiers SQLite, refuse une écriture future non liée, et vérifie ensuite une écriture légitime du nouveau propriétaire.

`metro/sqlitePreviewBoundaryMatrix.test.ts` rejoue la même matrice sur le chemin Metro : absence de session, capture refusée avant admission, session invitée, compte, transition, session fermée, session protégée, restauration, et nouvelle session.

`sqlitePreviewPrivateStores.test.ts` et `metro/sqlitePreviewPrivateStores.test.ts` rejouent le défaut `PreferencesStore` : une mise à jour invitée retenue ne doit écrire ni le fichier invité ni le fichier du compte après le changement de propriétaire. La session suivante relit ses propres préférences et accepte une nouvelle écriture. Après fermeture, les façades refusent.

`sqlitePreviewReaderSession.test.ts` et `metro/sqlitePreviewReaderSession.test.ts` conservent les sessions de lecture, l’historique de puzzles, l’expansion des dossiers et les records d’écran pour chaque propriétaire, y compris lorsque deux propriétaires utilisent le même identifiant de partie. Une session de lecture propre à un seul propriétaire reste dans son fichier. Après fermeture, ces opérations sont refusées. Le démontage du lecteur reste sur le magasin capturé à l’ouverture : le retrait de session est silencieux, et le minuteur du propriétaire suivant reste en place. Le flush attend l’écriture déjà commencée. Une lecture directe `getFirst` ou `getAll` commencée sous le propriétaire précédent est refusée si elle se termine après le changement. Une écriture déjà admise avant le changement de propriétaire ou la restauration aboutit dans le fichier de ce propriétaire. Une écriture demandée après le début de la barrière est refusée et n’apparaît dans aucun des deux fichiers.

## Persistance du lecteur

`SharedGameSessionStore` conserve une session de lecture. Les façades métier restent `saveSharedGameSession`, `scheduleSaveSharedGameSession`, `flushSharedGameSession`, `loadSharedGameSession`, `peekSharedGameSession` et `clearSharedGameSession`.

L’état logique est la dernière valeur demandée. Il distingue inconnu, absent et présent, avec une révision. L’état durable est la dernière écriture confirmée par le stockage. Ces deux états ne sont pas confondus : une programmation ou un échec peut laisser la valeur logique en avance sur le disque.

Chaque session a une seule file FIFO. Une sauvegarde ou un effacement devient une commande immuable au moment de l’admission. La commande porte sa révision, sa génération, sa promesse et l’instantané admis, y compris la partie et la liste de coups. Une mutation immédiate n’est confirmée qu’après la réussite réelle de cette commande. Une programmation différée reste une intention remplaçable. Le minuteur ne fait que soumettre cette intention. Il n’appartient pas à la file.

Une lecture répond depuis la valeur logique lorsqu’elle est connue, y compris « autre partie » ou « effacée ». Elle n’attend pas le minuteur. Elle n’attend une écriture que si cette écriture est déjà admise. Une lecture à froid ne publie le disque que si la génération et la révision n’ont pas changé pendant la lecture. Un cache froid ne prouve pas l’absence.

Un échec courant est un état explicite, lié à la révision et à la génération. Une cause fausse, y compris `null`, reste un échec. Le flush qui admet une intention attend cette commande et signale son premier échec. Un flush ultérieur retente seulement la révision encore courante. Une reprise dont la révision n’est plus courante n’écrit pas le disque.

La session est active, en fermeture ou retirée. La fermeture fixe le dernier numéro admissible, refuse les nouvelles mutations du lecteur, draine jusqu’à ce numéro, et ne retire la session qu’après confirmation. Si le flush du lecteur, des activités ou du score échoue, la fermeture du lecteur est annulée et l’admission se rouvre. Le retrait incrémente la génération. Une ancienne instance refuse ensuite les appels.

Garanties : l’ordre des commandes admises est conservé ; une programmation peut être remplacée avant admission ; une lecture d’une autre partie pendant le délai de sauvegarde termine ; mémoire, flush et disque convergent après un flush réussi sans nouvelle mutation ; une fermeture ne valide pas une perte encore visible.

Limites : la profondeur globale du flush de fermeture autorise encore un accès documentaire extérieur pendant ce flush. Le coût de `structuredClone` sur une très grande partie n’a pas été mesuré sur Pixel. Une écriture déjà commencée peut encore atteindre le disque si le retrait survient pendant cette écriture ; la fermeture normale draine avant le retrait. Ces preuves ne qualifient pas Hermes ni le Pixel.

La fermeture refuse les nouvelles opérations métier avant le flush du lecteur, des activités et des scores. Le flush interne reste autorisé jusqu’à la fin de ces écritures. Une sauvegarde programmée pendant ce flush est refusée. Une écriture déjà acceptée est retrouvée après réouverture. Si le flush échoue, la fermeture s’arrête, l’admission se rouvre, et la position reste en mémoire jusqu’à un flush réussi. La garde de persistance des statistiques d’ouverture est propre à chaque magasin. L’arbre des ouvertures capture le stockage à l’ouverture de l’écran. Le `versionCode` SQLite Essai, le vérificateur et le nom de fichier de build visent 8. Cette livraison ne compile pas l’APK.

`sqlitePreviewPrivateConsumerCoverage.test.ts` parcourt les routes SQLite Essai, suit leurs imports, et échoue si un consommateur de stockage n’est pas classé. Il vérifie aussi le refus de la façade et du journal de score lorsque SQLite Essai n’a pas de session active.

Les tests B2 attendent l’entrée effective en restauration. Ils n’utilisent plus une attente de cinq millisecondes.

`sharedGameSessionModel.test.ts` compare le magasin à un modèle indépendant sur toutes les suites de longueur 1 à 3 des actions sauvegarder, programmer, effacer, flusher et lire, sans panne puis avec échecs d’écriture répétés. Il vérifie aussi l’instantané admis, la fermeture annulée et le refus d’une lecture à froid après retrait. `sqlitePreviewReaderModelProgress.test.ts` fait superviser par le processus parent un enfant qui enchaîne lecture différée, écritures concurrentes, erreurs répétées et fermeture. `sqlitePreviewReaderModelSqlite.test.ts` rejoue sauvegarde, programmation, échec récupéré et effacement sur un fichier SQLite temporaire, puis vérifie le fichier après fermeture et réouverture.

Résultat de cette livraison, après `pnpm install --frozen-lockfile` depuis un `node_modules` supprimé (1140 paquets, code 0, pnpm 10.33.4, Node 22.24.0) : `pnpm run test:sqlite-preview` 163 réussites sur le lanceur Node, puis 7 réussites sur le chemin Metro, code 0. `sharedGameSession.test.ts` et `sharedGameSessionModel.test.ts` : 27 réussites. `pnpm exec tsc -p tsconfig.json --noEmit` code 0. `pnpm run typecheck` code 2 : seul `sqlitePreviewS0.test.ts` échoue encore, sur `EXPO_PUBLIC_APP_CLIENT`. Les tests B2 ont été rejoués cinq fois, 22 réussites à chaque fois. Les variantes `androidVariants` et `previewVariant`, avec les sessions d’activité, le lecteur historique, le modèle et les rejeux SQLite du lecteur, totalisent 81 réussites. `test:opening-score` : 32 réussites. La configuration résolue SQLite Essai renvoie `com.anychess.sqlitepreview`, 0.0.9, `versionCode` 8. `expo export:embed` a produit le bundle Android de `sqlitePreview/entry.js` (2887 modules, 116 fichiers d’assets annoncés par Expo, 9 622 371 octets, SHA-256 `cb7bb5bd427398490a0a75c32c625087a72f85bf0ec37430bed38b0328caacfd`). `npx expo-doctor` : 15/18, les trois écarts déjà présents (schéma `app.json`, `app.config.js`, versions `expo` 54.0.35 et `expo-constants` 18.0.13) n’ont pas été modifiés. `expo export` depuis `index.js` reste refusé par le garde Metro `sqlitepreview_forbidden_module`, parce que Metro résout aussi la branche Storage Lab de `index.js`. Ces preuves ne qualifient pas le Pixel. Aucune APK n’a été compilée.

## Historique des puzzles

`PuzzleHistoryStorage.pushRecentId` et `appendHistory` lisent et écrivent dans `updateItem`. Sur SQLite Essai, `GuestKeyValueStorage.updateItem` applique la mutation dans une transaction, contre la valeur présente au moment de l’écriture. Les ajouts concurrents des identifiants récents et des résultats détaillés ne se remplacent plus. La rétention reste de 50 identifiants récents, avec dédoublonnage vers la tête, et de 200 résultats. Une lecture d’un document corrompu ne l’écrase pas. Une écriture volontaire le remplace et met les octets corrompus en quarantaine. Un échec d’écriture rejette et laisse le document précédent. Chaque opération capture le stockage du propriétaire au départ. Après fermeture, un appel capturé est refusé et n’écrit pas le propriétaire suivant.

`sqlitePreviewPuzzleHistory.test.ts` ajoute des identifiants et des résultats en concurrence, ferme et rouvre SQLite, injecte un échec d’écriture, puis change de propriétaire. `puzzleHistoryStorage.test.ts` couvre l’ordre séquentiel, la rétention, les ajouts concurrents et l’échec d’écriture sur le stockage mémoire.

Résultat de cette correction, sans réinstallation : `pnpm run test:sqlite-preview` 164 réussites Node, puis 7 réussites Metro, code 0. Les 163 tests Node précédents restent dans ce total ; le cas ajouté est le nouveau fichier SQLite. `puzzleHistoryStorage.test.ts` : 4 réussites. `pnpm exec tsc -p tsconfig.json --noEmit` code 0. `pnpm run typecheck` code 2 : seul `sqlitePreviewS0.test.ts` échoue encore, sur `EXPO_PUBLIC_APP_CLIENT`. Aucune APK n’a été compilée.

## Séries et erreurs de persistance des puzzles

`PuzzleStreakStore.recordResult` et `resetAll` appliquent la mutation dans `updateItem`, contre le document présent au moment de l’écriture. Les règles de série restent celles de `applyStreakResult` : une résolution propre incrémente la série et le record, un échec remet la série à zéro sans baisser le record, une résolution avec aide ne modifie pas la série. Les horodatages `scoredAt` et `updatedAt` du document de score sont conservés.

`PuzzleAttemptPersistence` enregistre l’historique et la série séparément. Une reprise ne réécrit que la partie non confirmée. `PuzzleContext` affiche `puzzle.persistFailed` lorsqu’une écriture ou une lecture de série échoue, et ne met à jour la série affichée qu’après une écriture confirmée. L’entraînement continue : le résultat reste visible, avec une reprise d’enregistrement. La page des records de puzzles affiche la même erreur si la lecture ou la remise à zéro échoue, au lieu de présenter un échec comme une absence de records.

`sqlitePreviewPuzzleStreak.test.ts` enregistre quatre séries concurrentes, relit le fichier après fermeture et réouverture, fait échouer l’écriture de série après un historique déjà enregistré, reprend seulement la série, puis vérifie l’isolation du propriétaire suivant.

Résultat de cette passe, sans réinstallation : `pnpm run test:sqlite-preview` 165 réussites Node, puis 7 réussites Metro, code 0. Les 171 tests précédents restent dans ce total. `pnpm exec tsc -p tsconfig.json --noEmit` code 0. `pnpm run typecheck` code 2 : seul `sqlitePreviewS0.test.ts` échoue encore, sur `EXPO_PUBLIC_APP_CLIENT`. Aucune APK n’a été compilée.

## Recette Android de la prochaine APK

Ne pas compiler cette APK dans ce lot. Sur le Pixel, avec des comptes fictifs uniquement :

1. Installer l’APK SQLite Essai. Vérifier l’espace invité, une partie, puis une sauvegarde locale et sa restauration.
2. Créer un compte fictif sans adoption. Vérifier que la bibliothèque invitée n’apparaît pas. Créer une partie sur le compte. Sauvegarder depuis la session du compte, sans message `sqlitepreview_backup_online_unavailable`.
3. Revenir à l’invité, puis rouvrir le compte. Les anciennes données ne doivent pas réapparaître. Une référence conservée de l’écran précédent ne doit pas lire le propriétaire suivant.
4. Tuer l’application pendant qu’un compte est ouvert. Au redémarrage à froid, la reprise doit valider la copie du compte avec le propriétaire, l’espace et la génération du catalogue, avant l’admission. Une copie invitée placée sur le chemin du compte doit être refusée.
5. Interrompre une création, puis une déconnexion. La reprise utilise le même fichier canonique. Un fichier de compte incomplet et ses fichiers `-wal`, `-shm` et `-journal` peuvent être retirés après normalisation de l’URI Android ; le fichier invité reste en place.
6. Pendant une transition, une action métier est refusée. La session, le catalogue et l’ouverture interne du coordinateur aboutissent.
7. La synchronisation, Mes données cloud et Supabase restent fermés.

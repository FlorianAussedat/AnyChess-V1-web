# SQLite Essai — comptes locaux et isolation

Branche `cursor/sqlite-accounts-isolation-2544`. Base : `cursor/sqlite-backup-restore-2544` à `fa6e55c6348ccc3cab98223e069a5890e802fd1d`. Reprise depuis `8386fd2e84b5067fbd9f0f7527390c5cdd803e4f`. Aucune compilation APK. Aucune fusion. Aucune écriture Supabase de production. La synchronisation et les sauvegardes cloud restent fermées.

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

Limite : une fois la façade rouverte, un nouvel appel à la façade appartient à la session alors liée. Une opération différée doit donc conserver le stockage capturé à son départ. Le contexte asynchrone reste interdit dans cette variante, donc la façade ne peut pas attribuer un appel ultérieur à une fonction commencée plus tôt. Les écrans historiques gardent leur import AsyncStorage. Sur SQLite Essai, Metro résout cet import vers la façade liée à la session.

Une seule connexion métier est acquise pour la session vivante. Les acquisitions sont sérialisées. Le changement de propriétaire, la restauration et le rechargement ferment cette connexion et invalident définitivement les handles précédents. Dès l’intention durable de déconnexion, le contexte précédent est scellé : plus aucun accès à l’ancien propriétaire. Si l’espace invité ne s’ouvre pas, la session passe immédiatement à `protected`, sans attendre un redémarrage.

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

## Inventaire des données privées en mémoire

- Handle partagé `guestAccess` et singleton `openingsDbSingleton`.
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

`metro/sqlitePreviewBoundaryMatrix.test.ts` rejoue la même matrice sur le chemin Metro : absence de session, continuation commencée avant la liaison, session invitée, compte, transition, session fermée, session protégée, restauration, et nouvelle session.

Résultat de cette livraison : `pnpm run test:sqlite-preview` 144 réussites sur le lanceur Node, puis 5 réussites sur le chemin Metro, code 0. `pnpm exec tsc -p tsconfig.json --noEmit` code 0. Les tests B2 ont été rejoués trois fois, sans `ENOTEMPTY`. Ces preuves Node ne qualifient pas le Pixel.

## Recette Android de la prochaine APK

Ne pas compiler cette APK dans ce lot. Sur le Pixel, avec des comptes fictifs uniquement :

1. Installer l’APK SQLite Essai. Vérifier l’espace invité, une partie, puis une sauvegarde locale et sa restauration.
2. Créer un compte fictif sans adoption. Vérifier que la bibliothèque invitée n’apparaît pas. Créer une partie sur le compte. Sauvegarder depuis la session du compte, sans message `sqlitepreview_backup_online_unavailable`.
3. Revenir à l’invité, puis rouvrir le compte. Les anciennes données ne doivent pas réapparaître. Une référence conservée de l’écran précédent ne doit pas lire le propriétaire suivant.
4. Tuer l’application pendant qu’un compte est ouvert. Au redémarrage à froid, la reprise doit valider la copie du compte avec le propriétaire, l’espace et la génération du catalogue, avant l’admission. Une copie invitée placée sur le chemin du compte doit être refusée.
5. Interrompre une création, puis une déconnexion. La reprise utilise le même fichier canonique. Un fichier de compte incomplet et ses fichiers `-wal`, `-shm` et `-journal` peuvent être retirés après normalisation de l’URI Android ; le fichier invité reste en place.
6. Pendant une transition, une action métier est refusée. La session, le catalogue et l’ouverture interne du coordinateur aboutissent.
7. La synchronisation, Mes données cloud et Supabase restent fermés.

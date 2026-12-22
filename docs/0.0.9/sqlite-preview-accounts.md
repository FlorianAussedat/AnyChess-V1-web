# SQLite Essai — comptes locaux et isolation

Branche `cursor/sqlite-accounts-isolation-2544`. Base : `cursor/sqlite-backup-restore-2544` à `fa6e55c6348ccc3cab98223e069a5890e802fd1d`. Reprise depuis `566941282cccd79ba6aec5fc57a41df6a40f150f`. Aucune compilation APK. Aucune fusion. Aucune écriture Supabase de production. La synchronisation et les sauvegardes cloud restent fermées.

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

Une transition écrit d’abord une intention en conservant le propriétaire et l’époque courants. Elle avance ensuite l’époque de session, attend les opérations et les acquisitions en cours, ferme la base active, ouvre la base cible, publie le nouveau propriétaire, puis incrémente l’époque durable. Une opération SQLite capture le propriétaire et l’époque dès sa création. Une opération commencée sous A est refusée si B est devenu le propriétaire avant son exécution. Une acquisition commencée pour A n’installe pas son handle chez B.

Une interruption au démarrage reprend la cible si elle s’ouvre. Si la cible d’une connexion est illisible, la session revient au propriétaire précédent. Après une déconnexion engagée, si l’espace invité ne s’ouvre pas, la session passe à l’état `protected`. Elle ne rouvre pas le compte précédent. L’écran affiche la protection et attend une action explicite. Aucun fichier n’est supprimé. Aucun repli AsyncStorage.

Une création écrit un journal `account_creations`. Une reprise authentifie le même e-mail, conserve le même `owner_id`, et termine le fichier ou l’adoption sans créer un second compte.

L’adoption des données invitées est volontaire et limitée à la création. La copie laisse `sqlitepreview-guest.db` en place. Le compte adopté conserve l’identifiant d’espace invité pour que le contrôle des lignes reste vrai. L’isolation repose alors sur le fichier et sur le propriétaire, pas sur l’identifiant d’espace seul.

Chaque cache privé est lié à une époque de données. Un instantané chargé sous le propriétaire précédent n’est plus lisible après le changement, même si un vidage manuel a été omis. Après connexion, déconnexion ou changement de propriétaire, les caches sont aussi vidés et les écrans sont remontés. Cette relecture ne renvoie pas vers Mes sauvegardes. Une restauration conserve ce retour.

Avant de remplacer la base active, le retour arrière `.pre-restore` est validé. Une copie illisible ou d’une autre identité laisse la base active en place. Au démarrage, le journal de restauration du propriétaire de session est repris avant l’ouverture de sa base métier. La correction qui remet la base précédente lorsque la réouverture après restauration échoue reste en place.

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

## Tests reproductibles

```
cd artifacts/mobile
pnpm run test:sqlite-preview
pnpm exec tsc -p tsconfig.json --noEmit
```

`sqlitePreviewAccounts.test.ts` couvre la création, la connexion, la déconnexion, le passage entre deux comptes, la relecture après fermeture, l’usage hors réseau, l’adoption volontaire, l’interruption de connexion, de déconnexion et de changement de compte, le refus d’une restauration d’un autre propriétaire, et le refus d’une sauvegarde invitée sur un compte adopté qui a conservé l’identifiant d’espace invité.

`sqlitePreviewAccountIsolationHardening.test.ts` rejoue l’écriture retardée, le handle obsolète, la frontière des traductions, parties, préférences, statistiques et ouvertures, le refus d’un retour arrière invalide, la reprise d’une restauration interrompue dans un processus séparé, la reprise d’une création interrompue dans un processus séparé, l’état protégé après déconnexion, et les six refus de restauration étrangère.

Résultat de cette livraison : `pnpm run test:sqlite-preview` 122 réussites, code 0. `pnpm exec tsc -p tsconfig.json --noEmit` code 0. Ces preuves Node ne qualifient pas le Pixel.

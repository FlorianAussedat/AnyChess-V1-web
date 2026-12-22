# SQLite Essai — comptes locaux et isolation

Branche `cursor/sqlite-accounts-isolation-2544`. Base : `cursor/sqlite-backup-restore-2544` à `2bd57ad9ac90d6fb4d37dac23edd6657a706defa`. Aucune compilation APK. Aucune fusion. Aucune écriture Supabase de production. La synchronisation et les sauvegardes cloud restent fermées.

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

Une transition écrit d’abord une intention en conservant le propriétaire et l’époque courants. Elle ferme ensuite la base active, ouvre la base cible, publie le nouveau propriétaire, puis incrémente l’époque. Une interruption au démarrage reprend la cible si elle s’ouvre. Si la cible est illisible, la session revient au propriétaire précédent. Si les deux fichiers sont illisibles, le démarrage échoue. Aucun fichier n’est supprimé. Aucun repli AsyncStorage.

L’adoption des données invitées est volontaire et limitée à la création. La copie laisse `sqlitepreview-guest.db` en place. Le compte adopté conserve l’identifiant d’espace invité pour que le contrôle des lignes reste vrai. L’isolation repose alors sur le fichier et sur le propriétaire, pas sur l’identifiant d’espace seul.

Après connexion, déconnexion ou changement de propriétaire, les caches produit sont vidés et les écrans sont remontés. Cette relecture ne renvoie pas vers Mes sauvegardes. Une restauration conserve ce retour.

Une sauvegarde est publiée depuis la base du propriétaire admis. Une restauration dont le propriétaire du manifeste diffère de la session active est refusée avant le remplacement. Un compte adopté refuse aussi la sauvegarde invitée, même si l’identifiant d’espace est le même.

## Compatibilité future

La synchronisation multi-appareils et les sauvegardes cloud restent fermées. Un lot ultérieur pourra lier `owner` à l’identifiant Supabase sans changer le découpage des fichiers. Conditions à conserver :

- une sauvegarde cloud porte le propriétaire et l’identifiant d’espace, et n’est restaurable que dans le fichier de ce propriétaire ;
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
- Une création interrompue après l’enregistrement du compte et avant la publication de session laisse le compte inscrit. La connexion peut le rouvrir si le fichier existe. Aucun fichier n’est effacé pour compenser.
- Une session `transitioning` dont les deux fichiers sont illisibles reste en échec.
- Les tests Node ne prouvent pas le runtime Expo.

## Tests reproductibles

```
cd artifacts/mobile
pnpm run test:sqlite-preview
pnpm exec tsc -p tsconfig.json --noEmit
```

`sqlitePreviewAccounts.test.ts` couvre la création, la connexion, la déconnexion, le passage entre deux comptes, la relecture après fermeture, l’usage hors réseau, l’adoption volontaire, l’interruption de connexion, de déconnexion et de changement de compte, le refus d’une restauration d’un autre propriétaire, et le refus d’une sauvegarde invitée sur un compte adopté qui a conservé l’identifiant d’espace invité.

Résultat de cette livraison : `pnpm run test:sqlite-preview` 110 réussites, code 0. `pnpm exec tsc -p tsconfig.json --noEmit` code 0. Ces preuves Node ne qualifient pas le Pixel.

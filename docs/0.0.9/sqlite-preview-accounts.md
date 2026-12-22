# SQLite Essai — comptes locaux et isolation

Branche `cursor/sqlite-accounts-isolation-2544`. Base : `cursor/sqlite-backup-restore-2544`. Aucune compilation APK. Aucune fusion. Aucune écriture Supabase de production. La synchronisation et les sauvegardes cloud restent fermées.

## Audit

La PR #244 a fermé des fenêtres de remise inter-comptes sur le stockage historique, sans ouvrir SQLite. La PR #245 a créé l’espace invité `sqlitepreview-guest.db`, propriétaire `guest`. La PR #246 a posé `SessionAuthority` et un catalogue de session Node, sans coordinateur Android ni comptes.

Les écrans historiques `utilisateur`, `creer-compte` et `profil` existent toujours. SQLite Essai les avait fermés derrière `ClosedAccountScreen`. Le client Supabase reste non configuré sur cette variante : Metro retire les clés publiques, et `bindGuestProductStorage` refuse un client configuré.

## Architecture

Chaque propriétaire a son propre fichier SQLite.

- Invité : `sqlitepreview-guest.db`, inchangé depuis la vc7.
- Compte : `sqlitepreview-account-<owner>.db`.
- Session et comptes fictifs : `sqlitepreview-session.db`, distinct des bases métier.

Une transition écrit d’abord une intention, ferme la base active, ouvre la base du propriétaire suivant, puis publie la session. Une interruption reprend la cible si elle s’ouvre, sinon revient au propriétaire précédent. Aucun fichier n’est supprimé.

L’adoption des données invitées est volontaire, uniquement à la création, et copie le fichier invité. Le fichier invité reste en place.

Les sauvegardes invitées restent sous `backups/`. Les sauvegardes d’un compte vont sous `backups/accounts/<owner>/`. Une restauration dont le propriétaire diffère de la session active est refusée.

## Décisions

Les comptes de ce lot sont locaux et fictifs. Réactiver l’authentification Supabase historique contacterait le projet déjà configuré dans l’application, ce que ce lot n’autorise pas. Les écrans Essai réutilisent l’en-tête, les couleurs et le champ mot de passe historiques. Mes données, la communauté et la synchronisation restent fermées.

Le mot de passe local est salé puis haché en SHA-256. Ce n’est pas le stockage d’authentification distant. Un lot ultérieur pourra lier `owner` à l’identifiant Supabase sans fusionner les fichiers.

## Risques

- La reprise native et l’écran de compte ne sont pas encore qualifiés sur Pixel.
- Le hachage local ne remplace pas une authentification serveur.
- La copie d’adoption Android utilise `backupDatabaseAsync` et n’a pas encore de preuve appareil.
- Une session `transitioning` dont les deux fichiers sont illisibles reste en échec, sans repli AsyncStorage.

## Tests reproductibles

```
cd artifacts/mobile
pnpm run test:sqlite-preview
```

`sqlitePreviewAccounts.test.ts` couvre la création, la connexion, la déconnexion, le passage entre deux comptes, la relecture après fermeture, l’usage hors réseau, l’adoption volontaire, l’interruption de connexion, de déconnexion et de changement de compte, et le refus d’une restauration d’un autre propriétaire.

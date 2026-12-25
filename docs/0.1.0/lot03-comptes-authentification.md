# AnyChess 0.1.0 — Lot 03 : comptes et authentification réelle

Base : PR #261, HEAD `3875be98f476df7c7c4c9539c6cd21ab5ec59522`.

Ce lot réintègre l’authentification réelle sur AnyChess Preview et AnyChess Dev. Il ne compile aucune APK, ne fusionne rien, ne supprime aucun compte distant et n’applique aucune modification Supabase.

## Projet distant retenu

Le projet existant `zqfxnzwtptepulmgpxhb` (`AnyChess's Project`, `ap-south-1`) est réutilisé. Aucun projet n’a été créé.

Inventaire en lecture seule :

- Auth e-mail activée, inscription ouverte, `mailer_autoconfirm = false`.
- 4 comptes de test confirmés. Aucun n’a été supprimé.
- Table `public.user_documents` : RLS propriétaire, 0 ligne.
- Bucket `avatars` privé, politiques limitées à `{auth.uid()}/avatar.png`.
- Fonctions : `auth-confirm` v6, `delete-account` v1, `pgn-translate` v1.
- Un second projet, `ennjmfxmjqkxqmjazqqy`, n’a aucune fonction. Il n’est pas utilisé.

Le jeton de gestion local a été refusé (`HTTP 401`). Site URL et Redirect URLs n’ont donc pas été relues.

## Architecture

- Un même compte Supabase sert Preview (`com.anychess.next.preview`) et Dev (`com.anychess.next.dev`).
- Le propriétaire SQLite est `acct-` suivi de l’identifiant Supabase sans tirets.
- Les bases restent séparées par application et par propriétaire. L’invité garde `sqlitepreview-guest.db`.
- La session d’authentification est dans `sqlitepreview-session.db`, pas dans le fichier métier de l’espace courant.
- Parties, ouvertures, records et statistiques restent locaux. `cloudSyncDisabled` reste vrai.
- AsyncStorage natif n’est pas réintroduit comme stockage métier.
- Après une connexion déjà réussie, un redémarrage hors ligne rouvre le dernier propriétaire authentifié. Une session refusée par le serveur revient à l’invité. Une déconnexion revient à l’invité et conserve le fichier du compte.

Les écrans historiques Utilisateur et Créer un compte remplacent l’écran de comptes fictifs locaux.

## Modifications distantes nécessaires, non appliquées

À autoriser avant tout parcours e-mail réel :

1. Ajouter aux Redirect URLs la page `https://sparkly-paprenjak-65f499.netlify.app/auth/confirm` avec `client=preview|dev` et `lang=fr|en`.
2. Redéployer cette page Netlify. La page en ligne ouvre encore `com.anychess.app` et `com.anychess.standalone`. Le dépôt ouvre déjà `com.anychess.next.preview` et `com.anychess.next.dev`.
3. Redéployer `auth-confirm` pour que le repli texte suive les mêmes paquets. La fonction en ligne redirige déjà vers Netlify.

Aucune de ces étapes n’a été exécutée.

## Contrats des lots suivants

Lot 04, sauvegarde cloud : l’identité distante est `auth.uid()`. Une sauvegarde appartient à un seul compte. La restauration choisit explicitement l’application et le propriétaire local. Elle ne fusionne pas Preview et Dev.

Lot 05, synchronisation : le même `auth.uid()` est la clé commune. Chaque appareil et chaque application garde sa base locale jusqu’à une synchronisation explicite. Aucun second compte n’est créé pour Dev.

Ces deux lots ne sont pas implémentés ici.

## Vérifications exécutées

- `tsc -p tsconfig.json --noEmit` : succès.
- `sqlitePreviewRemoteAuth`, `previewAuth`, `authFlow`, `devDeepLink`, `sqlitePreviewS0`, `sqlitePreviewGraph`, `androidVariants`, `previewVariant`, `check-android-pipeline`, `check-preview-build --local` : succès.
- Suite Metro SQLite : 7 tests, succès.
- `tsc -p tsconfig.tests.json` reste bloqué par les erreurs déjà présentes dans `navigation.test.tsx`.
- `test:sqlite-preview` conserve 5 échecs déjà présents sur `3875be98` : couverture du store privé, contrat structurel, et 3 timeouts de file vc6.

## Recette Pixel, après Metro ou nouvelle APK

Dev peut charger le JavaScript par Metro. Preview installée ne change qu’avec une nouvelle APK. Les liens e-mail ne peuvent pas revenir dans les bons paquets tant que la page Netlify n’est pas redéployée.

1. Icône à froid, avec et sans réseau : menu principal.
2. Invité : jouer une partie, puis créer un compte fictif de recette.
3. Confirmer l’e-mail, se connecter, vérifier que la bibliothèque invitée n’apparaît pas dans le compte.
4. Redémarrer hors ligne : le compte et ses données locales restent visibles.
5. Déconnexion : l’invité revient, les données du compte restent après reconnexion.
6. Second compte : aucune donnée du premier.
7. Même compte dans Dev et Preview, fichiers locaux distincts.
8. Mot de passe oublié, puis suppression avec confirmation. Ne supprimer aucun compte de test préexistant.

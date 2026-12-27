# AnyChess 0.1.0 — Lot 04 : sauvegarde cloud SQLite

Base : PR #262, branche `cursor/anychess-010-lot03-auth-ef01`, tête `f24df6b30ac6aa8d61107d3e3c8a9bc6ec7b33cd`.
La recette Pixel du lot 03 reste attachée au SHA `5dcb901468549bb5cb1e2a4db66651872a9317ad`.

Ce lot ajoute une copie cloud explicite de la base SQLite du compte connecté. Il ne réintroduit pas AsyncStorage. Il n’ouvre pas la synchronisation métier. Preview et Dev gardent des sauvegardes séparées.

## Contrat

- L’identité distante est `auth.uid()`.
- Le propriétaire local est `acct-` suivi de cet identifiant sans tirets.
- Une sauvegarde porte l’application (`preview` ou `dev`), le propriétaire, l’identifiant d’espace, la génération, la taille et l’empreinte SHA-256.
- La restauration refuse un autre compte, une autre application, une génération différente, ou une empreinte qui ne correspond pas.
- Après réinstallation, l’identifiant d’espace local peut différer. La restauration accepte alors l’espace de la sauvegarde, uniquement pour le même propriétaire et la même application.
- Avant le remplacement, une sauvegarde locale de génération est créée. L’ancien fichier reste à côté de la base jusqu’à vérification.
- Une copie identique n’est pas réécrite. Un objet déjà présent n’est pas écrasé.
- Une interruption d’envoi reprend le même objet au prochain essai, après contrôle de l’empreinte.
- Une interruption de restauration remet le fichier précédent. La base active n’est pas supprimée avant que cette copie soit revenue et vérifiée.
- Si la remise en place échoue, le journal reste en place et l’application ne rouvre pas une base de remplacement.
- Une restauration suivante conserve la copie locale précédente sous `.cloud-pre-restore.retained`.

## Distant

Projet `zqfxnzwtptepulmgpxhb`.

- Table `public.sqlite_cloud_backups`, RLS, lecture et insertion du seul `auth.uid()`.
- Bucket privé `sqlite-cloud-backups`, 32 Mio, chemin `{auth.uid()}/{app}/{id}.db`.
- Aucune politique de mise à jour ni de suppression.

## Écran

Mes sauvegardes propose la copie cloud lorsque le compte est connecté. L’invité reste limité aux sauvegardes locales. Un échec cloud s’affiche dans le bloc Sauvegarde cloud, avec l’étape, le code technique et l’heure. Le diagnostic se copie sans jeton ni mot de passe. Réessayer est proposé lorsque l’échec peut être temporaire.

## Échec de la Preview vc1

La recette Pixel du 26 décembre 2026 a créé une sauvegarde locale valide à 13h02, heure de Sydney. La consultation et la création cloud ont échoué sans aucun appel `/rest/v1` ni `/storage/v1`. La table et le bucket sont restés vides. Dans l’APK vc1, `sqliteCloudAppIdFromEnv` lisait `process.env` par un objet dynamique. La transformation de production n’inline pas cette lecture, donc l’application Preview levait `sqlite_cloud_backup_app_unknown` avant la préparation de l’archive. La vc2 lit `process.env.EXPO_PUBLIC_ANYCHESS_VARIANT` et `process.env.EXPO_PUBLIC_APP_CLIENT` de façon statique.

## Vérifications avant vc3

- Tests Lot 04 : 13 succès, dont la reprise après mort de processus, la conservation de l’originale si la remise en place échoue, et le refus de rouvrir une base de remplacement.
- Tests Lot 03 relancés : 49 succès.
- `tsc -p tsconfig.json --noEmit` et `tsc -p tsconfig.tests.json --noEmit` dans `artifacts/mobile` : succès.
- Suite SQLite Node : 224 succès. Les 5 échecs déjà documentés auparavant n’ont pas été reproduits dans ce passage.
- Tests Metro SQLite : 8 succès.
- `pnpm test` : 3223 succès et 2 échecs hors lot, reproduits ensuite isolément. `openingStatsPr05Validation` dépasse `r10.writeMs < 15_000`. `postGameGrade.engine` reprend avec `engine-no-mate`. Ces deux tests ne sont pas modifiés.
- `pnpm typecheck` à la racine reste arrêté par les erreurs `TS5097` de `artifacts/api-server`. `artifacts/mockup-sandbox` garde 2 erreurs `TS2322`. Hors lot 04.

Le détail des défauts est dans `docs/0.1.0/lot04-fiabilisation.md`. Preview passe à versionCode `3` pour s’installer par-dessus la vc2.

APK construite depuis `38c6a26c6cd786a5eb0fb9dbd5bfa6e181c26ee7`. SHA-256 : `3b205d34b33f664052e8e7e073331eacdd58058fd6aede71194b83c4fbabd697`. Certificat inchangé. Recette : `docs/0.1.0/lot04-recette-pixel.md`.

La PR du lot 03 reste ouverte. Aucune fusion. Lot 04 reste NO-GO tant que la recette Pixel vc3 n’est pas réussie.

## Recette Pixel vc3

La consultation cloud a échoué avec un jeton expiré. Auth répondait `403 bad_jwt`, et l’application ne renouvelait la session que sur `401`. Après reconnexion, la création s’arrêtait avant l’envoi Storage. React Native 0.81.5 refuse un Blob construit depuis un `Uint8Array`. Les deux échecs affichaient `sqlite_cloud_backup_unavailable`.

## Preview vc4

Preview passe à versionCode `4` pour s’installer par-dessus la vc3. La session expirée est renouvelée une fois. L’envoi utilise un `ArrayBuffer`. Le diagnostic conserve l’étape réelle.

APK construite depuis `b57fa67da16103bb3322e48b88751f72b1d9a822`. SHA-256 : `a0421f40a4d4c508c86f6939435b0dbf671655f199d2b2d578bc8f36587749ba`. Certificat inchangé. Recette : `docs/0.1.0/lot04-recette-pixel.md`.

Lot 04 reste NO-GO tant que la recette Pixel vc4 n’est pas réussie.

## Preview vc5

La recette Pixel vc4 a validé 18 tests. Trois tests ont échoué : l’interruption réseau pendant une restauration, et la détection de deux sauvegardes cloud sans modification utile. Cinq tests n’ont pas été réalisés.

Preview passe à versionCode `5` pour s’installer par-dessus la vc4. Le SHA-256 du fichier reste le contrôle d’intégrité du transfert. Une seconde empreinte, logique et versionnée, compare les données restaurables. Si elles n’ont pas changé, le message est « Une sauvegarde identique existe déjà. » et la liste ne change pas. Une sauvegarde vc4 sans cette empreinte est téléchargée et comparée avant d’être considérée comme identique. En cas de doute, une nouvelle copie est créée. Aucune sauvegarde existante n’est supprimée. Aucune migration Supabase n’est appliquée.

Le téléchargement d’une restauration refuse une réponse incomplète et réessaie une réponse `304`. Le fichier candidat est validé avant la fermeture de la base active. Un journal local borné conserve la dernière étape d’une opération cloud. Une opération non terminée n’est pas présentée comme un crash confirmé.

APK construite depuis `1b35f08f217795f6c2ed7ce8223f5a05e55d9e89`. SHA-256 : `b3dedcb1aa1933d2b9ce50ac603d25fd7cf56d2cfdbac753beba5152a68cbc9e`. Certificat inchangé. Recette : `docs/0.1.0/lot04-recette-pixel.md`.

Lot 04 reste NO-GO tant que la recette Pixel vc5 n’est pas réussie.

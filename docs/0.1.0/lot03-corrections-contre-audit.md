# AnyChess 0.1.0 — Lot 03 : corrections après contre-audit

SHA de départ : `d3cf92994e6a3742d2a773cdef8091b539b0c977`.
PR : #262.

L’architecture du lot 03 est conservée. Aucune refonte SQLite, aucune APK, aucune fusion, aucune activation de la synchronisation métier. Dev reste testable par Metro.

## Anomalies reproduites sur le SHA de départ

Les trois cas de `sqlitePreviewLot03Corrections` ont échoué sur `d3cf9299` :

1. Réouverture d’une base de compte existante après une erreur temporaire : l’ouverture n’était pas rejetée, le fichier était recréé.
2. Retour du réseau ou du premier plan : la session n’était pas revalidée.
3. Nom d’inscription : après le changement d’espace invité, le profil du compte restait vide.

## Corrections

### Données locales

Une base déjà présente n’est plus supprimée ni recréée lorsqu’une ouverture, une lecture ou une validation échoue. Le journal `remote_account_files` distingue une création `creating` d’un espace `ready`. Le nettoyage automatique ne s’applique qu’à une création formellement incomplète. Un fichier `ready` absent n’est pas recréé en silence. Le WAL d’une base confirmée est conservé. Une reprise ultérieure rouvre les données déjà confirmées.

### Authentification

La revalidation de session est séparée de la synchronisation métier. Elle a lieu au démarrage, au retour du réseau et au retour au premier plan. Les verdicts distinguent l’absence de connexion, une panne temporaire, une session renouvelée, un refus définitif et un compte distant supprimé. Les renouvellements concurrents restent sérialisés. Une déconnexion automatique conserve les fichiers métier locaux. `cloudSyncDisabled` reste vrai.

### Profil d’inscription

Le nom et l’avatar choisis à l’inscription sont conservés dans la base de session, liés à l’identité distante. Ils s’appliquent seulement à cette identité, y compris si la confirmation e-mail arrive plus tard. Aucune donnée métier de l’invité n’est transférée. Le nom est aussi écrit dans les métadonnées du compte distant, et l’avatar distant peut être relu, pour que Dev et Preview partagent le profil commun.

## Vérifications

- Reproduction sur `d3cf9299` : 3 échecs, 1 succès déjà isolé (invité, A, B, A).
- Après correction : `sqlitePreviewLot03Corrections` 9/9.
- Suites rejouées : `sqlitePreviewRemoteAuth`, `authReliability`, `previewAuth`, `authFlow`, isolation des comptes, `accountLifecycle`, `deleteFunction`, `devDeepLink`, `sqlitePreviewS0`, `sqlitePreviewGraph`, variantes Android, `check-android-pipeline`, `check-preview-build --local`.
- `tsc -p tsconfig.json --noEmit` : succès.
- `tsc -p tsconfig.tests.json` reste bloqué par `navigation.test.tsx`, déjà présent.
- `test:sqlite-preview` : 176 succès, 5 échecs déjà présents avant cette correction (couverture du store privé, contrat structurel, 3 timeouts de file vc6).

## Configuration distante, lecture seule

Aucune modification distante n’a été appliquée. Le projet `zqfxnzwtptepulmgpxhb`, les tables, les politiques RLS, la Site URL et le bucket privé `avatars` sont inchangés. Aucun compte n’a été supprimé.

Les quatre Redirect URLs à vérifier, puis à ajouter seulement après autorisation :

- `https://sparkly-paprenjak-65f499.netlify.app/auth/confirm?client=preview&lang=fr`
- `https://sparkly-paprenjak-65f499.netlify.app/auth/confirm?client=preview&lang=en`
- `https://sparkly-paprenjak-65f499.netlify.app/auth/confirm?client=dev&lang=fr`
- `https://sparkly-paprenjak-65f499.netlify.app/auth/confirm?client=dev&lang=en`

La lecture Management API a de nouveau répondu `HTTP 401`. La Site URL et la liste actuelle des Redirect URLs n’ont donc pas été relues.

La page en ligne `https://sparkly-paprenjak-65f499.netlify.app/auth/confirm/` contient encore `com.anychess.app` et `com.anychess.standalone`, et ne contient pas `com.anychess.next.preview` ni `com.anychess.next.dev`. Le fichier du dépôt `site/auth/confirm.html` ouvre déjà les paquets 0.1.0. La mise à jour Netlify attend l’autorisation.

### Retour arrière, après une intervention autorisée

1. Redirect URLs : retirer uniquement les quatre URL ajoutées, puis rétablir la liste notée avant la modification. Ne pas changer la Site URL.
2. Netlify : republier le déploiement précédent depuis l’historique Netlify du site `sparkly-paprenjak-65f499`.
3. Ne pas supprimer de compte, ne pas recréer le projet, ne pas modifier les tables, les politiques RLS ni le bucket `avatars`.

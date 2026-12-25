# AnyChess 0.1.0 — Lot 03 : session, profil et indicateur local

SHA de départ : `ac82eb80219020a01b69a1b0719210465fe4138e`.
PR : #262.
Le SHA de cette révision est le commit qui contient ce rapport.

Lecture seule côté distant. Aucun compte n’a été créé, confirmé ou modifié à la main. La synchronisation métier reste désactivée. L’isolation des comptes, déjà validée sur le Pixel, n’a pas été ré-auditée.

Les heures ci-dessous sont celles de Sydney (UTC+11), le 26 décembre 2026.

## Périmètre

Quatre points demandés après la recette Pixel :

1. Deux déconnexions inattendues après connexion.
2. Le message « La sauvegarde sur cet appareil a échoué. ».
3. Le délai d’affichage du pseudo et de l’avatar.
4. L’indicateur d’enregistrement local SQLite et de synchronisation distante.

Pour `beloeuvre.marie@gmail.com`, l’absence actuelle d’un pseudo « Marie » n’est pas traitée comme une perte de données démontrée. À 08:27:15, les métadonnées distantes portent le pseudo `MARIEE`, la mascotte `visualisation-knight-binoculars`, et `hasAvatar` faux. Cette valeur a été écrite pendant la session ouverte à 08:25:28.

## Déconnexions

Les journaux Auth montrent des connexions réussies, puis des `POST /auth/v1/logout` émis par l’application. Aucun rafraîchissement de jeton n’apparaît dans cette fenêtre. Les lectures `GET /auth/v1/user` de ces sessions ont répondu 200.

| Heure | Compte | Événement |
| --- | --- | --- |
| 08:10:14 | `florianaussedat@gmail.com` | connexion, puis déconnexion à 08:10:57 |
| 08:11:19 | `florianaussedat@gmail.com` | connexion, puis déconnexion à 08:12:08 |
| 08:14:53 | `beloeuvre.marie@gmail.com` | connexion, cinq lectures de session ou de profil, déconnexion à 08:14:58 |
| 08:15:12 | `beloeuvre.marie@gmail.com` | connexion, session encore ouverte pendant les lectures d’avatar, déconnexion à 08:19:52 |
| 08:25:28 | `beloeuvre.marie@gmail.com` | connexion, écritures de profil, déconnexion à 08:27:21 |

La déconnexion de 08:14:58 est la seule qui suit une connexion réussie en cinq secondes, alors que les lectures de profil avaient déjà réussi. L’admission locale avait donc déjà laissé passer les lectures authentifiées. Ce n’est pas le chemin qui déconnecte quand l’ouverture du fichier SQLite échoue, car ce chemin s’arrête avant ces lectures.

Les journaux ne nomment pas l’appel qui a demandé la déconnexion. Les chemins du code qui appellent `POST /logout` sont la déconnexion explicite, l’échec d’admission, une connexion réussie abandonnée avant l’admission, et la revalidation qui conclut `refused`, `gone` ou `absent`. Une revalidation après des lectures 200 ne correspond pas à ces trois verdicts. Les déconnexions de Florian à 08:10:57 et 08:12:08 restent dans la recette d’isolation déjà validée. La déconnexion de Marie à 08:19:52 arrive après plusieurs minutes d’écran connecté. Aucune de ces deux dernières n’est attribuée ici à une déconnexion automatique.

Après le message de 08:26, deux autres sessions courtes ont encore été fermées par l’application : Florian, connexion à 08:27:38 et déconnexion à 08:29:34 ; Marie, connexion à 08:35:17, lectures de profil jusqu’à 08:35:23, déconnexion à 08:35:37. Ces deux fermetures répètent le même type d’événement. Elles ne nomment toujours pas l’appel.

Aucune correction de déconnexion n’a été ajoutée : la cause de ces appels n’est pas démontrée. Le test `sqlitePreviewLot03SessionHold` vérifie qu’une connexion réussie reste ouverte après le chargement du profil et après le retour au premier plan.

## « La sauvegarde sur cet appareil a échoué. »

Ce texte est `cloud.localSaveFailed`. Les journaux du matin ne contiennent pas le message affiché sur le Pixel. Ils ne permettent donc pas de désigner l’occurrence vue pendant la recette.

Les chemins qui produisent encore ce texte sont :

- l’échec d’écriture de la session après une réponse d’authentification ;
- l’échec d’admission du propriétaire SQLite, qui déconnecte ensuite ;
- une exception pendant la préparation de la connexion, convertie en `local_save_failed` ;
- l’échec de lecture ou d’écriture de l’adresse mémorisée, et l’échec d’import invité, qui réutilisent la même phrase.

L’ancien arrêt `library_schema_invalid`, avant l’appel d’authentification, ne correspond plus au code actuel de connexion SQLite. La connexion de Marie à 08:14:53 a été suivie de lectures authentifiées, donc l’admission de cette tentative-là avait réussi.

Le test de maintien de session vérifie aussi qu’un échec d’enregistrement local peut être signalé alors que le compte reste connecté, sans présenter cet échec comme une synchronisation distante.

## Pseudo et avatar

L’écran profil affichait le pseudo dès que la session était prête, sans attendre `useUserProfile().ready`. Tant que le stockage local du propriétaire n’était pas relu, la ligne pouvait rester vide, puis afficher le pseudo. Ce délai n’est pas une preuve que le pseudo distant a disparu.

L’avatar distant de Marie a été demandé alors que `hasAvatar` est faux et qu’une mascotte est enregistrée. Le stockage a répondu 400 pour l’objet absent, à 08:18:41, 08:18:48, 08:19:46, 08:25:32, 08:25:34 et 08:25:52. L’écran lançait ce téléchargement dès que le cache local indiquait une photo, même lorsqu’une mascotte devait être affichée.

L’écran attend maintenant la fin du chargement local et du chargement distant du profil avant d’afficher un pseudo vide. Il ne télécharge pas la photo tant qu’une mascotte est choisie, ou tant que `hasAvatar` n’est pas vrai.

## Indicateur

Quand la synchronisation métier est désactivée, le bloc de sauvegarde était masqué. Après connexion, l’écran compte distingue maintenant :

- le chargement du profil ;
- l’enregistrement local en cours, réussi ou échoué ;
- la synchronisation distante désactivée.

Aucune synchronisation distante supplémentaire n’a été ajoutée.

## Validation

- `pnpm test` : 3225 succès.
- `tsc -p tsconfig.json --noEmit` : succès.
- Première moitié de `test:sqlite-preview` : 206 succès et 5 échecs. Les 5 échecs observés sont la couverture des consommateurs privés, le contrat structurel, et trois délais de la file vc6, déjà relevés sur le SHA précédent.
- Tests Metro SQLite : 8 succès.
- `sqlitePreviewLot03SessionHold` : la session reste ouverte après le profil et le retour au premier plan ; un échec local reste distinct de la synchronisation distante.
- `signInForm` : après connexion, l’enregistrement local réussi est affiché à côté de la ligne de sauvegarde.

Lot 03 reste NO-GO jusqu’à la validation Pixel de ces quatre points.

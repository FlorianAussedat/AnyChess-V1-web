# AnyChess 0.1.0 — Lot 03 : derniers retours de recette Pixel

SHA testé : `3f76a10fca701bea879759c3d73fafaa4d222add`.
PR : #262.
Appareil : Pixel 8 Pro.
Le SHA de cette correction est le commit qui contient ce rapport.

Lecture seule côté distant. Aucun modèle, SMTP, compte ou objet avatar n’a été modifié ou supprimé. La synchronisation métier reste désactivée. Les fondations SQLite déjà validées n’ont pas été rouvertes.

## P1 — Absence d’e-mail de confirmation

Les heures ci-dessous sont celles de Sydney (UTC+11).

### Parcours observé

1. 13h13 : `POST /auth/v1/signup` depuis le Pixel (`okhttp/4.12.0`) crée l’identité `6c65fb0c-a588-4ee9-8e41-2653c95b83ba` pour `marie.beloeuvre@gmail.com`. GoTrue enregistre `user_confirmation_requested`. HTTP 200 en environ 1,57 s. `confirmation_sent_at` est posé à 13h13:50. `email_confirmed_at` reste vide.
2. 13h14, 13h31 et 13h54 : la même requête sur `beloeuvre.marie@gmail.com`, déjà confirmée depuis octobre, reçoit HTTP 200 avec `user_repeated_signup`. Aucun nouvel utilisateur n’est créé. Ces réponses durent environ 30 à 185 ms.
3. 13h15 et 13h56 : `POST /auth/v1/resend` répond HTTP 200 en environ 40 à 64 ms. `confirmation_sent_at` des comptes non confirmés ne change pas. Ces renvois suivent une inscription répétée sur l’adresse déjà confirmée. Une réponse 200 n’est donc pas une preuve d’envoi.
4. 13h57 : `POST /auth/v1/signup` crée `7dce6151-d56b-4494-829d-6f8f09a24fa6` pour `marie.beloeuvre@hotmail.fr`. `user_confirmation_requested`, HTTP 200 en environ 1,02 s, `confirmation_sent_at` à 13h57:39, compte toujours non confirmé.
5. Aucun `GET /auth/v1/verify` de type confirmation n’apparaît dans la fenêtre. Les deux ouvertures de 13h33 concernent la récupération déjà diagnostiquée : la première consomme le jeton, la seconde échoue parce que ce jeton a déjà été utilisé.
6. Aucune réponse HTTP 429. Aucune erreur Postgres. Les journaux Auth accessibles ne contiennent aucune ligne d’erreur d’envoi, SMTP ou mailer.

Chaque adresse n’a qu’une identité e-mail. Aucune ligne utilisateur en double.

### Ce qui est établi, et ce qui ne l’est pas

La requête d’inscription a bien été émise. Supabase a répondu. Pour les deux nouvelles adresses, l’identité distante existe et GoTrue a enregistré une demande de confirmation. Cela prouve que le serveur a accepté la demande. Cela ne prouve pas que le message a atteint la boîte.

La durée d’environ une seconde, contre quelques dizaines de millisecondes pour une inscription répétée, est compatible avec un aller-retour vers le service d’envoi que GoTrue a traité comme un succès. Ce n’est pas une preuve de distribution.

Le même jour, l’e-mail de récupération demandé à 13h32 a bien été ouvert. L’envoi sortant peut donc fonctionner pour une autre adresse et un autre modèle. Cela ne prouve pas la distribution des deux confirmations.

L’API de gestion a de nouveau répondu HTTP 401 (`Invalid access token`). La configuration SMTP en ligne, les restrictions du projet, le modèle « Confirm signup » actuellement publié et les journaux de distribution Brevo n’ont pas pu être relus. Le dépôt documente un SMTP Brevo déjà configuré dans le tableau de bord, et conserve une copie du modèle de confirmation. Cette copie n’est pas la preuve de ce qui est en ligne aujourd’hui.

Conclusion : l’absence d’e-mail reçu n’est pas expliquée par un échec de la requête, par un refus HTTP, par une limite de débit visible, ni par une identité non créée. La cause restante est après l’acceptation GoTrue : distribution, filtrage, ou modèle réellement publié. Elle ne peut pas être tranchée sans les journaux de distribution et la configuration en ligne.

### Intervention distante proposée, non exécutée

Aucune modification n’est faite sans autorisation. La lecture suivante suffirait pour terminer le diagnostic, sans rien changer :

1. Dans le tableau de bord du projet `zqfxnzwtptepulmgpxhb`, relire Authentication → Emails → Confirm signup, et Authentication → SMTP.
2. Dans Brevo, relire les journaux transactionnels pour `marie.beloeuvre@gmail.com` vers 13h13 et `marie.beloeuvre@hotmail.fr` vers 13h57, y compris indésirables, rejet et bounce.

Si cette lecture montre un modèle vide, un expéditeur refusé ou un bounce, la correction exacte sera présentée avant toute écriture. Les deux comptes non confirmés restent en place.

Le texte affiché après une inscription acceptée ne dit plus qu’un e-mail a été envoyé. Il dit que la demande a été enregistrée, et invite à ouvrir le message s’il arrive, sinon à vérifier les indésirables ou à le renvoyer.

## P1 — Inscription avec une adresse déjà utilisée

GoTrue n’a créé aucun second compte lors des inscriptions répétées. Le client classe déjà une réponse sans identité comme ambiguë, et une erreur explicite comme adresse déjà prise.

L’écran d’inscription propose désormais :

- un seul accès à la connexion, « J’ai déjà un compte — Se connecter » ;
- après une confirmation en attente, le renvoi de l’e-mail, sans récupération de mot de passe ;
- lorsque l’adresse peut déjà être utilisée, ou lorsqu’elle est explicitement déjà prise, la connexion et un bouton explicite pour demander un e-mail de nouveau mot de passe.

La récupération n’est jamais déclenchée par l’inscription elle-même. Le texte ambigu ne révèle pas si un compte confirmé existe. Il indique seulement que l’adresse peut déjà être utilisée et qu’aucun compte supplémentaire n’est créé.

## P2 — Rafraîchissement du profil

La mascotte et la photo étaient bien enregistrées : elles réapparaissaient après redémarrage. L’écran ne se mettait pas à jour tout de suite.

Sur SQLite, l’écran et le moteur écrivent via le stockage produit. Le `ProfileStore` vivant est lié au stockage de la session propriétaire. `usesStorage` exigeait la même référence d’objet. L’écriture disque avait lieu, mais la mise à jour en mémoire du store et le rechargement `mirrorProfile` étaient ignorés. Le pseudo, lui, passe par `updateProfile` et se rafraîchissait déjà.

`usesStorage` reconnaît maintenant le stockage produit et le stockage de session lorsqu’une session propriétaire est active. La publication durable, le journal et les garanties déjà validées restent en place.

L’écran Utilisateur lit aussi la mascotte directement depuis le profil courant, sans attendre un import asynchrone. Après une photo, il relit le cache local pour l’afficher sans redémarrage.

## P2 — Dimensions des avatars

Les illustrations existantes sont conservées. Les mascottes de mode sont des PNG portrait dont le dessin opaque n’occupe qu’une partie du canevas, souvent décentrée. Les mascottes DJ et de difficulté remplissent davantage un canevas carré. L’ancien facteur d’échelle ne concernait que le sélecteur, et seulement certaines mascottes.

Chaque mascotte est maintenant placée d’après les limites opaques mesurées sur le PNG source. Le dessin est centré dans le carré, sans déformation. La plus grande dimension opaque occupe 90 % du carré. Les marges transparentes peuvent être coupées. Le même placement s’applique à l’avatar du profil et au sélecteur.

## P3 — Interface

Le diagnostic de stockage n’apparaît plus sur la page Utilisateur. Il reste dans Paramètres, en lecture seule, avec le même écran.

L’écran d’inscription ne montre plus à la fois « Se connecter » et « J’ai déjà un compte — Se connecter ».

## Vérifications

- `sqlitePreviewLot03AvatarRefresh` : une mascotte puis une photo choisies via le stockage produit apparaissent immédiatement dans le store de session, avec notification d’abonnement.
- Écran profil : la mascotte s’affiche dès que le store est à jour.
- Catalogue des mascottes : centrage et occupation du carré pour les 11 illustrations, aux tailles 72 et 88.
- `signupClassification`, `accountLifecycle`, diagnostic de stockage, couverture i18n, `avatarCommit`, `AvatarField`.
- `tsc -p tsconfig.json --noEmit`.
- Suite mobile `pnpm test` : 3222 succès.
- Suite Metro SQLite : 8 succès, dont le nouveau test de rafraîchissement.
- Première moitié de `test:sqlite-preview` : les échecs de couverture des consommateurs, du contrat structurel et de la file vc6 se reproduisent aussi sur `3f76a10f`. Une assertion de délai de reprise a échoué une fois à 1999 ms, puis a réussi au second passage.

Aucune donnée ni aucun compte n’a été supprimé. Aucune fusion, aucune APK, aucune modification distante.

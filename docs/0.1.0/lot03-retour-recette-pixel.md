# AnyChess 0.1.0 — Lot 03 : retour de recette Pixel

SHA testé : `f17762a3c33b920fbb1727995460ac79a0fb3aba`.
PR : #262.
Appareil : Pixel 8 Pro.
Le SHA de cette correction est le commit qui contient ce rapport.

## Observation complémentaire

Après déconnexion et reconnexion à 13h37, heure de Sydney, la mascotte précédemment choisie s’affiche. Le pseudo et les répertoires sont conservés. Les métadonnées Auth du compte historique portent encore cette mascotte, avec `hasAvatar` à faux. La persistance du choix a donc fonctionné. Le défaut constaté juste après la sélection concerne le rafraîchissement immédiat, pendant qu’une autre opération de compte était en cours.

## Anomalie 1 — mascotte

### Ce qui a été vérifié

- Publication distante : les écritures `PUT /auth/v1/user` du parcours photo puis mascotte ont réussi. Aucune suppression du compte n’a eu lieu.
- Métadonnées : après la recette, le compte historique a toujours la mascotte choisie et `hasAvatar` faux.
- Ancienne photo : l’objet `avatar.png` est toujours présent. Aucun `DELETE` n’apparaît dans la fenêtre de recette. Le client a continué à lire cet objet, y compris à la reconnexion de 13h37, alors que la mascotte s’affichait.
- Cache et rendu : l’écran masque la photo dès qu’une mascotte est enregistrée, et n’affiche les initiales que si ni la photo ni la mascotte ne sont prêtes.

La photo résiduelle n’explique donc pas, à elle seule, la disparition durable de la mascotte. À la reconnexion, le même objet photo a été relu et la mascotte s’est affichée.

### Cause

`settleAccountLifecycle` lit l’intention d’avatar en attente, puis appelle `flushPendingAvatar`. Si une mascotte est enregistrée entre ces deux lectures, le flush applique bien la mascotte et retire l’intention. La publication qui suit utilise pourtant l’instantané pris avant le flush. Cet instantané ne contient pas la mascotte. Le code traite alors le résultat `uploaded` comme une photo et publie `mascotId: null` avec `hasAvatar: true`.

Cette publication concurrente réécrit le profil local juste après la sélection. L’écran n’a plus de mascotte à afficher et montre les initiales. Si le cache ou l’objet distant de l’ancienne photo est relu ensuite, cette photo peut réapparaître, puisque la mascotte a été effacée.

La reproduction automatisée de cet entrelacement, sur le code de `f17762a3`, a donné : mascotte locale nulle, `hasAvatar` vrai, et une écriture distante `mascotId: null`.

La reconnexion relit les métadonnées Auth. Si une publication ultérieure de la sélection a rétabli la mascotte, ou si la dernière écriture distante conservée est celle de la mascotte, l’hydratation la réaffiche. C’est cohérent avec l’observation de 13h37 et avec l’état distant actuel.

### Correction

La publication qui suit le flush utilise l’intention réellement appliquée par ce flush. Une mascotte choisie pendant le règlement du compte reste publiée comme mascotte.

L’hydratation ne télécharge plus la photo résiduelle lorsque la mascotte, ou une absence explicite d’avatar, est le choix enregistré et que `hasAvatar` n’est pas vrai. Le mécanisme de publication durable, le journal SQLite et les tests déjà validés restent en place. L’objet photo distant n’a pas été supprimé.

## Anomalie 2 — e-mail reçu après l’inscription

Lecture seule. Aucun modèle distant n’a été modifié. L’API de gestion a répondu HTTP 401, donc les modèles actuellement en ligne n’ont pas pu être relus.

### Parcours réellement observé

1. 13h13, heure de Sydney : `POST /auth/v1/signup` crée un compte non confirmé et déclenche `user_confirmation_requested`. C’est le parcours de confirmation attendu.
2. 13h31 : un nouvel essai d’inscription, sur une adresse déjà confirmée depuis octobre, reçoit HTTP 200 avec `user_repeated_signup`. Aucun compte n’est créé et aucun e-mail de confirmation n’est demandé.
3. 13h32 : le client Android appelle `POST /auth/v1/recover`. GoTrue enregistre `user_recovery_requested`.
4. Le lien ouvert ensuite est de type `recovery`. La seconde ouverture échoue parce que le jeton à usage unique a déjà été consommé.

L’inscription elle-même n’a pas envoyé l’e-mail de réinitialisation. Cet e-mail vient de la demande de récupération émise 46 secondes après l’inscription répétée. Le bouton « Mot de passe oublié » est proposé sur l’écran d’inscription dès qu’un avis s’affiche. Le texte de réponse ambiguë recommandait aussi ce bouton. Le journal prouve l’appel `/recover` depuis le client Android. Il ne prouve pas quel libellé a été touché.

Le parcours attendu reste : confirmation de l’adresse, puis connexion avec le mot de passe choisi à l’inscription.

### Correction locale

Après un avis d’inscription envoyée ou ambiguë, l’écran ne propose plus la récupération de mot de passe. Le texte ambigu demande de se connecter avec le mot de passe du compte existant. La récupération reste disponible depuis la connexion, et sur l’inscription seulement lorsque l’adresse est explicitement déjà prise.

Les sujets versionnés dans le dépôt sont « Confirme ton adresse e-mail — AnyChess » et « Réinitialise ton mot de passe — AnyChess ». Le titre cité pendant la recette, « Choisis un nouveau mot de passe », n’est pas celui du dépôt. Comme le lien généré est de type `recovery`, une correction distante des modèles n’est pas nécessaire pour expliquer cet e-mail. Aucune modification distante n’a été faite.

Si le modèle « Reset password » en ligne doit reprendre le sujet et le texte du dépôt, la correction proposée est de publier `supabase/templates/recovery.subject.txt` et `supabase/templates/recovery.html`, sans toucher au modèle de confirmation. Cette publication attend une autorisation.

## Texte de sauvegarde

Tant que la synchronisation métier est désactivée, la carte du profil affiche une sauvegarde locale et indique que cette synchronisation est désactivée.

## Délai de reconnexion

À 13h37, une première connexion a été refusée pour identifiants invalides. La connexion suivante a obtenu le jeton en environ 137 ms côté serveur. Les lectures `GET /user` et de l’avatar se sont ensuite enchaînées pendant environ 9 secondes, jusqu’à 13h37:45. Le jeton n’est pas la cause principale du délai visible. L’ouverture de session enchaîne l’admission du propriétaire SQLite, plusieurs relectures du compte et l’hydratation du profil, puis le règlement de l’avatar. Aucune refonte n’a été faite.

La reconnexion de 13h29 avait le même schéma : jeton en environ 238 ms, puis lectures du compte et de l’avatar jusqu’à environ 13h29:11.

## Vérifications

- `sqlitePreviewLot03ProfilePublish` : la mascotte reste en place quand le règlement du compte chevauche la sélection, quand une photo distante résiduelle peut encore être lue, et quand l’absence d’avatar est explicite.
- `sqlitePreviewLot03SharedProfile` : 10/10, y compris la conservation du cache photo si le réseau est indisponible.
- Écran profil : la mascotte s’affiche après le rafraîchissement, et reste affichée si l’indicateur de photo revient.
- `signupClassification`, `avatarCommit`, `accountLifecycle`, `authReliability`, couverture i18n.
- `tsc -p tsconfig.json --noEmit`.
- `test:sqlite-preview` : 202 succès, 5 échecs déjà présents.

Aucune donnée ni aucun compte n’a été supprimé. Aucune fusion, aucune APK, aucune modification distante.

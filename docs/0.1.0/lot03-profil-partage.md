# AnyChess 0.1.0 — Lot 03 : finalisation du profil partagé

SHA de départ : `53ec831cc408fcb43abb170cd735b43360d2d859`.
PR : #262.
Le SHA de cette finalisation est le commit qui contient ce rapport.

Les corrections précédentes sur SQLite, le WAL et la revalidation automatique sont conservées. Aucune refonte SQLite, aucune APK, aucune fusion, aucune activation de la synchronisation métier. Dev reste testable par Metro.

## Anomalies reproduites sur le SHA de départ

Sur `53ec831c`, trois cas échouaient :

1. Une revalidation de session republiait le nom local `Preview` alors que la valeur distante devait rester la référence.
2. Un renouvellement de session en `HTTP 429` était classé `refused`.
3. Un échec d’écriture durable du brouillon d’inscription était encore annoncé comme une confirmation e-mail.

Les commentaires de la PR ne listaient pas les huit scénarios. La suite `sqlitePreviewLot03SharedProfile` les reconstitue à partir de la demande : revalidation sans republication, nom Dev vers Preview, nom Preview vers Dev, propriétaire non concordant, écriture différée A vers B puis retour vers A, avatar indisponible puis suppression confirmée, `429` avec `Retry-After`, brouillon non durable puis reprise explicite.

## Corrections

### Isolation

Aucune lecture ni écriture distante du profil n’a lieu tant que l’identité Supabase et le propriétaire SQLite actif ne correspondent pas, ou tant que la session propriétaire n’est plus active. Au démarrage, la réconciliation du propriétaire précède l’hydratation du profil. Chaque opération différée garde l’identité et la session propriétaire capturées à son départ. Un passage interrompu invité vers A, A vers B, ou le retour vers A, ne publie pas le profil de l’autre compte.

### Source de vérité

Supabase est la référence commune du nom, de la mascotte, de l’indicateur d’avatar et de la suppression. L’ouverture, le retour au premier plan et la revalidation relisent cette référence. Ils ne republient pas une ancienne valeur locale. Les écritures distantes sont réservées à une modification explicite et à un brouillon d’inscription légitime, seulement si le champ distant est encore vide. Le document local reste un cache pour la consultation hors connexion.

Une modification explicite est d’abord enregistrée comme intention locale liée au compte. Tant que l’écriture distante n’est pas confirmée, une relecture ne l’écrase pas. La reprise a lieu à la prochaine hydratation réussie du même propriétaire. Un échec laisse l’intention en place.

### Avatars et mascottes

La photo reste l’objet privé `{uid}/avatar.png`. Le nom, la mascotte, `hasAvatar` et `avatarRemoved` voyagent dans les métadonnées utilisateur déjà utilisées pour le nom. Une absence confirmée (`404`, ou `400` dont le corps indique que l’objet est introuvable) vide le cache. Une indisponibilité réseau, un `5xx` ou un `429` conserve le cache. Une suppression volontaire confirmée n’est pas restaurée depuis le cache, même si un objet distant réapparaît ensuite.

### HTTP 429

Un `429` pendant la lecture de session ou le renouvellement est `unavailable`, pas une révocation. Le propriétaire local et les données confirmées sont conservés. `Retry-After` est respecté lorsqu’il est présent, en secondes ou en date HTTP, avec un plafond de 60 secondes. Sans en-tête, la nouvelle tentative attend 5 secondes.

### Brouillon d’inscription

L’écriture durable précède l’annonce. Si elle échoue, le résultat est `local_save_failed` avec `draftSaved: false`. L’écran propose une reprise explicite qui réécrit le brouillon sans créer un second compte distant. Le brouillon n’est retiré qu’après application confirmée au compte correspondant. Les données métier invitées ne sont pas touchées.

## Modifications distantes

Aucune modification Supabase ou Netlify n’a été appliquée. Le mécanisme existant suffit : `PUT /auth/v1/user` met à jour les métadonnées, et le bucket privé `avatars` reste la source de la photo. Aucune table, politique RLS, Site URL ou bucket n’a été changé. Aucun compte n’a été supprimé.

Si une autorisation ultérieure devait seulement vérifier la configuration, elle porterait sur la capacité déjà utilisée d’écrire `user_metadata`. Aucun schéma distant nouveau n’est requis pour ce lot.

Les Redirect URLs et la page Netlify de confirmation restent celles déjà documentées, en attente d’autorisation.

## Vérifications

- `sqlitePreviewLot03Corrections` : 9/9.
- `sqlitePreviewLot03SharedProfile` : 10/10.
- Suites rejouées : `sqlitePreviewRemoteAuth`, `authReliability`, `previewAuth`, `authFlow`, isolation des comptes, `accountLifecycle`, `deleteFunction`, `avatarCommit`, écran profil, `sqlitePreviewGraph`.
- `tsc -p tsconfig.json --noEmit` : succès.
- `tsc -p tsconfig.tests.json` reste bloqué par `navigation.test.tsx`, déjà présent.
- `test:sqlite-preview` : 186 succès, 5 échecs déjà présents (couverture du store privé, contrat structurel, 3 timeouts de file vc6).

L’interface appareil n’a pas été rejouée ici. Dev peut charger ce JavaScript par Metro après un redémarrage de Metro. L’APK Preview installée ne prend pas ces corrections avant une reconstruction autorisée.

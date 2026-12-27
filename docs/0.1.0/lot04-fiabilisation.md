# AnyChess 0.1.0 — Lot 04 : fiabilisation avant Preview vc4

La recette Pixel de la Preview vc3 a échoué. Ce document conserve les causes, les corrections et les preuves. Il n’autorise pas la validation finale du lot 04. Le cycle réel sur Pixel 8 Pro reste à démontrer.

Point de départ : PR #264, branche `cursor/anychess-010-lot04-cloud-backup-ef01`, tête `5784eca5149305d8e045edf982522d8efcdcd859`. La vc3 a été compilée depuis `38c6a26c6cd786a5eb0fb9dbd5bfa6e181c26ee7`. Aucun commit n’était intervenu après la recette vc3. Les corrections vc4 sont sur la PR #266, empilée sur #264. Aucune fusion. La synchronisation métier reste désactivée. Aucune modification Supabase.

## Incident 1 — session expirée

Le 26 décembre 2026, les journaux Supabase montrent :

- `GET /auth/v1/user` en `403` alors que le jeton d’accès était expiré ;
- aucun `POST /auth/v1/token?grant_type=refresh_token` avant la déconnexion manuelle ;
- `GET /rest/v1/sqlite_cloud_backups` en `401`, y compris la recherche par `content_sha256` à 21:41:01 UTC.

Cause : `inspectSession` ne renouvelait la session que sur un `401`. Supabase Auth répond ici `403` avec `bad_jwt`. Le jeton expiré restait en mémoire. L’application paraissait encore connectée. La sauvegarde cloud envoyait ce jeton. La recherche d’empreinte transformait tout échec HTTP, y compris `401`, en `sqlite_cloud_backup_unavailable`.

Le diagnostic copié à 21:41:01 UTC correspond à cette recherche d’empreinte, pas à la liste.

Correction : une session expirée est renouvelée une fois, par un vol de renouvellement partagé. Les requêtes suivantes utilisent le jeton renouvelé. Un `403` `bad_jwt` déclenche le même renouvellement qu’un `401`. Un refus réel, un réseau coupé et une session absente restent distincts. Les données locales ne sont pas effacées. Une réponse tardive d’un autre compte est refusée.

## Incident 2 — échec de préparation

Après reconnexion, la liste et la recherche d’empreinte ont répondu `200`. Aucun envoi Storage n’a suivi. Le diagnostic affichait `etape: preparation` et `code: sqlite_cloud_backup_unavailable`, à 21:44:18 UTC puis à 21:47:29 UTC.

Cause confirmée dans React Native 0.81.5, fichier `Libraries/Blob/BlobManager.js` : `new Blob([Uint8Array])` lève `Creating blobs from 'ArrayBuffer' and 'ArrayBufferView' are not supported`. L’envoi cloud construisait précisément ce Blob. L’exception était synchrone, avant `fetch`. Le `catch` de création requalifiait l’échec en préparation. Le diagnostic remplaçait le message, qui contient des espaces, par `sqlite_cloud_backup_unavailable`.

L’hypothèse Blob est confirmée. Ce n’est pas un échec d’authentification : les journaux de cette fenêtre sont des `200`, et le même échec s’est reproduit après une seconde connexion.

Correction : le corps d’envoi est un `ArrayBuffer` copié octet par octet, y compris lorsqu’un `Uint8Array` est une vue avec offset. React Native encode alors ce corps en base64 pour le transport. Le téléchargement relit les octets et vérifie le SHA-256.

## Autres défauts corrigés

- P0 : renouvellement absent sur `403 bad_jwt`.
- P0 : envoi binaire incompatible avec React Native.
- P1 : un échec de transfert était affiché comme un échec de préparation.
- P1 : les diagnostics ne distinguaient pas session, réseau, transfert et validation.
- P1 : deux créations concurrentes n’étaient pas mutualisées.
- P2 : une intention d’envoi ne portait pas le propriétaire ni l’application.
- P2 : le nettoyage d’un fichier temporaire pouvait masquer un succès.

## Inventaire de la copie cloud

La copie est le fichier SQLite du compte connecté. Elle contient les tables `meta`, `folders`, `files`, `kv_docs`, `game_folders`, `games` et `game_sources`, ainsi que `game_annotations` lorsqu’elle existe. Les documents connus comprennent les préférences, la maîtrise d’ouverture, les statistiques d’ouverture et les sessions d’activité lorsqu’ils sont présents. Les coups, variantes, en-têtes et annotations sont contrôlés à la validation.

La copie ne contient pas la base de session, les jetons, l’espace invité, les fichiers d’un autre compte, ni les données de l’autre application. Le profil distant et l’avatar distant ne font pas partie de ce fichier SQLite.

Deux instantanés successifs d’une base inchangée ont produit la même empreinte dans le test Node. La détection de doublon compare l’empreinte du fichier, pas une comparaison logique ligne à ligne.

## Vérifications

- Typecheck mobile application et tests : succès.
- Tests Lot 04, y compris transport distant : succès.
- Tests Lot 03 de session, profil, confirmation et inscription : succès.
- Suite SQLite Preview : succès après alignement du versionCode.
- Contrôles d’identité Preview et pipeline Android : succès.
- APK vérifiée : paquet `com.anychess.next.preview`, `0.1.0`, versionCode `4`, certificat dédié, SHA embarqué, bundle JavaScript présent, pas de `new Blob` dans le bundle.

## Android

L’émulateur de cet environnement n’a pas d’accélération KVM. Le démarrage logiciel a atteint `adb`, puis le gestionnaire de paquets n’est pas devenu disponible. L’installation et le parcours cloud n’ont donc pas été exécutés sur un runtime Android ici. La source React Native 0.81.5 et le bundle de l’APK confirment l’incompatibilité Blob et l’envoi `ArrayBuffer`. La recette Pixel reste la validation fonctionnelle.

## SHA de compilation

La Preview vc4 est construite depuis `b57fa67da16103bb3322e48b88751f72b1d9a822`. Le commit suivant n’ajoute que la documentation et la recette.

## Verdict

GO pour compiler la Preview 0.1.0 vc4 et lancer la recette Pixel.
NO-GO pour la validation finale du lot 04 tant que le cycle réel n’est pas démontré.
NO-GO production.

## Preview vc5 — après la recette Pixel vc4

La recette Pixel vc4 a été faite sur le Pixel 8 Pro. 18 tests sont validés. Les tests B2, E2 et D3 ont échoué. Cinq tests n’ont pas été réalisés. Le test E4 d’isolation des comptes est validé. Le signalement initial d’isolation était une erreur d’interprétation. Aucune refonte de l’isolation n’a été faite.

### D3 — fermeture pendant une restauration

La cause exacte de la fermeture n’est pas confirmée. Aucun journal Logcat du Pixel n’est disponible ici. L’émulateur de cet environnement n’a pas de gestionnaire de paquets utilisable.

Les journaux Supabase du 26 décembre 2026 montrent deux téléchargements de restauration répondus en `304`, à 23:59:31 UTC et à 00:01:03 UTC, soit 10:59 et 11:01 heure de Sydney. La vc4 traitait toute réponse non `ok`, y compris `304`, comme un échec de téléchargement. Une réponse `304` n’a pas de corps. Les journaux montrent ensuite une nouvelle liste des sauvegardes. Ils ne montrent pas l’exception qui a fermé l’application. Le `304` est un fait observé. Il n’est pas établi comme la cause du crash.

Le téléchargement et le contrôle SHA-256 avaient lieu avant la fermeture de la base active. Une coupure réseau à ce stade ne devait donc pas remplacer les données locales. La recette vc4 a d’ailleurs constaté que les données locales restaient accessibles après réouverture.

Corrections : le téléchargement demande `no-store`, réessaie une fois après un `304`, et refuse un corps vide ou plus court que `Content-Length`. Le fichier candidat est écrit et validé avant la fermeture de la base active. Un échec réseau reste une erreur affichée. La base locale reste en place. Une nouvelle tentative est possible. Le bouton n’est pas laissé bloqué.

### B2 et E2 — sauvegardes cloud en double

Les trois copies vc4 du 26 décembre 2026 ont des empreintes physiques distinctes :

- 23:53:38 UTC, 155648 octets ;
- 23:54:47 UTC, 286720 octets ;
- 23:55:57 UTC, 286720 octets.

Les deux dernières ont la même taille et des SHA-256 différents. La taille seule ne prouve donc pas l’identité. Les fichiers eux-mêmes n’ont pas été relus ici, donc le contenu exact qui a changé entre ces copies n’est pas établi. Dans un essai Node, un changement limité à l’en-tête SQLite a suffi à changer le SHA-256 du fichier sans changer l’empreinte logique des lignes.

La vc4 comparait uniquement le SHA-256 du fichier. Deux fichiers différents du même contenu restaurable créaient donc deux lignes.

Correction : le SHA-256 physique reste le contrôle d’intégrité. Une empreinte logique versionnée est calculée par pages sur les tables restaurables, y compris annotations, dossiers, parties, documents et données d’apprentissage présentes. Elle est enregistrée dans le champ `inventory` déjà existant. Les anciennes lignes sans cette empreinte sont téléchargées et comparées. Si la comparaison échoue, une nouvelle sauvegarde est créée. Aucune ligne existante n’est modifiée ni supprimée. Aucune migration de schéma n’est nécessaire.

### Autres corrections

- Les compteurs de l’écran Mes sauvegardes suivent le singulier français pour 0 et 1.
- Une création en cours n’est réutilisée que pour le même compte.
- Création et restauration sont sérialisées.
- Un journal local borné peut être copié après une opération interrompue. Il ne contient pas de secret.

### Vérifications vc5

- Typecheck mobile : succès.
- Tests Lot 04, y compris restauration interrompue et doublons : succès.
- Suite SQLite Preview : 236 tests Node et 8 tests Metro, succès.
- Contrôles d’identité Preview et pipeline Android : succès.
- APK vérifiée : paquet `com.anychess.next.preview`, `0.1.0`, versionCode `5`, certificat inchangé, SHA embarqué `1b35f08f217795f6c2ed7ce8223f5a05e55d9e89`, SHA-256 `b3dedcb1aa1933d2b9ce50ac603d25fd7cf56d2cfdbac753beba5152a68cbc9e`.
- Aucun test Android réel ni nouvelle écriture Supabase n’a été exécuté dans cet environnement.
- La recette Pixel vc5 reste à faire.

GO pour compiler la Preview 0.1.0 vc5 et lancer la recette Pixel.
NO-GO pour la validation finale du lot 04 tant que le cycle réel n’est pas démontré.
NO-GO production.


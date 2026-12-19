# Lot D2 — sauvegardes durables

## Défauts reproduits sur vc32

- L’écran écrivait les métadonnées après `create:ok` et avant l’export. Une erreur `SQLITE_FULL` sur cette écriture empêchait tout transfert.
- La lecture des métadonnées écrivait la clé historique vers la clé du compte.
- Le fichier interne avait un nom fixe. Une nouvelle création pouvait remplacer la dernière copie validée.

## Correctifs

- Le fichier validé est écrit d’abord dans un fichier de préparation, relu, puis publié. La copie courante précédente est conservée comme génération précédente avant publication.
- L’export et le partage partent dès que le fichier est validé. L’échec des métadonnées reste un avertissement.
- La lecture des métadonnées ne écrit plus. La clé historique n’est rendue que pour le même propriétaire.
- La récupération relit le fichier sans écriture AsyncStorage et refuse le fichier d’un autre compte.
- Le dossier du fichier est dérivé d’une empreinte du propriétaire, sans exposer l’identifiant dans le nom.

## Preuves

`artifacts/mobile/lib/personalBackup/__tests__/lotD2PersonalBackup.test.ts` couvre BAK-01 à BAK-09.

## Isolation du transfert

Reproductions du contre-audit #240 rejouées sur ce code, puis corrigées :

- deux partages successifs réutilisaient `anychess-last-create.anychess` ; une relecture différée de la première URI rendait le compte suivant ;
- un changement de compte pendant la récupération autorisait encore le partage du premier compte ;
- une écriture de métadonnées qui ne se terminait pas bloquait l’export ;
- réécrire seulement `ownerId` laissait `decoded.ok` vrai.

Correctifs : URI de cache distincte par partage, session liée au propriétaire et à un compteur incrémenté à chaque écriture du compte actif, abandon si la session change y compris A→B→A, délai sur les métadonnées, empreinte propriétaire sur les nouveaux fichiers. Les anciens fichiers sans cette empreinte restent lisibles. 25 créations laissent au plus préparation, courant et précédent. Un changement de compte dont le compteur ne peut pas être écrit rend la session illisible et refuse le transfert.

Les copies de cache de partage restent lisibles pendant 24 heures, assez pour une relecture Android différée. Au-delà, ou au-delà de 8 fichiers de partage, seules les copies `anychess-share-*` dont l’âge est mesuré sont retirées. Un fichier dont l’âge est illisible est conservé. Les fichiers sans ce préfixe ne sont pas touchés.

## Limites

- La restauration isolée est prouvée en mémoire, pas sur un Pixel.
- Un fichier portable n’est pas signé. Retirer l’empreinte propriétaire puis réécrire le propriétaire peut encore se décoder comme un ancien fichier. La récupération interne refuse un propriétaire qui ne correspond pas au dossier et à la session.
- Si l’écriture du compteur de session et de son marqueur illisible échouent toutes les deux, le compteur durable peut rester inchangé. La génération en mémoire de ce lancement fait quand même abandonner un transfert déjà commencé.
- Aucune compilation APK, aucune fusion, aucune migration Supabase de production.

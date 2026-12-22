# AnyChess SQLite Essai — sauvegardes et restaurations locales

La référence fonctionnelle appareil reste la vc6 validée sur Pixel : SHA `7b7cf6c989708bbdc6240add7d27c04a4c2bdad3`, PR #255. La compilation vc7 est décrite dans [sqlite-preview-vc7.md](./sqlite-preview-vc7.md).

Branche de départ : `cursor/sqlite-vc6-2544` à `c9c322f396b6732716263d2b7bc1f539b93e9670`, qui contient ce SHA et la note de livraison vc6.

Les écrans historiques validés en vc6 ne sont pas redessinés. Comptes, transfert entre propriétaires et synchronisation cloud restent fermés. Aucune récupération des anciennes données AsyncStorage. Aucune intervention Supabase de production.

## Ce qui est repris de la PR #248

Le protocole de générations de `generationBackup.ts` est conservé : catalogue strict, génération précédente, verrou de publication, journal, quarantaine exclusive, refus d’une source absente, identité lue dans le snapshot, clés étrangères, reprise après coupure.

Les contre-exemples C2 restent dans `sqlitePreviewC2Backup.test.ts` et passent encore.

## Mécanisme de copie

Sur Android, la copie utilise `expo-sqlite` `backupDatabaseAsync`, qui appelle `sqlite3_backup`. C’est l’API Online Backup de SQLite. Elle s’exécute sur la file de la connexion invitée, donc elle ne démarre pas pendant une transaction.

Sous Node, `node:sqlite` n’expose pas `sqlite3_backup`. L’équivalent qualifié reste `VACUUM INTO` après `wal_checkpoint(TRUNCATE)`. Le fichier publié est une base cohérente, y compris un commit encore présent dans le WAL.

La durabilité `fsync` est exercée sur le chemin Node. `expo-file-system` n’expose pas `fsync`. La durabilité Android n’est donc pas prouvée ici.

## Publication

1. Le dossier de sauvegarde est créé avant le staging.
2. Le catalogue courant et le précédent, s’ils existent, sont relus et revérifiés.
3. Le snapshot est écrit dans un répertoire candidat neuf.
4. Contrôles avant publication : `integrity_check`, `foreign_key_check`, tables métier, identité `guest` / `native_blank_v1` / génération / schéma, PGN des parties et des fichiers d’ouverture, `moves_json`, variantes, annotations, préférences, maîtrise, statistiques et sessions d’activité. Les clés optionnelles inconnues restent acceptées.
5. Le manifeste porte l’identité lue dans le snapshot, la taille et le SHA-256 des octets.
6. Le candidat est renommé, puis le catalogue avance. La génération précédente reste référencée.
7. Un candidat tronqué, une identité fausse ou une erreur disque ne remplace pas la dernière copie valide.

Les deux dernières générations vérifiées restent dans le catalogue. Aucune collecte automatique ne supprime une génération encore référencée.

## Restauration

La restauration écrit d’abord une quarantaine exclusive, revérifie l’empreinte et le contenu, puis seulement déplace la base active. Les fichiers `-wal`, `-shm` et `-journal` suivent la base.

Un journal de restauration permet de reprendre une coupure : si la nouvelle base n’est pas validée, la base précédente et ses sidecars sont remis en place. La copie active n’est retirée qu’après vérification d’une copie de retour arrière encore présente. Une reprise répétée ne supprime pas une base déjà remise en place.

Pendant la restauration, les lectures et écritures invitées sont refusées. La connexion est fermée, le fichier remplacé est revérifié, puis une connexion neuve est rouverte. Un résultat de liaison `protected` n’est pas un succès.

Une restauration suivante est possible : la copie de retour arrière précédente n’est tournée qu’après validation de la base active. Le démarrage ne supprime pas cette copie.

Le manifeste et le catalogue sont relus avant promotion. Un journal ou un catalogue illisible ne rend pas inaccessible une base invitée intacte. Si la génération courante est corrompue, la génération précédente reste lisible et proposable.

Un identifiant ou un fichier `.anychess` est refusé. L’écran ne lit pas l’ancien format de sauvegarde personnelle.

## Interface

`sqlitePreview/app/sauvegardes.tsx` reprend l’écran historique : titre, état, inventaire, création, restauration, confirmation. Il n’importe pas `personalBackup` ni le moteur de synchronisation. Paramètres continue d’ouvrir `/sauvegardes`. Les routes compte et Mes données restent fermées.

## Tests reproductibles

Depuis `artifacts/mobile` :

```bash
pnpm run test:sqlite-preview
pnpm exec tsc -p tsconfig.json --noEmit
```

Couverture ajoutée par `sqlitePreviewBackupRestore.test.ts` :

- publication d’une génération qui contient ouvertures, partie et préférences ;
- candidat tronqué, dernière génération conservée ;
- fichier d’ouverture orphelin refusé ;
- sidecars WAL remis avec la base précédente après une coupure de restauration ;
- reprise idempotente d’un journal de restauration ;
- refus d’un fichier `.anychess` ;
- création puis restauration par la session invitée ;
- branchement `backupDatabaseAsync` et comptes toujours fermés ;
- reprise d’une publication coupée après le renommage.

Les contre-exemples bloquants B1 à B5 sont dans `sqlitePreviewBackupRestoreBlocking.test.ts` : rename interrompu, reprise répétée, commit WAL seul, lecture pendant restauration, seconde restauration, manifeste et catalogue tronqués, journal illisible, préférences, coups, PGN, annotations, maîtrise et statistiques.

Les défauts résiduels après `474b70a21088a50b8e9fdfbeb2986f65e01a2254` :

- B2 : une acquisition commencée avant la restauration attend la barrière. Un handle dont l’époque a changé est fermé et n’est pas réinstallé.
- B4 : un catalogue publié illisible ne masque plus les deux dernières générations encore valides. Elles sont retrouvées sur le disque et restent proposables.
- B5 : les SAN, le PGN, l’historique et les compteurs passent par `importPgnGames`, chess.js et `buildRepertoire`. Un document produit par l’import, les préférences, la maîtrise et les statistiques de la vc6 reste publiable.

Une position FEN enregistrée sans coups par `emptyReaderGame`, `saveReaderGameToLibrary` et `createGuestGameLibraryStore` reste publiable. La position initiale est validée et l’historique vide doit correspondre au PGN. `importPgnGames` continue de refuser ce PGN sans coups pour l’import. Une FEN illégale, une FEN divergente, un PGN qui contient un coup, ou un historique non vide restent refusés.

`pnpm run test:sqlite-preview` : 98 réussites, code 0.
`tsc -p tsconfig.json --noEmit` : code 0.

Rejeu des sondes résiduelles, SHA de départ `474b70a21088a50b8e9fdfbeb2986f65e01a2254` :

- B2 avant correction : pendant l’acquisition retenue, le disque passait à `{"language":"fr"}`, la restauration aboutissait, puis la session relisait `old`. Après correction, le disque reste `old` tant que l’acquisition est retenue, cette acquisition est refusée avec `sqlitepreview_restore_in_progress`, et la session relit `{"language":"fr"}`.
- B4 avant correction : après troncature de `catalog.json`, le catalogue exposait `gen-1` alors que `gen-2` restait lisible. Après correction, le catalogue expose `gen-2` puis `gen-1`.
- B5 avant correction : SAN illégal, PGN illégal, historique divergent et compteurs impossibles publiaient `gen-2` puis `gen-3`. Après correction, chaque publication est refusée et le catalogue reste `gen-1`.

Aucune compilation vc7. La contre-validation ciblée reste à faire avant une nouvelle APK.

Rejeu des sondes Codex, SHA de départ `39bd95d31cd7baf47eec49547b65f619a66e46cd` :

- Avant correction, `rename EIO` et la reprise après journal laissaient la base active absente. Après correction, la base active reste présente.
- Avant correction, la seconde restauration échouait avec `sqlitepreview_restore_rollback_exists`. Après correction, elle aboutit.
- Avant correction, un manifeste ou un catalogue tronqué était promu. Après correction, la publication est refusée et le catalogue précédent reste lisible.
- Avant correction, des préférences tronquées, des coups invalides et un texte non PGN étaient publiés. Après correction, la publication est refusée.
- La sonde `check` insère aussi une maîtrise `{"attempts":3}` et des statistiques `{"total":9}`. Ces documents ne sont plus publiables, donc le premier bloc de cette sonde s’arrête sur `sqlitepreview_backup_business_mismatch`. Les mêmes cas, avec des documents versionnés valides, sont rejoués dans les tests permanents.
- La sonde `session` lit la base depuis l’écriture de quarantaine. Cette lecture est maintenant refusée avec `sqlitepreview_restore_in_progress`, et la restauration lancée par la sonde s’interrompt. Le test permanent vérifie le refus pendant la restauration, puis la préférence restaurée après réouverture.
- La sonde `wal` publie toujours des instantanés cohérents sous écriture concurrente.

Les tests vc6 de file Expo, répertoire, import et retour de session restent dans la même commande.

## Livraison vc7

Le contre-audit du SHA `32c3d9f64f0fa84c3ed263b98fc71930722ed3da` a autorisé la compilation. L’APK vc7 est signée avec le certificat de la vc6, `versionCode` 7, SHA compilé `da9921250854663d6d51dfe40d07184a735eb7ae`. La recette Pixel est dans [sqlite-preview-vc7-pixel-protocol.md](./sqlite-preview-vc7-pixel-protocol.md).

## Retour Pixel vc7

La création et la restauration fonctionnent. Les données restaurées n’apparaissaient qu’après fermeture de l’application.

Cause : la restauration remplace bien le fichier SQLite et relie à nouveau la base invitée, mais le répertoire, la maîtrise, les statistiques, les sessions et les écrans déjà montés gardaient l’état chargé avant la restauration. Un redémarrage reconstruisait ces caches.

Après une restauration réussie, ces caches sont vidés et relus, puis l’arbre React est remonté. Mes sauvegardes affiche la date, les compteurs, la taille et la validité de chaque génération, sans identifiant `gen-…` comme libellé principal. La vc8 n’est pas compilée tant que ce SHA n’est pas contre-validé.

## Limites encore ouvertes

- La contre-validation Pixel de ce correctif n’est pas encore rendue.
- Online Backup Android est branché dans l’APK, pas encore observé sur Pixel.
- Pas de `fsync` Android.
- Export SAF, comptes, transfert de propriétaire et sync cloud restent hors de ce lot.
- Ne pas fusionner avant qualification Pixel.

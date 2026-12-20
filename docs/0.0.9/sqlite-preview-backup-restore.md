# AnyChess SQLite Essai — sauvegardes et restaurations locales

Livraison pour contre-audit Codex. Aucune nouvelle APK. La référence fonctionnelle appareil reste la vc6 validée sur Pixel : SHA `7b7cf6c989708bbdc6240add7d27c04a4c2bdad3`, PR #255.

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
4. Contrôles avant publication : `integrity_check`, `foreign_key_check`, tables métier, identité `guest` / `native_blank_v1` / génération / schéma, parties avec source PGN, fichiers d’ouverture rattachés à un dossier, documents `kv_docs` lisibles.
5. Le manifeste porte l’identité lue dans le snapshot, la taille et le SHA-256 des octets.
6. Le candidat est renommé, puis le catalogue avance. La génération précédente reste référencée.
7. Un candidat tronqué, une identité fausse ou une erreur disque ne remplace pas la dernière copie valide.

Les deux dernières générations vérifiées restent dans le catalogue. Aucune collecte automatique ne supprime une génération encore référencée.

## Restauration

La restauration écrit d’abord une quarantaine exclusive, revérifie l’empreinte et le contenu, puis seulement déplace la base active. Les fichiers `-wal`, `-shm` et `-journal` suivent la base.

Un journal de restauration permet de reprendre une coupure : si la nouvelle base n’est pas validée, la base précédente et ses sidecars sont remis en place.

La connexion invitée est fermée avant le remplacement du fichier, puis les magasins historiques sont reliés à la base rouverte.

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

`pnpm run test:sqlite-preview` : 76 réussites, code 0.
`tsc -p tsconfig.json --noEmit` : code 0.

Les tests vc6 de file Expo, répertoire, import et retour de session restent dans la même commande.

## Limites avant APK

- Aucun essai Pixel de sauvegarde ou de restauration.
- Online Backup Android est branché dans le code, pas exécuté sur appareil dans cette livraison.
- Pas de `fsync` Android.
- `versionCode` reste 6 jusqu’à une compilation autorisée après contre-audit.
- Export SAF, comptes, transfert de propriétaire et sync cloud restent hors de ce lot.

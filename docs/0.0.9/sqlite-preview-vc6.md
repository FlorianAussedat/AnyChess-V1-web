# AnyChess SQLite Essai — livraison vc6

La recette Pixel de la vc5 (`f3eb760d`) a été interrompue. La vc6 corrige les trois défauts P0 et le retour arrière bloqué sur plusieurs écrans. Elle s’installe par-dessus la vc5 sans désinstallation et sans réinitialisation de `sqlitepreview-guest.db`.

## Causes

La connexion invitée est unique. Sur Android, `ExpoSqlDatabase` sérialise chaque appel du handle externe. Une transaction occupe cette file jusqu’à la fin du callback. Un appel sur le handle externe, lancé depuis ce callback, attend la fin de la transaction.

`SqliteRepertoireStorage` ouvrait cette transaction puis relisait `anychess.cloud.activeUser.v1` via le stockage d’identité. Sur SQLite Essai, cette clé est dans `kv_docs` de la même base. La lecture attendait la transaction, et la transaction attendait la lecture. Les tests Node ne voyaient pas le blocage : `NodeOpeningsSqlDatabase` exécute les appels imbriqués tout de suite. La Preview historique ne le voyait pas non plus : son identité reste dans AsyncStorage, hors de cette connexion.

Le premier chargement du répertoire ne se terminait jamais, donc le cache mémoire restait vide et chaque réouverture recommençait l’attente. Tant que la file restait occupée, l’écriture de session, l’import PGN et le rafraîchissement de bibliothèque attendaient la même connexion. Le parsing d’un PGN simple n’était pas la cause : sur une file libre, parsing 1 ms, instantané 6 ms, import vérifié 8 ms.

Quitter une partie ou un exercice attendait `endActivity`, donc cette écriture. Le bouton retour des hubs historiques, lui, appelle seulement la navigation. Après le blocage du répertoire, confirmer Quitter ou Abandonner sur une partie, un entraînement, un puzzle ou un autre exercice ne changeait plus d’écran.

L’analyse en direct de la partie classique ouvrait un second transport sur le module natif `StockfishUci`, qui ne gardait qu’un processus. Le démarrage de l’analyse arrêtait le moteur adverse, et les deux transports recevaient les mêmes lignes UCI. Arrêter l’analyse pouvait aussi couper l’adversaire.

Aucun délai artificiel n’a été ajouté pour masquer ces attentes.

## Corrections

- Dans la transaction du répertoire, SQLite Essai lit le propriétaire dans `kv_docs` avec le handle de transaction. Le contrôle de propriétaire avant et après l’opération est conservé. La Preview historique continue de lire l’identité via AsyncStorage.
- Chaque transport Stockfish possède son processus. Terminer l’analyse ne termine pas l’adversaire. Le passage en arrière-plan arrête encore tous les processus.
- Sur SQLite Essai, la session est marquée terminée tout de suite et l’écran revient sans attendre la fin de l’écriture. L’écriture continue. La Preview historique attend toujours la persistance avant de quitter.
- Les écrans historiques et leurs fonctions sont inchangés. Aucun repli AsyncStorage. Les garanties SQLite restent : une connexion, transactions, relecture après import, refus des doublons.

## Mesures

Avant, file de type Expo, SHA vc5 : chargement du répertoire, persistance de session et import d’un PGN encore en attente après 1,5 s.

Après, même file :

| Opération | Durée |
|---|---|
| Chargement du répertoire | 2 ms |
| Réouverture du chargement | 1 ms |
| Persistance de session | 2 ms |
| Import vérifié d’une partie | 10 ms |
| Chargement, persistance et import lancés ensemble | 12 ms |

Un second import du même PGN est signalé comme doublon et n’ajoute pas de partie. Quitter une session revient même si l’écriture de session n’a pas encore fini.

## Provenance

- SHA compilé : `7b7cf6c989708bbdc6240add7d27c04a4c2bdad3`.
- Package `com.anychess.sqlitepreview`, versionName `0.0.9`, versionCode `6`, ABI `arm64-v8a`.
- Certificat SHA-256 : `29:69:7D:10:5D:F1:5D:86:B6:8E:43:C1:25:C0:76:F9:7F:16:76:AA:25:48:82:00:7A:C8:12:15:CA:0A:7E:83`.
- APK SHA-256 : `aaafa2532a4fa87c9cb07ec8ff17b7682c4e806e793ab57d8efe5ad585ca989c`.
- Bundle Hermes SHA-256 : `f320161a243a98332899ac5f698f10c098b88aa6e14413f986e9e0064479b515`.
- Fichier publié : `AnyChess-SQLite-Essai-0.0.9-vc6-7b7cf6c9.apk`.

## Contrôles de l’APK

- `aapt dump badging` : package `com.anychess.sqlitepreview`, `versionCode` 6, `versionName` 0.0.9, label `AnyChess SQLite Essai`, `native-code: 'arm64-v8a'`.
- `apksigner verify --print-certs` : certificat dédié ci-dessus, identique à celui des vc1 à vc5.
- Provenance : `assets/anychess-git-sha.txt` et la config embarquée portent `7b7cf6c989708bbdc6240add7d27c04a4c2bdad3`.
- Le bundle contient `sqlitepreview-guest.db` et `native_blank_v1`. Il ne contient pas d’hôte `supabase.co`.
- `verify-sqlitepreview-apk.mjs` : cohérence OK. Le fichier retéléchargé depuis la release a le même SHA-256.
- `allowBackup=false`.

Résidu déjà connu : le bundle contient encore des chaînes historiques (`bindPreviewPublishedLibrary`, l’hôte de confirmation, `com.anychess.storage.rehearsal`, `com.anychess.storagelab`). Ce résidu n’autorise aucun repli métier.

## Téléchargement

Release : `v0.0.9-sqlitepreview-vc6-7b7cf6c9`.

Lien direct : `https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.9-sqlitepreview-vc6-7b7cf6c9/AnyChess-SQLite-Essai-0.0.9-vc6-7b7cf6c9.apk`

Ne pas installer une APK dont le SHA-256 diffère de `aaafa2532a4fa87c9cb07ec8ff17b7682c4e806e793ab57d8efe5ad585ca989c`.

## Recette Pixel

La recette est dans [sqlite-preview-vc6-pixel-protocol.md](./sqlite-preview-vc6-pixel-protocol.md).

## Hors de cette livraison

Les mesures à 1 000 et 10 000 parties, l’optimisation des instantanés complets, et la restitution des anciens compteurs dans Records restent pour les lots suivants. Comptes, sauvegardes personnelles et synchronisation restent fermés.

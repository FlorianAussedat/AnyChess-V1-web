# AnyChess SQLite Essai — livraison vc5

Compilation autorisée après le contre-audit de la PR #253. La vc5 s’installe par-dessus la vc4 sans désinstallation et sans réinitialisation de `sqlitepreview-guest.db`.

## Provenance

- Base auditée : PR #253, SHA `2b65eee4bc5ea41980bdd52e037c28dc73fc23fb`.
- SHA compilé : `f3eb760d7a96b4f50ead13ae2e9fb2065e7cf2b3`. Ce commit passe seulement `versionCode` de 4 à 5 et aligne le vérificateur, le nom de fichier et les tests d’identité.
- Un commit suivant ajoute cette note et la recette Pixel. Il ne change pas l’APK.
- Package `com.anychess.sqlitepreview`, versionName `0.0.9`, versionCode `5`, ABI `arm64-v8a`.
- Certificat SHA-256 : `29:69:7D:10:5D:F1:5D:86:B6:8E:43:C1:25:C0:76:F9:7F:16:76:AA:25:48:82:00:7A:C8:12:15:CA:0A:7E:83`.
- APK SHA-256 : `96cbdbc557e9be85be4e020b756b893eb3955430ff5a17e1f037b71db4c7f8ac`.
- Bundle Hermes SHA-256 : `e5520ccf913c4e2ba3efcf6e9ab4aae40c1dfea245c788c3ec830a8c6e7308d6`.
- Fichier publié : `AnyChess-SQLite-Essai-0.0.9-vc5-f3eb760d.apk`.

## Contrôles de l’APK réelle

- `aapt dump badging` : package `com.anychess.sqlitepreview`, `versionCode` 5, `versionName` 0.0.9, label `AnyChess SQLite Essai`, `native-code: 'arm64-v8a'`.
- Manifeste fusionné : schéma `anychesssqlitepreview`, `allowBackup=false`, `fullBackupContent=false`, règles d’extraction présentes. Pas de marqueur debuggable.
- `apksigner verify --print-certs` : certificat dédié ci-dessus, identique à celui des vc1 à vc4. Ce n’est ni la clé debug Expo ni la clé Preview.
- Provenance : `assets/anychess-git-sha.txt` et `extra.gitSha` valent `f3eb760d7a96b4f50ead13ae2e9fb2065e7cf2b3`. `assets/app.config` porte `versionCode` 5, `sqlitePreview: true` et `supabaseDisabled: true`.
- Le bundle contient `sqlitepreview-guest.db` et `native_blank_v1`. Il ne contient ni l’identifiant Supabase de production ni `com.anychess.preview`.
- `verify-sqlitepreview-apk.mjs` : cohérence OK, y compris le SHA-256 du fichier.

Résidu déjà connu : le bundle contient encore des chaînes historiques (`bindPreviewPublishedLibrary`, l’hôte de confirmation, `com.anychess.storage.rehearsal`, `com.anychess.storagelab`). Ce résidu n’autorise aucun repli métier.

## Téléchargement

Release : `v0.0.9-sqlitepreview-vc5-f3eb760d`.

Lien direct : `https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.9-sqlitepreview-vc5-f3eb760d/AnyChess-SQLite-Essai-0.0.9-vc5-f3eb760d.apk`

Ne pas installer une APK dont le SHA-256 diffère de `96cbdbc557e9be85be4e020b756b893eb3955430ff5a17e1f037b71db4c7f8ac`.

## Recette Pixel

La recette consolidée est dans [sqlite-preview-vc5-pixel-protocol.md](./sqlite-preview-vc5-pixel-protocol.md).

## Hors de cette livraison

Comptes, sauvegardes personnelles et synchronisation restent fermés. Aucune fusion de PR. Aucune intervention sur Supabase de production.

Les lots suivants conservent :

- les tests à 1 000 et 10 000 parties ;
- l’optimisation des instantanés complets encore chargés par certains écrans ;
- la restitution des anciens compteurs de progression dans Records.

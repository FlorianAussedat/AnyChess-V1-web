# AnyChess SQLite Essai — livraison vc7

Le contre-audit indépendant du SHA `32c3d9f64f0fa84c3ed263b98fc71930722ed3da` est positif. Les 22 tests ciblés et les sondes indépendantes FEN réussissent. La vc7 compile ce chantier de sauvegardes et restaurations locales. Elle s’installe par-dessus la vc6 sans désinstallation et sans réinitialisation de `sqlitepreview-guest.db`.

La référence fonctionnelle et graphique reste la vc6 validée sur Pixel : SHA `7b7cf6c989708bbdc6240add7d27c04a4c2bdad3`, PR #255.

## Contenu

- Sauvegardes locales de générations SQLite, écran historique `Mes sauvegardes` ouvert depuis Paramètres.
- Création d’une génération vérifiée, restauration de la génération courante et de la génération précédente.
- Positions FEN enregistrées sans coups par le parcours historique AnyLyseur, publiables et restaurables.
- Écrans, fonctions et graphismes historiques de la vc6 conservés.
- Comptes, transfert de propriétaire et synchronisation cloud toujours fermés.
- Aucun repli AsyncStorage. Aucune intervention Supabase de production.

Le bundle Android ne peut pas résoudre `node:crypto`. L’empreinte SHA-256 des sauvegardes utilise WebCrypto, puis Expo Crypto, comme l’empreinte déjà utilisée par la bibliothèque invitée.

## Provenance

- SHA compilé : `da9921250854663d6d51dfe40d07184a735eb7ae`.
- Package `com.anychess.sqlitepreview`, versionName `0.0.9`, versionCode `7`, ABI `arm64-v8a`.
- Certificat SHA-256 : `29:69:7D:10:5D:F1:5D:86:B6:8E:43:C1:25:C0:76:F9:7F:16:76:AA:25:48:82:00:7A:C8:12:15:CA:0A:7E:83`.
- APK SHA-256 : `9992d157e52d96bd81924f3215ea138c233c82ce9512d20e26456128cf97fc7c`.
- Bundle Hermes SHA-256 : `bf1a6da6244ac6afdb3b3816fc54cc3ca16846748294494c56772925eb7ed5d5`.
- Fichier publié : `AnyChess-SQLite-Essai-0.0.9-vc7-da992125.apk`.

## Contrôles de l’APK

- `aapt dump badging` : package `com.anychess.sqlitepreview`, `versionCode` 7, `versionName` 0.0.9, label `AnyChess SQLite Essai`, `native-code: 'arm64-v8a'`.
- `apksigner verify --print-certs` : certificat dédié ci-dessus, identique à celui de la vc6.
- Provenance : `assets/anychess-git-sha.txt` et la config embarquée portent `da9921250854663d6d51dfe40d07184a735eb7ae`.
- Le bundle contient `sqlitepreview-guest.db`, `native_blank_v1` et `Mes sauvegardes`. Il ne contient pas d’hôte `supabase.co`.
- `verify-sqlitepreview-apk.mjs` : cohérence OK. Le fichier retéléchargé depuis la release a le même SHA-256.
- `allowBackup=false`.
- `pnpm run test:sqlite-preview` : 98 réussites, code 0.
- `tsc -p tsconfig.json --noEmit` : code 0.

Résidu déjà connu : le bundle contient encore des chaînes historiques (`bindPreviewPublishedLibrary`, l’hôte de confirmation, `com.anychess.storage.rehearsal`, `com.anychess.storagelab`). Ce résidu n’autorise aucun repli métier.

## Téléchargement

Release : `v0.0.9-sqlitepreview-vc7-da992125`.

Lien direct : `https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.9-sqlitepreview-vc7-da992125/AnyChess-SQLite-Essai-0.0.9-vc7-da992125.apk`

Ne pas installer une APK dont le SHA-256 diffère de `9992d157e52d96bd81924f3215ea138c233c82ce9512d20e26456128cf97fc7c`.

## Recette Pixel

La recette est dans [sqlite-preview-vc7-pixel-protocol.md](./sqlite-preview-vc7-pixel-protocol.md).

## Hors de cette livraison

Les mesures à 1 000 et 10 000 parties, l’optimisation des instantanés complets, la restitution des anciens compteurs dans Records, l’export SAF et la durabilité `fsync` Android restent pour les lots suivants. Comptes et synchronisation restent fermés. Ne pas fusionner avant qualification Pixel.

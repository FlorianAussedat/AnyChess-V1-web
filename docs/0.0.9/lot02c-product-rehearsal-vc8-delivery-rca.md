# RCA livraison Pixel vc8 — SHA vc7 encore affiché

Retour Pixel : après installation annoncée de vc8, fermeture et relance, la console affiche encore `78fd1dfd69881b86c850498b8efe093a1d99e010` et la création échoue avec `[unknown/unknown] library_page_required`.

Cette note sépare le binaire publié, le bundle exécuté, et ce que la console savait montrer. Le moteur SQLite n’est pas modifié dans cette passe.

## 1. APK réellement publiée

Téléchargement GitHub, pas le fichier local de compilation :

`https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.9-storage-rehearsal-vc8/AnyChess-Storage-Rehearsal-0.0.9-vc8.apk`

| Contrôle | Valeur lue dans l’APK GitHub |
| --- | --- |
| SHA-256 fichier | `daf6ead1f5364fd5a08590cb7b9dbf9fdef0383e413b947be8a05789b8663e63` |
| Taille | 211 069 937 octets |
| Package | `com.anychess.storage.rehearsal` |
| versionCode / versionName | **8** / `0.0.9` |
| ABI | `arm64-v8a` seul |
| Certificat | `20:18:EA:7F:…:85:7F` (identique vc1–vc7) |
| Debuggable | non |
| allowBackup | false |
| `assets/anychess-git-sha.txt` | `3fdb770cec2c3e60a596c7003fee56b36e28eac4` |
| `assets/app.config` `extra.gitSha` | `3fdb770cec2c3e60a596c7003fee56b36e28eac4` |
| `assets/app.config` `android.versionCode` | 8 |
| `updates.enabled` | false |
| `expo.modules.updates.ENABLED` | false |
| Hermes `assets/index.android.bundle` SHA-256 | `7777afc0ad0964b552310b1694f51f156d4bb0a903171a37b3eb036320c9abe4` |

Le fichier `.sha256` publié et le digest GitHub de l’asset concordent. La copie locale `~/.anychess-release/apk/…-vc8.apk` a le même SHA-256. Le bundle Gradle resté dans l’arbre de build a aussi ce hash Hermes : le cache de compilation n’a pas réinjecté le bundle vc7 dans l’APK publiée.

## 2. Correctif présent dans le bundle distribué

Comparaison des bundles Hermes publiés :

| Chaîne | vc7 | vc8 |
| --- | --- | --- |
| SHA-256 bundle | `7b89ee40f6a9eb7c12d465d27b04638a1c20e2006688fbb1f3e4ad5868348240` | `7777afc0ad0964b552310b1694f51f156d4bb0a903171a37b3eb036320c9abe4` |
| `exportLiveLibrary` | absent | présent |
| `listDeletedPage` | absent | présent |
| `libraryCounts` | absent | présent |
| regex diagnostic `…\|library_page_required\|sqlite_handle_expired\|…` | absent | présent |

vc7 contient déjà la chaîne d’erreur `library_page_required` (budget snapshot). Il ne contient ni l’export paginé ni la classification `collect`.

## 3. SHA affiché sur Pixel

La console vc8 lit uniquement :

`Constants.expoConfig?.extra?.gitSha`

Sur Android embarqué, `expo-constants` charge `assets/app.config`. Dans l’APK vc8 publiée, cette valeur est `3fdb770…`.  
`78fd1dfd…` est exactement le `extra.gitSha` de l’APK **vc7** publiée (`a62a6058…`, versionCode 7).

Le processus qui a peint la console exécutait donc la config Expo de **vc7**, pas celle de l’APK vc8 GitHub.

Conséquence : l’échec `[unknown/unknown] library_page_required` est le diagnostic vc7. Il ne prouve pas que l’export paginé vc8 a été exécuté puis a encore échoué.

## 4. Expo Updates

Le module natif `expo.modules.updates` est lié (transitif Expo). Dans l’APK :

- `ENABLED=false`
- aucune URL d’update
- aucun asset de manifeste OTA dans l’APK
- `CHECK_ON_LAUNCH=ALWAYS` reste la métadonnée Expo par défaut, sans effet tant que ENABLED est faux

`expo-constants` préfère le manifeste Updates seulement hors lancement embarqué. Sans appareil, on ne peut pas lire `ExpoUpdates.isEmbeddedLaunch` sur le Pixel. Un ancien bundle OTA n’est **pas** établi. Il n’est pas exclu à 100 % tant que la console n’affiche pas l’origine du bundle.

## 5. Écart annoncé / affiché

| Source | SHA |
| --- | --- |
| Annonce vc8 / APK GitHub | `3fdb770cec2c3e60a596c7003fee56b36e28eac4` |
| Console Pixel après « install vc8 » | `78fd1dfd69881b86c850498b8efe093a1d99e010` |
| APK vc7 GitHub | `78fd1dfd69881b86c850498b8efe093a1d99e010` |

L’APK GitHub vc8 n’embarque pas le SHA vc7. L’écart vient du runtime Pixel, qui montrait encore l’identité vc7.

Facteurs de livraison qui ont rendu cet écart invisible :

- `versionName` reste `0.0.9` de vc7 à vc8.
- La console n’affichait pas le `versionCode` natif (`PackageManager` / `expo-application`).
- Un seul SHA, lu depuis la config JS, sans SHA natif d’asset, sans hash Hermes, sans origine du bundle.
- Une installation vc8 non appliquée se présente alors comme un échec SQLite.

Hypothèse restante, non observée sur l’appareil : l’installeur Android n’a pas remplacé le paquet (téléchargement vc7, install annulée, ou APK déjà en cache). Relancer l’app sans remplacement conserve vc7.

## 6. Correctif de livraison (vc9)

- Console : versionCode natif, SHA build natif (`assets/anychess-git-sha.txt`), SHA JS (`extra.gitSha`), SHA bundle Hermes embarqué, origine (`apk-embedded` / `expo-update` / `metro`).
- Gate `scripts/verify-rehearsal-apk.mjs` avant de considérer une APK publiable : package, versionCode, certificat, SHA natif = SHA config = HEAD, hash Hermes = asset, chaînes d’export/classification.
- Aucune modification du moteur SQLite dans cette passe.

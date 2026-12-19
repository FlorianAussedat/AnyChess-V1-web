# AnyChess SQLite Essai — compilation expérimentale P0

Sonde autonome. Ce n’est pas un usage quotidien. S2 reste fermé tant que P0 n’est pas validé sur le Pixel.

## Provenance

- Autorisation de compilation : GO P0, à partir de la PR #245, SHA `49637dca981a32c1548f061846a1caee67b29e13`.
- Ce SHA préparait l’isolation, mais son plugin de signature refusait seulement les clés étrangères. Il n’attachait pas de keystore dédié. Une release issue de ce SHA aurait été signée avec la clé debug Expo.
- SHA compilé : `b0491c9c033a6721d9ac4dcb26ce5f4daf63cea5`. Ce commit ajoute la signature dédiée, le hachage du bundle et la porte de vérification. Un commit suivant corrige seulement le vérificateur ; il ne change pas l’APK.
- Package `com.anychess.sqlitepreview`, versionName `0.0.9`, versionCode `1`, ABI `arm64-v8a`.
- Certificat SHA-256 : `29:69:7D:10:5D:F1:5D:86:B6:8E:43:C1:25:C0:76:F9:7F:16:76:AA:25:48:82:00:7A:C8:12:15:CA:0A:7E:83`.
- APK SHA-256 : `a405028a062d54ac0808f2dc7b2d48319b70c581e8e45f861290386fe2d25a05`.
- Bundle Hermes SHA-256 : `dddb1c7dc0b472ca5af0b04294058565afdaf425b0cd984cb100e3a5b2b28a2d`.
- Fichier : `AnyChess-SQLite-Essai-0.0.9-vc1.apk`.
- L’ancienne Preview, Supabase de production et les PR historiques ne sont pas modifiés.

## Contrôles de l’APK

- Manifeste fusionné : package isolé, label `AnyChess SQLite Essai`, schéma `anychesssqlitepreview`, `allowBackup=false`, `fullBackupContent=false`, règles d’extraction présentes.
- Règles compilées : cloud-backup et device-transfer excluent `root`, `file`, `database`, `sharedpref` et `external`.
- Signature dédiée, APK non debuggable, mises à jour Expo désactivées.
- Provenance : `assets/anychess-git-sha.txt` et `extra.gitSha` valent le SHA compilé.
- Entrée Metro : `sqlitePreview/entry.js`, 1331 modules.
- Le graphe statique de démarrage n’importe pas AsyncStorage. L’ouverture native passe le nom explicite `sqlitepreview-guest.db` et ne prend pas le détour de la base historique.
- Résidu : le bundle contient encore des chaînes historiques, et le paquet natif AsyncStorage est lié. Metro les inclut parce que `ExpoOpeningsSqlDatabase.open` conserve un import dynamique vers le runtime Rehearsal. Ce résidu doit être coupé avant S2. Il n’autorise aucun repli métier.

## Lien de téléchargement

La publication d’une GitHub Release durable est bloquée : le jeton GitHub de cet agent est en lecture seule. Le lien de Release sera ajouté quand un compte autorisé publiera le fichier vérifié. Ne pas installer une APK dont le SHA-256 diffère de celui ci-dessus.

## Recette Pixel P0

Laisser l’ancienne Preview installée. Ne pas désinstaller Preview. Ne pas restaurer de sauvegarde Preview dans cette sonde.

1. Télécharger uniquement l’APK `AnyChess-SQLite-Essai-0.0.9-vc1.apk`.
2. Vérifier avant installation : package `com.anychess.sqlitepreview`, nom `AnyChess SQLite Essai`, versionCode 1. Le certificat doit être celui publié avec l’APK, distinct des certificats Preview, Stable, Lab et Rehearsal.
3. Installer à côté de Preview. Les deux icônes doivent coexister.
4. Mode avion, premier lancement de SQLite Essai : état `created`, propriétaire `guest`, génération `1`, origine `native_blank_v1`, un identifiant d’espace.
5. Relire le diagnostic fichiers : `sqlitepreview-guest.db` présent, intention et marqueur validé présents. Le diagnostic ne doit pas ouvrir l’ancien stockage.
6. Forcer l’arrêt, relancer : état `reopened`, même identifiant d’espace.
7. Relancer avec Wi-Fi : aucun écran compte, aucune demande Supabase.
8. Ouvrir l’ancienne Preview : elle doit démarrer comme avant. Ses données ne doivent pas avoir changé.
9. Ne pas commencer S2. Ne pas activer SQLite sur Preview.

Échec attendu en protection, jamais en recréation silencieuse : base validée absente, schéma inconnu, ou identité incohérente. Dans ce cas, noter le motif et arrêter la recette.

## Hors recette P0

Compte, import PGN, sauvegarde, restauration, entraînement, score et écrans historiques restent indisponibles dans cette sonde.

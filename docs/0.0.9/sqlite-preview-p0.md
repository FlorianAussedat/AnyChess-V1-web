# AnyChess SQLite Essai — compilation expérimentale P0

Sonde autonome. Ce n’est pas un usage quotidien. S2 reste fermé tant que P0 n’est pas validé sur le Pixel.

## Provenance

- Autorisation de compilation : GO P0, à partir de la PR #245, SHA `49637dca981a32c1548f061846a1caee67b29e13`.
- Ce SHA préparait l’isolation, mais son plugin de signature refusait seulement les clés étrangères. Il n’attachait pas de keystore dédié. Une release issue de ce SHA aurait été signée avec la clé debug Expo.
- Le SHA compilé est celui du commit qui ajoute la signature dédiée, le hachage du bundle et la porte de vérification. Il est reporté avec l’APK.
- Package `com.anychess.sqlitepreview`, versionName `0.0.9`, versionCode `1`, ABI `arm64-v8a`.
- L’ancienne Preview, Supabase de production et les PR historiques ne sont pas modifiés.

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

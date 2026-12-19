# Mesure de saturation Pixel — avant toute réinitialisation

Les données actuellement présentes sur le Pixel de recette sont sacrifiables. Leur récupération personnelle n’est pas exigée. En revanche, **ne pas désinstaller ni réinitialiser avant d’avoir mesuré** l’installation défaillante. Cette mesure sert à comprendre la saturation pour les futurs utilisateurs.

L’APK vc32 installée ne contient pas encore le diagnostic autonome de cette branche. Aucun vc33 n’est compilé. La mesure doit donc se faire depuis l’extérieur, en lecture seule.

## Interdit pendant la collecte

- désinstallation, `adb uninstall`, clear data, reset
- VACUUM, compactage, changement de `journal_mode`
- suppression de fichiers, WAL, SHM ou caches
- augmentation de quota
- migration SQLite / activation des flags
- écriture Supabase de production

## Identité

```bash
adb shell dumpsys package com.anychess.preview | sed -n '1,80p'
```

Attendu : package `com.anychess.preview`, versionCode `32` si vc32 est toujours installée, certificat historique Preview.

## Copie privée

Les builds Preview release ne sont souvent **pas** debuggable. `run-as` peut échouer. Dans ce cas, consigner l’échec. Ne pas rooter l’appareil pour contourner.

```bash
EVIDENCE_DIR=/tmp/pixel-saturation \
  bash artifacts/mobile/ci/preview-overlay/measure-pixel-saturation-readonly.sh
```

Le script copie éventuellement `RKStorage` et `anychess_openings_v1.db` **hors de l’appareil**, puis ouvre la copie avec `mode=ro`. Il n’écrit pas sur le téléphone.

## Mesures à relever

- `PRAGMA page_size / page_count / freelist_count / max_page_count / journal_mode / quick_check`
- taille de `RKStorage`, `-wal`, `-shm`, `-journal`
- `COUNT`, octets de clés, octets de valeurs, plus grande valeur dans `catalystLocalStorage`
- volumes par famille anonymisée : blocs partagés, sauvegardes internes, workspaces, chunks historiques, autres
- taille de `anychess_openings_v1.db` et WAL
- présence éventuelle de `files/anychess-last-create.anychess` (inventaire seulement)

Comparer `page_count * page_size` au plafond configuré 32 Mio. Le plafond **effectif** de l’APK installée reste à confirmer ; 32 Mio est la valeur plugin, pas une mesure appareil.

## Après la mesure

Une désinstallation ou une réinitialisation pourra être autorisée pour les recettes suivantes. Elle n’est pas exécutée par cet agent. Les garanties de conservation pour les futurs utilisateurs restent celles du magasin de sauvegarde versionné, du diagnostic lecture seule et du plan de cycle de vie, pas de cette installation.

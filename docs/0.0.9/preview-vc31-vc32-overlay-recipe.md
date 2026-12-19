# Recette Android Preview vc31 → vc32

La campagne CI « Preview SQLite Upgrade Emulator » réinstalle la même APK Rehearsal. Elle ne qualifie pas l’overlay Preview.

## Conditions

- Deux APK distinctes : vc31 `0fe70aad` / SHA-256 `ebae83b6…` et vc32 `fc27c516` / SHA-256 `bdce6a99…`
- Package `com.anychess.preview`
- Certificat historique identique
- Transition effective 31 → 32
- Installation conservée, pas de désinstallation
- Historique accumulé sur vc31, stockage proche de la saturation
- Comparaison des contenus et identifiants, pas seulement des compteurs

Le gate d’identité est `artifacts/mobile/ci/preview-overlay/qualify-preview-overlay.mjs`.  
La recette appareil est `run-preview-overlay-recipe.sh`. Elle exige `CONTENT_IDS_BEFORE` et `CONTENT_IDS_AFTER`.

## État de cette VM

Pas de `/dev/kvm`, pas d’image émulateur, pas d’AVD, pas d’appareil ADB. La qualification émulateur **n’a pas été exécutée**. Le gate a seulement vérifié que les deux APK historiques sont distinctes, Preview, signées pareil, et de versionCodes 31 puis 32. La même APK vc32 présentée deux fois est refusée.

La recette Pixel vc32 précédente reste **non validée**. Les données actuelles du Pixel peuvent être mesurées puis, plus tard, réinitialisées. Cette recette d’overlay devra alors repartir d’une installation vc31 contrôlée, avec un jeu métier dont les identifiants sont comparés après passage à vc32.

Ne pas compiler de vc33 dans ce chantier. Codex contre-audite avant toute APK de récupération ou de diagnostic.

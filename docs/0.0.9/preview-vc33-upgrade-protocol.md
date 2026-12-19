# Protocole de mise à jour Preview entre deux APK distinctes

**Statut :** préparé, non exécuté. Aucune APK n’a été compilée. Aucune installation n’a été faite. Ce texte ne qualifie pas une mise à jour.

Le comparateur `artifacts/mobile/ci/preview-overlay/compare-overlay-content.mjs` refuse désormais les identifiants vides, `null` ou objets. Il n’examine toujours ni le fichier APK, ni le certificat, ni l’appareil.

Le workflow `.github/workflows/preview-sqlite-upgrade-emulator.yml` et `ci/preview-sqlite-upgrade/run-upgrade-recipe.sh` installent deux fois la même APK Rehearsal. Ce n’est pas une preuve de mise à jour Preview.

Le code source Preview reste à `versionCode` 32 dans `artifacts/mobile/lib/app/androidVariants.cjs`. Aucune paire 32 puis 33 n’existe.

## Entrées exigées, après autorisation seulement

1. Deux artefacts déjà produits et conservés tels quels : Preview `versionCode` 32 et Preview `versionCode` 33.
2. Empreintes SHA-256 des deux fichiers, distinctes.
3. SHA source attendu de chaque APK.
4. Package attendu `com.anychess.preview`.
5. Certificat Preview déjà épinglé. Ne pas re-signer.
6. ABI compatibles avec l’émulateur ou l’appareil. Si l’émulateur ne les accepte pas, utiliser un appareil compatible.

## Contrôles avant installation

| Contrôle | Refus |
| --- | --- |
| Même fichier fourni deux fois | `same_apk` |
| Même `versionCode` | `version_not_increased` |
| Package Rehearsal, Stable, Storage Lab ou autre | `wrong_package` |
| Certificat différent du certificat Preview épinglé | `wrong_certificate` |
| Identifiants de contenu vides, nuls, objets ou absents | `content_ids_empty` ou `content_ids_invalid` |
| SHA source ou empreinte binaire absents | `identity_missing` |

## Trajectoire

1. Installer la première APK. Créer des données fictives. Extraire des identifiants de contenu non vides et leurs empreintes. Conserver l’UID et un marqueur privé.
2. Appliquer `adb install -r` du second fichier, sans effacement.
3. Vérifier package installé, `versionCode` 33, même UID, marqueur conservé, contenus et empreintes observés, drapeaux SQLite OFF, puis redémarrage.
4. En parallèle, une trajectoire 31 → 32 → 33, un profil propre, une contrainte de quota distincte de la saturation disque, et des coupures ciblées.

Une étape non exécutée interdit le verdict de qualification. La fiche Pixel reste suspendue.
# Storage Rehearsal vc2 — Correctif démarrage `marker_missing`

## Symptôme (vc1 / Pixel 8 Pro)

Écran produit **Stockage protégé** — `Données antérieures sans version (marker_missing)`.
Console de recette et écrans produit inaccessibles. Installation Android OK.

## Causes démontrées (audit + leçons Lab vc2/vc3)

1. **`_layout.tsx` appelait `runStorageMigrations` avant `ensureProductRehearsalSession`.**  
   La session rehearsal est celle qui prépare l’espace synthétique ; le chemin produit Stable traitait donc un sandbox de recette comme une install produit ambiguë.

2. **Détection runtime trop fragile (régression Lab vc2).**  
   `isProductRehearsalRuntime()` ne lisait que `require('expo-constants').default` + `extra.productRehearsal`. Sous Hermes, `.default` peut manquer ; Lab vc2 a montré que `EXPO_PUBLIC_*` / Constants doivent être renforcés (package pin + `mod.default ?? mod` + client inliné).

3. **Inventaire SQLite** : `verifyDatabaseInventory` / présence non-fresh utilisaient surtout `anychess_openings_v1.db` alors que rehearsal résout `rehearsal-openings.db`.

4. **`assertLegacyLibrary` après publication** pouvait re-suspendre le consommateur historique alors que le parcours SQLite publié est le bon chemin rehearsal.

Ce n’était **pas** une bibliothèque personnelle de Florian : package isolé, données synthétiques.

## Corrections vc2

| Zone | Changement |
| --- | --- |
| Détection | `EXPO_PUBLIC_APP_CLIENT=rehearsal`, package `com.anychess.storage.rehearsal`, Constants `default ?? mod` |
| Boot | `bootstrapProductRehearsalWorkspace()` **avant** `startLocalWorkspace` / `runStorageMigrations` |
| Virgin / vc1 bloquée | Stamp contrôlé seulement si clés connues / sceau synthétique ; sinon blocage + diagnostic |
| Inventaire | Nom de DB résolu (`rehearsal-openings.db`) |
| Legacy | Skip `assertLegacyLibrary` **uniquement** si runtime rehearsal **et** backend `sqlite_v1` |
| UI | Bouton « Copier le diagnostic recette » sur Stockage protégé (lecture seule) |
| versionCode | **2** (même signature que vc1) |

Ordre de démarrage rehearsal :

1. Détecter le package / client rehearsal  
2. Classifier (virgin / stamped / blocked_vc1_synthetic / unknown)  
3. Stamp + guest si virgin ou vc1 synthétique reconnu  
4. `ensureProductRehearsalSession` (100 parties, publish, inject store)  
5. Écrans produit + console — **sans** hydrate cloud  

## APK vc2

| Champ | Valeur |
| --- | --- |
| Package | `com.anychess.storage.rehearsal` |
| Version / versionCode | `0.0.9` / `2` |
| Certificat SHA-256 | `20:18:EA:7F:58:52:F3:CD:D1:A0:1A:23:39:6A:E4:F1:CB:4B:BE:34:B5:09:B0:1B:A0:81:FB:7B:8B:D1:85:7F` (= vc1) |
| Git embarqué | voir livraison |
| Tag | `v0.0.9-storage-rehearsal-vc2` |
| Fichier | `AnyChess-Storage-Rehearsal-0.0.9-vc2.apk` |

## Non-régression

- Preview / Stable : `marker_missing` reste strict.  
- Storage Lab non modifié.  
- Point d’entrée produit conservé (pas `storageLab/entry.js`).  
- Validation physique Android : **toujours en attente de Florian**.

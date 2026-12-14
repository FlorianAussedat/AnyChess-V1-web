# 02C · préparation de la recette Android isolée (passe 6)

Aucun APK dans cette passe. Storage Lab vc13 non modifié. `ANDROID_PRODUCT_REHEARSAL = false` dans les variantes distribuées.

## Cible isolée (configurée)

Constantes : `artifacts/mobile/lib/gameLibrary/sqlite/androidRehearsalPrep.ts`  
Variante Expo / EAS : `resolveAndroidVariant('rehearsal')` + profil `eas.json` → `rehearsal`.

| Élément | Valeur |
|---|---|
| applicationId | `com.anychess.storage.rehearsal` |
| scheme | `anychessstoragerehearsal` |
| versionCode | 1 (indépendant de Stable 8 / Preview 30 / Lab 13) |
| répertoire de données (hint) | `anychess-rehearsal` |
| DB openings | `rehearsal-openings.db` |
| DB score | `rehearsal-score-<owner>.db` |
| préfixe AsyncStorage (hint) | `anychess.rehearsal.` |
| `extra.productRehearsal` | `true` (uniquement cette variante) |
| réseau / Supabase / cloud sync | désactivés dans `extra` |
| entry | produit (pas Storage Lab) ; sans `withReleaseSigning` ; `withoutCredentials` |
| services | `ensureProductRehearsalSession` → `ProductStorageBundle` → écrans via `getActiveGameLibraryStore()` |

## Surfaces d’activation interdites

`EXPO_PUBLIC_ENABLE_LIBRARY_SQLITE`, `EXPO_PUBLIC_ANDROID_PRODUCT_REHEARSAL`, deep links `enable-sqlite-migration` / `product-rehearsal` ne doivent pas pouvoir activer une migration réelle. La constante compilée `ANDROID_PRODUCT_REHEARSAL=false` et le filtre package restent les verrous sur Stable/Preview/Dev.

## Harnais physique

`physicalRehearsal.ts` : frontiers `before_prepare` … `after_finalize`, `armPhysicalBreakpoint` / `maybeForceCloseAt`, `verifyIndependentlyAfterReopen`, rapport `anychess.product-rehearsal.report.v1` (anonymisé). Accroché dans `workspaceRecovery` aux phases prepare / publish / score / finalize.

## Checklist logicielle

`inspectAndroidRehearsalPrep({ expoVariantWired: true })` attend :

- `expoVariantWired`, `screensInjected`, `scorePrefsGated`, `physicalHarnessReady` = true
- `apkBuilt` = false
- blocker restant : décision utilisateur pour construire l’APK

## Blocages restants avant construction d’APK

1. Accord explicite de Florian.
2. Exécution de la [checklist Pixel passe 6](lot02c-pixel-checklist.md) après install.

## Non-objectifs

- Pas de second moteur de migration productif.
- Pas de modification Storage Lab.
- Pas d’activation sur installations existantes.
- Pas d’APK sans accord.

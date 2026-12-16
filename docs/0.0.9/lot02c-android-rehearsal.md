# 02C · recette Android isolée — Storage Rehearsal

APK vc2 livrée (correctif démarrage). Storage Lab vc13 non modifié. `ANDROID_PRODUCT_REHEARSAL = false` dans les variantes distribuées.

Livraison : [lot02c-product-rehearsal-vc2.md](lot02c-product-rehearsal-vc2.md) · Boot fix : [lot02c-product-rehearsal-vc2-boot-fix.md](lot02c-product-rehearsal-vc2-boot-fix.md) · Protocole : [lot02c-product-rehearsal-pixel-protocol.md](lot02c-product-rehearsal-pixel-protocol.md).

## Cible isolée

Constantes : `artifacts/mobile/lib/gameLibrary/sqlite/androidRehearsalPrep.ts`  
Variante Expo / EAS : `resolveAndroidVariant('rehearsal')` + profil `eas.json` → `rehearsal`.

| Élément | Valeur |
|---|---|
| applicationId | `com.anychess.storage.rehearsal` |
| scheme | `anychessstoragerehearsal` |
| version / versionCode | `0.0.9` / `2` (indépendant de Stable 8 / Preview 30 / Lab 13) |
| répertoire de données (hint) | `anychess-rehearsal` |
| DB openings | `rehearsal-openings.db` |
| DB score | `rehearsal-score-<owner>.db` |
| préfixe AsyncStorage (hint) | `anychess.rehearsal.` |
| `extra.productRehearsal` | `true` (uniquement cette variante) |
| réseau / Supabase / cloud sync | désactivés (`extra` + Metro offline + hydrate skip) |
| allowBackup | `false` |
| updates | `enabled: false` |
| entry | produit (pas Storage Lab) ; signature `withRehearsalSigning` |
| services | `ensureProductRehearsalSession` → `ProductStorageBundle` → écrans via `getActiveGameLibraryStore()` |
| console | `/rehearsal` + bandeau « Recette — données synthétiques » |

## Surfaces d’activation interdites

`EXPO_PUBLIC_ENABLE_LIBRARY_SQLITE`, `EXPO_PUBLIC_ANDROID_PRODUCT_REHEARSAL`, deep links `enable-sqlite-migration` / `product-rehearsal` ne doivent pas pouvoir activer une migration réelle. La constante compilée `ANDROID_PRODUCT_REHEARSAL=false` et le filtre package restent les verrous sur Stable/Preview/Dev.

## Harnais physique

`physicalRehearsal.ts` : frontiers `before_prepare` … `after_finalize`, armement depuis la console UI, `verifyIndependentlyAfterReopen`, rapport anonymisé.

## Non-objectifs

- Pas de second moteur de migration productif.
- Pas de modification Storage Lab.
- Pas d’activation sur installations existantes.
- Pas de validation physique déclarée sans exécution Pixel.

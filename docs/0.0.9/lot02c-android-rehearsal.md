# 02C · préparation de la recette Android isolée (passe 5)

Aucun APK dans cette passe. Storage Lab vc13 non modifié. `ANDROID_PRODUCT_REHEARSAL = false`.

## Cible future

Constantes et checklist : `artifacts/mobile/lib/gameLibrary/sqlite/androidRehearsalPrep.ts`

| Élément | Valeur préparée |
|---|---|
| applicationId | `com.anychess.storage.rehearsal` |
| répertoire de données | `anychess-rehearsal` |
| DB openings | `rehearsal-openings.db` |
| DB score | `rehearsal-score.db` |
| préfixe AsyncStorage | `anychess.rehearsal.` |
| réseau / Supabase | désactivés pour la recette |
| credentials réels | interdits |
| services | réutiliser `productStorageServices` / GameLibraryStore / CloudSyncEngine isolé |

## Surfaces d’activation interdites

`EXPO_PUBLIC_ENABLE_LIBRARY_SQLITE`, `EXPO_PUBLIC_ANDROID_PRODUCT_REHEARSAL`, deep links `enable-sqlite-migration` / `product-rehearsal` ne doivent pas pouvoir activer une migration réelle. La constante compilée reste le verrou.

## Blocages restants avant APK de recette

1. Brancher le package / data dir isolés dans la config Expo (sans bump Stable/Preview).
2. Injecter `ProductStorageBundle` dans les écrans bibliothèque / lecteur / analyseur.
3. Points d’arrêt de fermeture forcée sur les frontières restore / score / publication.
4. Vérification indépendante après réouverture + rapport anonymisé.
5. Démonstration native que la barrière commune bloque score et préférences pendant une restore.

## Non-objectifs

- Pas de second moteur de migration.
- Pas de modification Storage Lab.
- Pas d’activation sur installations existantes.

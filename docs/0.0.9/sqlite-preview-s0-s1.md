# AnyChess SQLite Essai — lots S0 et S1

Chantier indépendant de la Preview historique. Aucune compilation APK, fusion, activation SQLite de Preview, ni écriture Supabase de production.

## Base

- SHA de départ : `72df70e193a62a04421c2a9d03d69aff38d48b02` (`cursor/storage-chantier-d2-d7-7282`, tête de la PR #242).
- `major-update/0.0.8` (`9ee178cb`) ne contient ni bibliothèque SQLite 02B, ni Lab, ni Rehearsal.
- `major-update/0.0.9` (`6761a35e`) s’arrête à la fusion de #229 (02B) et n’inclut pas 02C, Lab, Rehearsal, imports ni restauration.
- #239 (`9fb9928d`) prépare la Preview vc32, sans les preuves D1–D7 ni le capital réutilisable complet.
- La branche de travail est `cursor/sqlite-preview-s0-s1-2544`. Elle part de #242 sans empiler de commits sur cette branche.

## Architecture

Variante `sqlitepreview` :

- package `com.anychess.sqlitepreview`
- nom visible `AnyChess SQLite Essai`
- schéma `anychesssqlitepreview`
- fichier métier unique `sqlitepreview-guest.db`
- entrée JS exclusive `sqlitePreview/entry.js`, sans `expo-router` ni `app/_layout.tsx`
- Metro hors ligne : URL Supabase, DeepL et domaine produit retirés
- `allowBackup: false` et règles d’extraction Android préparées dans le plugin ; le manifeste fusionné se vérifie à l’étape de build, encore non autorisée

S1 crée l’espace invité par une origine SQL native `native_blank_v1`. La preuve n’est pas une ligne `migration_operations`, ni `fixture.02c`, ni une identité Rehearsal. Les tables d’ouvertures et de bibliothèque 02B sont installées dans le même fichier. `library.active_backend` reste `async_v1` tant que S2 n’a pas branché les stores produit : ce marqueur n’autorise aucun repli AsyncStorage dans cette variante.

Réouverture : même `space_id`, propriétaire `guest`, génération `1`. Création interrompue : reprise de l’intention. Base validée absente, schéma inconnu, propriétaire inattendu ou identité incohérente : protection. Aucune suppression, aucune réparation destructive, aucun repli KV.

Le diagnostic lit seulement la présence et la taille des fichiers. Il n’ouvre pas la connexion métier.

## Hypothèses historiques rencontrées

- `publishedStore` exige une preuve de migration et une identité KV.
- `publishedAdmission` exige `fixture.02c` hors Preview activée.
- `ensureGameLibrarySchema` installe la bibliothèque sans l’activer.
- `createSqliteGameLibrary` refuse un backend déjà activé.
- `activeLibraryStore` retombe sur le singleton historique si aucun store n’est injecté.
- Le bootstrap Rehearsal fabrique une bibliothèque KV synthétique puis la migre.
- `ExpoOpeningsSqlDatabase.open()` sans nom explicite peut être redirigé vers la base Rehearsal. La sonde ouvre toujours `sqlitepreview-guest.db`.

Ces chemins restent inchangés. S2 devra introduire une admission « créé nativement » avant de brancher les écrans.

## Dépendances historiques résiduelles

Le binaire Expo embarque encore le module AsyncStorage et `expo-sqlite`. La variante ne doit pas les appeler au démarrage. Les quatre stores produit à accès direct (`favoritesStore`, `platformUsernamePrefs`, `treeUiPrefs`, `openingLibrarySortStore`) ne sont pas chargés par l’entrée S1. Ils restent à isoler avant S2.

`productStorageServices`, `publishedStore` et le singleton `getOpeningsSqliteDb` ne participent pas à cette sonde.

## P0 Pixel

La recette physique et la provenance de l’APK sont dans `docs/0.0.9/sqlite-preview-p0.md`. Les exigences futures d’isolation des sessions et de durabilité des sauvegardes sont dans `docs/0.0.9/sqlite-preview-future-requirements.md`. S2 reste fermé avant validation physique de P0.

## Mesures Node de cette livraison

- Typecheck mobile : succès.
- `pnpm test:sqlite-preview` : 23 succès, 0 échec.
- `pnpm test:game-library-sqlite` : 287 succès, 0 échec.
- Suite principale mobile : 3184 succès, 0 échec, 0 annulation.
- `pnpm typecheck` workspace : échec préexistant de `@workspace/api-server` (`TS5097`), identique sur le SHA de départ. Hors périmètre.

Ces mesures Node ne qualifient ni Expo SQLite natif, ni le manifeste Android, ni le Pixel.

## Compilation

Le GO de compilation P0 a été donné ensuite. La première APK reste une sonde. Les tests Node ne qualifient pas Android.

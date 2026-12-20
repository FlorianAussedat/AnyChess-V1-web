# AnyChess SQLite Essai — livraison pour contre-audit

Branche `cursor/sqlite-independent-s0bis-2544`. Base de départ : `cursor/sqlite-preview-s0-s1-2544` à `cf8114c80e3b88a04cc8c92c9273849ea8b9d460`.

Aucune compilation APK nouvelle. Aucune fusion. Aucune écriture Supabase de production. Aucune migration de données personnelles. L’APK P0 déjà compilée reste la seule preuve appareil disponible, et elle n’a pas été republiée.

## Preuves P0 conservées

- APK SHA-256 `a405028a062d54ac0808f2dc7b2d48319b70c581e8e45f861290386fe2d25a05`
- SHA compilé `b0491c9c033a6721d9ac4dcb26ce5f4daf63cea5`
- Package `com.anychess.sqlitepreview`, versionCode 1
- Certificat `29697d105df15d86b68e43c125c076f97f1676aa254882007ac81215ca0a7e83`
- Bundle `dddb1c7dc0b472ca5af0b04294058565afdaf425b0cd984cb100e3a5b2b28a2d`

Ces preuves décrivent l’APK antérieure. Elles ne qualifient pas le code de cette branche. Aucun essai Pixel n’a été fait.

## S0 bis

- `ExpoSqlDatabase.openExplicit` ouvre un nom explicite et n’importe pas le runtime Rehearsal.
- Le DDL d’ouvertures est dans `installOpeningsDdl.ts`, sans `StorageKeys`.
- Le graphe de démarrage est contrôlé par `sqlitePreviewGraph.test.ts`.
- Une paire de variantes incohérente est refusée par `sqlitePreviewEnv.cjs` dans `app.config.js` et Metro.
- Metro refuse AsyncStorage, expo-router, le Lab, Rehearsal et le cloud si ces modules sont demandés pendant un bundle sqlitepreview.

Le graphe Node ne prouve pas le contenu d’un futur bundle Hermes.

## S1 bis

L’admission distingue présence, absence certaine et état inconnu. Un marqueur vide, une identité contradictoire, un schéma altéré, une ligne d’un autre espace, un sidecar orphelin et `async_v1` après publication passent en protection. La création native exige `sqlite_v1`. L’UUID vient de `expo-crypto`. Le diagnostic ne crée plus de dossier et il est borné à 2 secondes. Les démarrages concurrents sont sérialisés.

## S2

Sous Node, un dossier, un PGN synthétique et une partie sont écrits dans une transaction, puis relus après fermeture et réouverture. L’écran de la sonde affiche ce parcours. Les écrans historiques ne sont pas branchés. Aucun singleton AsyncStorage n’est utilisé par ce parcours.

## C2

`SessionAuthority` sérialise l’ouverture, le ticket et la transition. Un ticket de A est refusé après le passage à B. Si une remise de B est en cours, A n’est pas republié avant la libération du bail. `sessionCatalog.ts` conserve installation, propriétaire, espace, génération et epoch dans une base distincte. Ce catalogue Node n’est pas encore le coordinateur Android. Il n’y a pas de ContentProvider, ni de preuve SAF.

## Sauvegarde

Sous Node, une génération est copiée par `VACUUM INTO` vers un répertoire neuf, contrôlée, puis publiée. La génération précédente reste lisible. La restauration écrit une quarantaine et revérifie l’empreinte. Ce n’est pas `backupDatabaseAsync`, et la durabilité Android n’est pas prouvée.

## Tests

`pnpm run test:sqlite-preview` : 34 réussis, code 0.
`tsc -p tsconfig.json --noEmit` dans `artifacts/mobile` : code 0.

## Verdict

GO Node pour S0 bis, S1 bis et le parcours S2 synthétique.
NO-GO appareil, NO-GO C2 natif, NO-GO sauvegarde Android, NO-GO branchement des écrans historiques.
La prochaine compilation APK reste soumise à validation.

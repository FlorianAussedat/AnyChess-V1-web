# AnyChess 0.1.0 — Lot 02 : consolidation et simplification

Base de référence : `3f7311a2deb2d18808e21d062d5ec1165e2b1f24`, SHA compilé dans la vc9 de la PR #258.

Ce lot prépare la lignée 0.1.0. Il ne compile aucune APK, ne fusionne rien, ne supprime aucun compte distant, n’intervient pas sur Supabase de production et n’active pas le cloud.

## Inventaire avant / après

| Mesure | Avant (`3f7311a2`) | Après |
| --- | --- | --- |
| Fichiers suivis | 2982 | 2915, hors artefacts de build non suivis |
| Variantes Android actives | Stable, Dev, Preview, standalone, Storage Lab, Rehearsal, SQLite Essai | AnyChess Preview et AnyChess Dev |
| Entrée JavaScript | `index.js` choisissait encore l’ancien bootstrap selon la variante | `index.js` exige l’identité SQLite puis charge `sqlitePreview/entry.js` |
| Diagnostic stockage | indicateurs de l’ancien stockage | tailles SQLite, WAL, SHM, espace libre, inventaire, intégrité, connexions, sauvegardes, durées |

Les références utiles sont archivées sur le SHA de base, avant suppression :

- `archive/sqlitepreview-vc9-3f7311a2`
- `archive/preview-vc32`
- `archive/storagelab-vc13`
- `archive/rehearsal-vc11`

## Architecture cible préparée

AnyChess Preview (`com.anychess.preview`, version `0.1.0`, `versionCode` 33) reste l’APK autonome de qualification. Le `versionCode` 33 permet une superposition de l’ancienne Preview vc32. La signature Preview existante est conservée.

AnyChess Dev (`com.anychess.dev`, version `0.1.0`, `versionCode` 1) reste le client de développement.

Les deux variantes partagent le socle SQLite qualifié : mêmes noms de bases `sqlitepreview-guest.db`, `sqlitepreview-session.db` et `sqlitepreview-account-*.db`, même routeur `sqlitePreview/app`, mêmes extras `sqlitePreview`, `asyncStorageDisabled`, `supabaseDisabled` et `cloudSyncDisabled`. Les espaces de données restent distincts par paquet Android (`dataSpace` `preview` ou `dev`).

Le workflow manuel Preview APK décrit encore la lignée 0.0.9 / vc32 et le chargement d’un environnement EAS Supabase. Il n’est pas déclenché par cette PR. Il devra être révisé avant la prochaine compilation Preview. Ce lot ne le lance pas.

## Supprimé

Supprimé parce que l’application n’a pas d’utilisateur réel et que ces chemins ne sont plus des variantes actives :

- arbres Storage Lab, écran, plugins, module mémoire suivi, script de banc et script `test:storage-lab` ;
- écrans et plugins Rehearsal, fichiers `.env.storagelab`, `.env.rehearsal`, `.env.sqlitepreview` ;
- workflows émulateur Rehearsal et mise à niveau SQLite Preview ;
- résolution des variantes `stable`, `standalone`, `storagelab`, `rehearsal` et `sqlitepreview`.

Le script local d’APK n’accepte plus que `development`. Preview reste sur le profil EAS. Aucune de ces commandes n’a été exécutée pour produire une APK.

## Conservé

Conservé parce qu’un module encore appelé, ou le lot 03, en dépend :

- Stockfish et les moteurs historiques, commandes vocales FR/EN, parties, ouvertures, entraînements, records, statistiques, progressions, paramètres, profils et avatars ;
- comptes locaux, confirmation par e-mail et réinitialisation du mot de passe. Les bundles Preview et Dev retirent l’URL de confirmation et les clés Supabase. Les tests des adaptateurs d’authentification restent exécutables lorsqu’une URL de fixture est fournie ;
- sauvegardes locales SQLite et isolation des propriétaires ;
- `runStorageMigrations`, l’ancien coffre `.anychess` et les modules Rehearsal encore importés par la bibliothèque, les sauvegardes personnelles et les tests conservés. Ils ne sont plus sur le chemin de démarrage SQLite ;
- les constantes de paquets historiques encore lues par des tests d’identité.

L’absence de migration des anciennes données ne retire pas ces fonctions.

## Diagnostic SQLite

L’écran `diagnostic-stockage` des deux variantes mesure :

- la taille physique de chaque base, et de ses fichiers WAL et SHM ;
- l’espace disque disponible, via `expo-file-system/legacy` ;
- l’inventaire métier, `PRAGMA integrity_check`, l’état de connexion et le catalogue de sauvegarde ;
- la durée des opérations importantes.

Une mesure impossible est nommée `unavailable`. Elle n’est pas remplacée par zéro. Un fichier absent est indiqué `absent`.

## Réserves, sans nouveau chantier

- Le calcul des séries de puzzles reste celui de `applyStreakResult`. La réserve fonctionnelle du lot 01 est destinée à une refonte de progression de type Elo.
- Un léger ralentissement tactile après import Lichess reste observé et n’est pas traité ici.
- L’adaptateur de test Node `NodeOpeningsSqlDatabase` exécute `COMMIT` dès que la profondeur de transaction revient à zéro. La gestion d’un COMMIT différé reste une réserve de cet adaptateur.
- Le registre de déduplication des tentatives conserve au plus 200 identifiants (`MAX_ATTEMPT_IDS`). Au-delà, un ancien identifiant peut sortir du registre.

## Validation

- `pnpm run typecheck` dans `artifacts/mobile` : code 0, y compris `tsconfig.tests.json`. L’erreur TypeScript préexistante de `sqlitePreviewS0.test.ts` ne se reproduit plus.
- `pnpm run typecheck` à la racine s’arrête sur des erreurs préexistantes hors de ce lot : `artifacts/api-server` TS5097 et `artifacts/mockup-sandbox` incompatibilité de types React. Aucun fichier de ces paquets n’a été modifié. `typecheck:libs` et le typecheck `scripts` passent.
- `pnpm run test:sqlite-preview` : 165 réussites Node, puis 7 réussites Metro, code 0.
- `pnpm run test:game-library-sqlite` : 287 réussites, code 0.
- `pnpm test` dans `artifacts/mobile` : 3217 réussites, code 0.
- `node scripts/check-preview-build.mjs --local` : identité Preview hors ligne vérifiée.
- Bundles Android `expo export:embed`, sans APK :
  - Preview : 2 881 modules, 19 317 437 octets, SHA-256 `d031352c18d9fe19821036d46cd6338e48e5695856d5d763c1181241018cb44a`, client `preview`, variante `preview` ;
  - Dev : 2 881 modules, 19 317 413 octets, SHA-256 `6572e3610dfe5b75b23d90467d5d1f83f3793f215546a8bf8ff1e293794e7792`, client `dev`, variante `development`.
  - Les deux bundles contiennent `sqlitepreview-guest.db`, pas `StorageLabScreen`, et pas l’hôte Supabase de production.
- Le cache Babel inclut désormais la variante, pour qu’un bundle Preview ne soit pas réutilisé pour Dev.

Le lot 03, authentification réelle, reste une intervention séparée.

# AnyChess 0.1.0 — Lot 02 bis : environnements Android définitifs

Base : `544caa596467c5db32f72af19c18cba9d917c668`.

SHA des sources d’identité : `79a2566a0617b3bba1a46528d13600400bd95b84`. Le SHA exact de la PR est le commit de tête après publication de ce rapport.

Ce lot ouvre une nouvelle lignée Android. Il ne compile aucune APK, ne fusionne rien, ne migre aucune donnée, n’intervient pas sur Supabase et ne renomme aucune base SQLite.

## Identités

| Champ | AnyChess Preview | AnyChess Dev |
| --- | --- | --- |
| Package | `com.anychess.next.preview` | `com.anychess.next.dev` |
| Scheme | `anychessnextpreview` | `anychessnextdev` |
| Slug Expo | `anychess` | `anychessnextdev` |
| Scheme Metro | aucun | `exp+anychessnextdev` |
| Version | `0.1.0` | `0.1.0` |
| versionCode | `1` | `1` |
| Client | APK autonome | Expo Development Client |

Les anciens packages `com.anychess.preview` et `com.anychess.dev` sont abandonnés. Aucune migration de comptes n’est prévue. Les deux applications peuvent coexister avec les anciennes installations.

Les métadonnées sont centralisées dans `artifacts/mobile/lib/app/androidIdentity.cjs`. Les configs Expo, EAS, Metro, vérificateurs et workflow Preview lisent cette lignée.

Le socle SQLite est inchangé : `sqlitepreview-guest.db`, `sqlitepreview-session.db`, `sqlitepreview-account-*.db`, routeur `sqlitePreview/app`, extras `sqlitePreview`, `supabaseDisabled`, `cloudSyncDisabled`, `asyncStorageDisabled`.

## Signatures

Chaque variante a un keystore dédié, distinct, créé localement. Le dépôt ne contient que l’empreinte publique :

- Preview : `signing/next-preview-release-cert.json`, alias `anychess-next-preview`, SHA-256 `93:68:95:39:C5:DF:31:60:47:0B:C5:A0:BC:D0:EF:3A:6B:E2:FA:5B:8D:29:30:36:E1:E0:E1:2E:74:35:A3:4B`
- Dev : `signing/next-dev-release-cert.json`, alias `anychess-next-dev`, SHA-256 `E8:AD:84:86:E7:CD:21:56:E8:73:32:A3:2A:F5:D2:BE:BD:45:9A:40:9A:0C:EF:89:1A:5A:2A:06:62:56:D4:56`

Les keystores et mots de passe restent dans `artifacts/mobile/.signing/`, ignoré par Git. Le keystore Preview historique EAS `iojq1fDJAw` et le certificat `83:CB:68:63:…:31:2C` n’ont pas été modifiés. Les anciennes clés n’ont pas été supprimées.

Avant une compilation autorisée, les secrets Preview dédiés devront être déposés dans GitHub Actions :

- `ANYCHESS_NEXT_PREVIEW_KEYSTORE_BASE64`
- `ANYCHESS_NEXT_PREVIEW_STORE_PASSWORD`
- `ANYCHESS_NEXT_PREVIEW_KEY_ALIAS`
- `ANYCHESS_NEXT_PREVIEW_KEY_PASSWORD`

## Preview

Le workflow `.github/workflows/preview-apk.yml` cible la lignée 0.1.0, versionCode 1, package `com.anychess.next.preview`. Le profil EAS est hors ligne : pas d’URL Supabase, pas de clé anon, pas d’URL de confirmation. `credentialsSource` est `local`.

Les contrôles conservés : refs de confiance, certificat dédié, SHA Git embarqué, SHA-256 de l’APK, provenance, refus de republication. Les vérificateurs lisent `signing/next-preview-release-cert.json`.

Preview reste autonome : le bundle JS est embarqué, Metro n’est pas requis, les modules Development Client sont exclus uniquement pour cette variante.

## Dev

AnyChess Dev est un vrai Development Client. L’exclusion globale des modules `expo-dev-client` a été retirée de `package.json`. Preview les exclut via sa config Expo, `react-native.config.js` et le plugin Gradle `withStandaloneAutolinking`. Dev conserve Fast Refresh et le chargement Metro.

Le certificat debug Expo historique n’est plus exigé. La signature Dev dédiée sera utilisée à la prochaine compilation autorisée. Le script local n’embarque plus le JS dans l’APK Dev.

Metro se lance avec `pnpm run dev` dans `artifacts/mobile`. Le processus verrouille l’identité Dev et refuse un environnement Preview. Le tunnel est actif par défaut, y compris depuis un environnement Cursor distant. La procédure Pixel est dans `docs/0.1.0/dev-metro-pixel.md`.

## Lot 03

Les slots distants restent vides et distincts :

- Dev : `.env.development.example`, retour `exp+anychessnextdev`, package `com.anychess.next.dev`
- Preview : `.env.preview.example`, retour `anychessnextpreview`, package `com.anychess.next.preview`

Les sources locales de confirmation (`outcome.ts`, `site/auth/confirm.html`) ouvrent désormais ces schemes. Aucun projet Supabase n’a été créé. Aucun service distant n’a été modifié. La page Netlify déjà en ligne n’est pas redéployée par ce lot.

## Validation

- `expo config` Preview : `com.anychess.next.preview`, scheme `anychessnextpreview`, slug `anychess`, projectId `f42b44f4-73ce-4752-82d9-38d12f094d55`, `0.1.0`, versionCode 1, sans `expo-dev-client`.
- `expo config` Dev : `com.anychess.next.dev`, scheme `anychessnextdev`, slug `anychessnextdev`, sans projectId, `0.1.0`, versionCode 1, avec `expo-dev-client`. Metro local uniquement.
- `node scripts/check-android-autolinking.mjs` : Dev resolve contient les 4 modules Development Client ; Preview resolve les contient encore tant que l’exclusion Gradle n’est pas appliquée, puis les perd avec la même liste d’exclusion que le build Preview.
- `node scripts/check-android-pipeline.mjs` : workflow, EAS, identités et vérificateurs alignés.
- `pnpm run typecheck` : code 0.
- `pnpm run test:sqlite-preview` : 166 Node + 7 Metro.
- `pnpm run test:game-library-sqlite` : 287.
- `pnpm test` : 3218 réussites.
- Bundles Android `expo export:embed`, sans APK :
  - Preview : 2 881 modules, 19 317 628 octets, SHA-256 `0cdb51da7f81ba2b9377d81211e2d52e58d62112dd2bd2cf3140da8f4ad5b1cf`
  - Dev : 3 009 modules, 23 575 775 octets, SHA-256 `641d0532c2cfcfbe6fe7adb2b079468d1b72ef20eed5376ba7a55a4dac50b2bc`
  - Les deux contiennent `sqlitepreview-guest.db`, pas `StorageLabScreen`, pas l’hôte Supabase de production.

La recette physique est préparée dans `docs/0.1.0/lot02bis-physical-recipe.md`. Elle attend l’autorisation de compilation.

## Hors de ce lot

Aucune APK. Aucune fusion. Aucune migration historique. Aucune intervention Supabase. Aucun nouvel audit général de SQLite.

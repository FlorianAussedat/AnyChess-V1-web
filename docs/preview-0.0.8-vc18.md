# AnyChess Preview 0.0.8 — versionCode 18

Recentrage pédagogique des statistiques d’ouvertures (#180 + #181) sur `major-update/0.0.8`.

Branche : `major-update/0.0.8`  
SHA build : `7df3707b03e318ab20b5dae4406bd945055a4164`

| Champ | Valeur |
|-------|--------|
| Téléchargement durable | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.8-preview-7df3707/AnyChess-Preview-0.0.8-vc18-7df3707.apk |
| Prerelease | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/tag/v0.0.8-preview-7df3707 |
| EAS | https://expo.dev/accounts/anychess/projects/anychess/builds/be2ecb9f-2c06-4683-a132-6848bcb6567f |
| Package | `com.anychess.preview` |
| VersionName | `0.0.8` |
| versionCode | **18** (succède vc17 `5c2ddc6`) |
| Taille | 201M (209793216 octets) |
| SHA-256 APK | `46cb9aa4422c4ff9e97bb0e8db188abe7635e072778fbd389e7d4feab5758d09` |
| Certificat SHA-256 | `83:CB:68:63:05:0B:87:CD:BE:4C:52:91:26:F4:0D:F2:91:0A:23:58:C9:D0:FF:03:F8:02:44:22:1E:D7:31:2C` |

## Contenu intégré

| PR | SHA source | Sujet |
|----|------------|-------|
| #180 | `d43e5a1` | Fiabilisation collecte / taux unifiés / simplification UX |
| #181 | `ebc1f77` | Compagnon pédagogique : 4 résultats, historique, détail erreurs, ressenti |
| #179 (déjà en vc17) | `5c2ddc6` | SQLite natif + diagnostics import |

JS + Stockfish + Vosk FR/EN + `libexpo-sqlite.so` embarqués ; autonome hors Metro.  
Installable **par-dessus** Preview vc17 (même certificat EAS).  
**Aucun reset** des données à l’upgrade vc17 → vc18 (schema stats v1 additif).

## Validations locales (SHA `7df3707`)

- `npm run typecheck` ✅
- `npm test` **2582** pass / 0 fail
- Tests ciblés classification / détail / feeling / wiring / previewVariant ✅
- `check-preview-build.mjs --local` ✅
- aapt / apksigner / assets (bundle, vosk FR/EN, stockfish, expo-sqlite) ✅
- Téléchargement release GitHub 302 → APK ✅

## Audit PR ouvertes (non intégrées)

Non validées / hors périmètre — **non fusionnées** : #178 (conflits, déjà partiellement dans #179), #177/#175 (stacks pédagogiques antérieures, remplacées par #180/#181), #172 (draft, conflits), #152/#151 (APK/signing anciens), #147/#118 (autres bases).

## Attention recette Pixel

Checklist détaillée : `docs/openings-stats-pedagogy-companion-pixel-checklist-0.0.8.md`  
+ scénarios fiabilité : `docs/openings-stats-reliability-ux-pixel-checklist-0.0.8.md`

Points de vigilance :

- Catégorie **Avec aide** réservée (indices non émis aujourd’hui dans Recite/Play) — support technique présent, légende masquée si 0.
- Anciennes tentatives sans détail de coups : message « détail non disponible ».
- Validation réelle Android (Pixel 8 Pro) encore manuelle.

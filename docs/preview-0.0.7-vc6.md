# AnyChess Preview 0.0.7 — versionCode 6

## Stratégie

Preview devient la version de test principale (y compris hors ligne).
AnyChess Dev reste dans le dépôt pour usage ultérieur ; pas de rebuild Dev systématique.

## Contenu

Branche : `cursor/preview-0.0.7-vc6-252d` (base `major-update/0.0.7`)  
SHA embarqué : `2348c8f57719bd31c534452abc72d81100f67173`

Intègre :

- PR #136 — correctif chargement modèle Vosk (vérif arbre, réparation, états UI)
- PR #137 — harmonisation sélecteur mascottes (7 modes, grille 3 cols)

## APK

| | |
|---|---|
| Téléchargement durable | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.7-preview-2348c8f/AnyChess-Preview-0.0.7-vc6-2348c8f.apk |
| Prerelease | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/tag/v0.0.7-preview-2348c8f |
| Build EAS | https://expo.dev/accounts/anychess/projects/anychess/builds/7f618531-ae81-4962-a88e-7a476b92d13f |

## Identité Android

| | |
|---|---|
| Package | `com.anychess.preview` |
| versionName | `0.0.7` |
| versionCode | **6** (succède au Preview distribué en versionCode **5**) |
| Projet EAS | `@anychess/anychess` · `f42b44f4-73ce-4752-82d9-38d12f094d55` |
| Signature | keystore Preview EAS **existant** (ne pas régénérer) |
| SHA-256 | `83:CB:68:63:05:0B:87:CD:BE:4C:52:91:26:F4:0D:F2:91:0A:23:58:C9:D0:FF:03:F8:02:44:22:1E:D7:31:2C` |
| Vosk | `lib/arm64-v8a/libvosk.so` + `modelTreeOk` / `diagnoseAll` dans le DEX |

Mise à jour : installer **par-dessus** Preview (ne pas désinstaller) pour conserver données et modèles Vosk.

## Hors périmètre

- Pas de merge sur `main`
- Stable / Supabase / Netlify non modifiés
- Dev non reconstruit dans cette livraison

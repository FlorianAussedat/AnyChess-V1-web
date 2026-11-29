# AnyChess Preview 0.0.7 — versionCode 6

## Stratégie

Preview devient la version de test principale (y compris hors ligne).
AnyChess Dev reste dans le dépôt pour usage ultérieur ; pas de rebuild Dev systématique.

## Contenu

Branche : `cursor/preview-0.0.7-vc6-252d` (base `major-update/0.0.7`)

Intègre :

- PR #136 — correctif chargement modèle Vosk (vérif arbre, réparation, états UI)
- PR #137 — harmonisation sélecteur mascottes (7 modes, grille 3 cols)

## Identité Android

| | |
|---|---|
| Package | `com.anychess.preview` |
| versionName | `0.0.7` |
| versionCode | **6** (succède au Preview distribué en versionCode **5**) |
| Projet EAS | `@anychess/anychess` · `f42b44f4-73ce-4752-82d9-38d12f094d55` |
| Signature | keystore Preview EAS **existant** (ne pas régénérer) |
| SHA-256 attendu | `83:CB:68:63:05:0B:87:CD:BE:4C:52:91:26:F4:0D:F2:91:0A:23:58:C9:D0:FF:03:F8:02:44:22:1E:D7:31:2C` |

Mise à jour : installer **par-dessus** Preview (ne pas désinstaller) pour conserver données et modèles Vosk.

## Hors périmètre

- Pas de merge sur `main`
- Stable / Supabase / Netlify non modifiés
- Dev non reconstruit dans cette livraison

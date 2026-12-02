# AnyChess Preview 0.0.8 — préparation build (PR09)

**Ne pas générer l’APK dans cette PR.** Déclenchement après validation du rapport PR09 et fusion.

## Cible

| Champ | Valeur |
|-------|--------|
| Nom | AnyChess Preview |
| Version | 0.0.8 |
| Package | `com.anychess.preview` |
| Scheme | `anychesspreview` |
| versionCode | **12** (précédent publié : **11**) |
| Bundle JS | embarqué (standalone, sans Metro) |
| Stockfish | embarqué |
| Vosk FR / EN | embarqués (pas de téléchargement obligatoire) |

## Certificat Preview EAS historique

Empreinte attendue (SHA-256) :

```
83:CB:68:63:05:0B:87:CD:BE:4C:52:91:26:F4:0D:F2:
91:0A:23:58:C9:D0:FF:03:F8:02:44:22:1E:D7:31:2C
```

Règles :

- Vérifier cette empreinte sur le précédent APK Preview **avant** le nouveau build.
- Ne jamais substituer le certificat Dev debug.
- Mise à jour in-place : `versionCode` strictement > 11 → configuré à **12** dans `androidVariants.cjs`.

## Scripts / config à auditer au moment du build

- `artifacts/mobile/lib/app/androidVariants.cjs` — package + versionCode Preview
- `artifacts/mobile/eas.json` / profils Preview
- Workflows APK Preview (si présents) — l’absence de GitHub Actions ≠ CI verte
- Embarquement Stockfish + Vosk (assets / gradle)

## Checklist pré-build

- [ ] PR09 fusionnée dans `major-update/0.0.8`
- [ ] Empreinte cert Preview confirmée sur APK vc11
- [ ] `versionCode` = 12
- [ ] Smoke offline (démarrage froid, Récite, Jouer, Stats, Arbre)
- [ ] Pas de dépendance Metro
- [ ] Isolation données Preview vs Dev / Stable

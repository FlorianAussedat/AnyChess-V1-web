# AnyChess Preview 0.0.8 — versionCode 15 — checklist Pixel

## APK publié

| Champ | Valeur |
|-------|--------|
| Fichier | `AnyChess-Preview-0.0.8-vc15-d18f833.apk` |
| Téléchargement | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.8-preview-d18f833/AnyChess-Preview-0.0.8-vc15-d18f833.apk |
| Release | https://github.com/FlorianAussedat/AnyChess-V1-web/releases/tag/v0.0.8-preview-d18f833 |
| EAS | https://expo.dev/accounts/anychess/projects/anychess/builds/e1d5a990-792b-4372-a133-4a9aa72e3fb4 |
| Package | `com.anychess.preview` |
| VersionName | `0.0.8` |
| VersionCode | **15** |
| SHA branche | `d18f833d85023e2d85820efb437f7bdb8e585ded` |
| SHA-256 APK | `a3ff4c4dc9602bd1d9259dd5615c20d75344d7dc88464d74a0abdb6dbbc98375` |
| Certificat SHA-256 | `83:CB:68:63:05:0B:87:CD:BE:4C:52:91:26:F4:0D:F2:91:0A:23:58:C9:D0:FF:03:F8:02:44:22:1E:D7:31:2C` |

## Contenu intégré

- [x] #166 stats unifiées
- [x] #167 hub load local-first
- [x] #168 menu fin Récite + révélation
- [x] #169 stratégies de révision clarifiées
- [x] #170 progression individuelle + CTA `onViewLineProgress` sur `ReciteEndPanel`

## Recette Pixel

### Installation

- [ ] Installer vc15 par-dessus vc14 sans désinstallation
- [ ] Compte / session / prefs / répertoire conservés
- [ ] Hors-ligne : lancement sans Metro

### Hub & révision

- [ ] Cartes Ouvertures visibles sans attendre sync
- [ ] Réviser : 4 stratégies + descriptions dynamiques FR/EN
- [ ] Sélection Maróczy → Jouer / Récite

### Parcours individuel (Jouer puis Récite)

- [ ] Fin d’exercice → « Voir les progrès de cette ligne »
- [ ] Fiche : session fraîche visible immédiatement
- [ ] Stats globales → « Dernières lignes travaillées » contient Maróczy
- [ ] Relancer exactement la ligne → 2ᵉ session met à jour la progression
- [ ] Récite : révélation échiquier optionnelle sans double enregistrement
- [ ] Mode avion : même parcours local

### Répertoire / i18n

- [ ] Action Stats depuis étude (ligne non travaillée OK)
- [ ] FR ↔ EN sans clés manquantes sur les nouveaux écrans

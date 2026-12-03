# Android native — SQLite openings corpus (0.0.8)

À exécuter sur Pixel / émulateur **après** build Preview validé (pas avant).

## Préparation

1. Installer une Preview **antérieure** (ex. vc16) avec éventuellement un répertoire rempli.
2. Installer **par-dessus** l’APK SQLite (même `com.anychess.preview` / même certificat).
3. Cold start.

## Attendu au premier lancement

- [ ] Ouvertures locales vides (reset schema v2 accepté).
- [ ] Vosk FR/EN toujours disponibles offline.
- [ ] Préférences appareil conservées.
- [ ] Session cloud non effacée ; **aucune** suppression distante automatique.

## Fonctionnel

- [ ] Créer dossier Blancs « Italian »
- [ ] Importer un PGN multi-lignes vers « À classer » → bilan visible
- [ ] Déplacer / renommer / supprimer dossier
- [ ] Export PGN d’une étude
- [ ] Redémarrage froid → données SQLite présentes
- [ ] Mode avion → créer + importer + lire stats
- [ ] Synchroniser (si compte) → pas de perte distante ; push local OK

## Volume (si possible)

- [ ] Import ~1000 lignes sans `local_quota`
- [ ] Sessions stats après plusieurs exercices

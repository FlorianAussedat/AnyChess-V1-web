# Checklist Pixel 8 Pro — Prompt 01 (audit / vc21 + perf)

Recette manuelle **non exécutée** dans l’environnement cloud (pas d’appareil Android).  
Ne jamais déclarer la recette native réussie sans Pixel.

## Prérequis

- [ ] Intégration validée de `cursor/openings-audit-perf-01-c3c4` (ou équivalent) dans `major-update/0.0.8`
- [ ] APK Preview demandée via prompt 13 (versionCode **incrémenté** seulement à ce moment-là)
- [ ] Installer par-dessus Preview vc21 (`com.anychess.preview`) — même certificat

## Données / conservation

- [ ] SQLite / répertoires / historique / stats intacts après mise à jour
- [ ] Thèmes + FR/EN OK hors ligne

## Retours vc21

- [ ] Hub : « Répertoire d’ouvertures » (EN : Openings repertoire)
- [ ] Révision : « Réviser mon répertoire »
- [ ] Stats : « Progression du répertoire »
- [ ] Partie classique : une seule horloge (humaine) ; pause pendant Stockfish (Blancs et Noirs)
- [ ] Commentaire long : Lire la suite / Réduire change bien la hauteur
- [ ] Safe areas : pas de contenu sous StatusBar / barre de navigation
- [ ] Révéler le coup : flèche + commentaire sur la position **avant** l’erreur
- [ ] Continuer vs Stockfish depuis la **déviation** réelle
- [ ] Ligne révélée : coups cliquables (seek) ; récite reste aveugle si demandé
- [ ] Voir le cours → retour = **même** tentative (compteurs / aides)

## Perf ressentie (indicatif)

- [ ] Hub / premier affichage < ~1 s (à chaud après 1er lancement)
- [ ] Navigation chaude hub → révision / stats / learn < ~300 ms
- [ ] Ligne suivante < ~500 ms
- [ ] Répertoire lourd (~1000+ lignes) : pas de freeze multi-secondes à chaque navigation

## Thème

- [ ] Pas de flash blanc sur stack openings (clair / sombre système)
- [ ] Arbre : plein écran graphique + panneau nœud sans flash blanc ; safe areas OK

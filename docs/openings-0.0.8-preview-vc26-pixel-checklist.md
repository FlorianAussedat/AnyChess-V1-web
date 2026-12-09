# Checklist Pixel — Preview vc26 / Lot 13C bis

**Ne pas cocher « validé » sans essai appareil réel.**

## Install

- [ ] Installer vc25 (si absent) depuis la release `v0.0.8-preview-eab7455`
- [ ] Créer / conserver données de test (répertoire + parties bibliothèque + stats)
- [ ] Mettre à jour vc25 → vc26 (sans désinstaller)
- [ ] Vérifier conservation des données locales
- [ ] Confirmer `versionCode=26`, package `com.anychess.preview`

## Attribution / stats

- [ ] Session monoligne avec indices : aides visibles sur la ligne
- [ ] Session multiligne : erreurs / indices / révélation d’une ligne n’apparaissent pas sur l’autre
- [ ] Historique / connaissances / SRS cohérents après reprise

## Commentaire final

- [ ] Jouer : carte inline « Commentaire final » (pas de modal bloquant) ; Lire la suite / Réduire
- [ ] Réciter (échiquier masqué) : même composant ; pas de révélation auto de l’échiquier

## Import / analyze / arbre

- [ ] Chess.com / Lichess / PGN manuel → « À classer » visible
- [ ] Analyser depuis la position exacte du cours (variante + historique)
- [ ] Arbre global : pan/zoom ; dézoom max sans crash ; caps soft 450/120

## Hors scope

Lots 13C ter / quater / 13D / 13E ; score −3/−2/−10 ; migration Supabase prod.

# Pixel checklist — Lot 02 Fiches pédagogiques (différée → lot 13)

Ne jamais cocher comme réussie sans Pixel 8 Pro + APK du lot 13.

Package Preview : `com.anychess.preview` · par-dessus vc21 · **pas** de build EAS pour ce lot.

## Conservation

- [ ] SQLite / répertoires / historique / stats intacts après mise à jour
- [ ] Hors ligne : créer / éditer / relire une fiche sans Metro
- [ ] Changement de compte : cache fiche invalidé (pas de fuite entre comptes)

## Fiches

- [ ] Accès compact en tête de dossier (avant contenu) ; CTA discret si vide
- [ ] Fiches parent / enfant indépendantes
- [ ] Rename / move dossier : fiche toujours liée
- [ ] Delete dossier (récursif) : fiches tombstonées
- [ ] Duplication dossier : sous-dossiers + PGN + fiche ; liens PGN remappés
- [ ] Lecture : aucune suite de sections vides
- [ ] Édition markdown-lite ; rename section ; reorder sections/blocs (monter/descendre)
- [ ] Import texte + fichier ; dédup visible (même texte, FEN distinctes → 2 blocs)
- [ ] Extraction PGN : FEN initiale custom / Noirs au trait ; before≠after ; original intact ; PGN non modifié
- [ ] Study au coup (`nodeId`/`ply`) ; multi-partie → message si gameIndex>0, FEN reste
- [ ] Position depuis study **sans** commentaire ; orientation = camp répertoire ; flip manuel
- [ ] Partie modèle depuis bibliothèque ; référence URL / citation
- [ ] Export fiche
- [ ] FR / EN
- [ ] Safe areas / clavier Android / pas de flash blanc Éclipse

## Captures de référence (maquettes, non natives)

`docs/openings-folder-sheets-captures/{compact,create,view,extract}.png`

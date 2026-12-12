# Checklist Pixel — Lot 13D / Preview vc30

Recette Android native **non validée** ici. Captures web ≠ captures Pixel.

## Sync et score

- [ ] Deux appareils, même compte : docs + score convergent
- [ ] Score en attente / synchronisé / attente Wi‑Fi (FR et EN)
- [ ] Coupure Wi‑Fi, fermeture forcée, session expirée pendant pagination
- [ ] RPC score absents : score local OK, pas de faux Synchronisé, message migration
- [ ] Décision A : remplacement atomique ; perte HTTP → reprise sans 2ᵉ replace
- [ ] Décisions B et C : hold, offline, restauration journalisée

## Sauvegardes

- [ ] Export fichier v2 avec inventaire d’événements score
- [ ] Restauration v1 conserve le score
- [ ] Restauration v2 vide / valide / corrompue / autre propriétaire
- [ ] Interruption avant/après commit : rollback / reprise idempotente
- [ ] Sauvegarde cloud privée v2 (si migrations présentes)

## Communauté

- [ ] Publication pédagogique sans score/SRS
- [ ] Import partiel et complet, provenance, compteur, CAS 409
- [ ] Signalement privé, retrait sans toucher aux copies locales

## Plateforme

- [ ] Package `com.anychess.preview`, certificat historique, v2+v3
- [ ] versionCode 30, données préservées, SQLite native, Stockfish, Vosk FR/EN
- [ ] Safe areas, lisibilité FR/EN

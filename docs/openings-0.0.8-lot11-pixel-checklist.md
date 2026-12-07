# Lot 11 — Checklist cumulative Pixel (différée → lot 13)

Ne **pas** cocher avant APK lot 13.  
PR brouillon lot 11 · branche `cursor/community-repertoires-01-c3c4` · pas d’EAS / APK / versionCode / migration prod / lot 12.  
Cumulative avec lots 01–10.

## Agent (fonctionnel finalisé)

- [x] `SupabaseCommunityRemote` + états catalogue (pas de fausses pubs)
- [x] Memory réservé tests / démo explicite
- [x] Consultation PGN/fiches complète (study read-only)
- [x] Téléchargement partiel + provenance multi-entrées
- [x] Compteur DEFINER + reprise pending
- [x] Sanitization allowlist + UTF-8 + métadonnées parseur
- [x] Signalement / publier / màj / retirer
- [x] Provenance syncable (lots 09/10)
- [x] Tests lot 11 + i18n FR/EN
- [x] Migration SQL préparée (non appliquée)

## Pixel 8 Pro (après APK lot 13)

- [ ] Hub → Répertoires de la communauté
- [ ] Recherche / Blancs / Noirs / langue / tris
- [ ] États : vide / hors ligne / non connecté / migration
- [ ] Explorer avant téléchargement (variantes, commentaires, flèches, FEN, multi-parties, fiches)
- [ ] Téléchargement → copie indépendante visible dans Gérer
- [ ] Mise à jour partielle (sélection) sans écrasement
- [ ] Publier / mettre à jour / retirer / signaler
- [ ] Bannière nouvelle version après download partiel
- [ ] Safe areas ; Éclipse ; FR/EN ; non-régression 02/03/09/10

### Docs / maquettes

- `artifacts/mobile/docs/openings-0.0.8-lot11-architecture.md`
- `artifacts/mobile/docs/openings-0.0.8-lot11-codex-handoff.md`
- `artifacts/mobile/docs/openings-0.0.8-lot11-test-report.md`
- `artifacts/mobile/docs/openings-0.0.8-lot11-migrations.md`
- `artifacts/mobile/docs/openings-lot11-community-catalog-mock.png`
- `supabase/migrations-prepared/0.0.8-community-repertoires.sql`

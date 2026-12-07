# Lot 11 — Checklist cumulative Pixel + recette Supabase

PR #197 · branche `cursor/community-repertoires-01-c3c4`  
Pas d’EAS / APK / versionCode / migration prod depuis ce lot.  
Lot 12 non démarré (Codex). Pixel + volumes + 2 comptes → **lot 13**.

## Agent (clôture technique)

- [x] Empreintes JSON canoniques (JSONB reorder / accents / annotations)
- [x] RPC-only events/reports ; version serveur + CAS ; validation contenu
- [x] Journal d’import + rollback orphelins ; provenance avant compteur
- [x] Merge provenance multi-appareils ; retries compteur sans boucle
- [x] Catalogue `unconfigured` explicite (pas de Memory silencieux)
- [x] Tests + typecheck + non-régression 09/10
- [x] Migration SQL préparée (**non appliquée**)

## Recette Supabase staging (avant prod — lot 13)

- [ ] Appliquer migrations lots 10 + 11 **sur staging uniquement**
- [ ] Deux comptes : auteur / lecteur
- [ ] Publier arbre multi-niveaux + fiches ; CAS conflit version
- [ ] Refus INSERT direct sur `community_download_events` / reports
- [ ] Consultation complète puis download ; provenance puis compteur
- [ ] Interruption réseau mid-import → pas d’orphelins ; retry compteur
- [ ] Nouvelle version auteur → pending stale droppé
- [ ] Sync 2 appareils : entrées de provenance fusionnées
- [ ] Volumes 1k / 5k lignes
- [ ] Non-régression lots 02 / 03 / 09 / 10

## Pixel 8 Pro (APK lot 13)

- [ ] Hub → catalogue ; états vide / offline / unconfigured / migration
- [ ] Consultation variantes / commentaires / flèches / FEN / fiches
- [ ] Download partiel sans écrasement ; bandeau update
- [ ] Publier / màj / retirer / signaler
- [ ] Safe areas ; Éclipse ; FR/EN

### Docs

- `artifacts/mobile/docs/openings-0.0.8-lot11-architecture.md`
- `artifacts/mobile/docs/openings-0.0.8-lot11-test-report.md`
- `artifacts/mobile/docs/openings-0.0.8-lot11-migrations.md`
- `artifacts/mobile/docs/openings-0.0.8-lot11-codex-handoff.md`
- `supabase/migrations-prepared/0.0.8-community-repertoires.sql`

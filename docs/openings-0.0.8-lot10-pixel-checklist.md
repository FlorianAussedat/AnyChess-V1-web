# Lot 10 — Checklist cumulative (Pixel différée → lot 13)

Ne **pas** cocher comme exécutée avant APK lot 13.  
PR #196 · branche `cursor/cloud-sync-backups-01-c3c4` · pas d’EAS / APK / versionCode / lot 11.  
Cumulative avec lots 01–09.

## Validé en agent (memory remotes / unit)

- [x] Verrou inter-op atomique ; libération **uniquement** par token
- [x] A = replace distant vérifié + génération `max(local,remote)+1`
- [x] B = restore journalisé lot 09 (pas `writeSyncableDocs` nu)
- [x] C = defer ; hold conservé
- [x] Restauration ancienne génération ne baisse pas la génération live
- [x] keep-both PGN / fiches via services métier + contenu complet consultable
- [x] Tombstones listés (Memory + SupabaseCloud) pour révisions / deletes
- [x] Pagination PostgREST préparée (page 1000, jamais inventaire partiel)
- [x] Disponibilité cloud distinguée (vide / migration / réseau / quota / accès)
- [x] Typecheck + tests lot 09 / lot 10

## À faire sur instance Supabase réelle (avant merge production)

- [ ] Appliquer migrations préparées **après validation explicite** (pas dans ce lot)
- [ ] RLS 2 comptes indépendants sur `user_documents` + `user_private_backups`
- [ ] Remplacement global concurrent (2 appareils) + contrôle génération / révision
- [ ] RPC `publish_workspace_generation` (si appliquée) sous charge concurrente
- [ ] Pagination 1 000 et 5 000 fichiers PGN distincts (documents + backups)
- [ ] Quota HTTP réel (413) côté UI Mes données

## À vérifier sur Pixel 8 Pro (après APK lot 13)

- [ ] Mes données — sync, wifi-only, hold A/B/C
- [ ] Conflits — conserver les deux (fichier + fiche) visibles dans l’app
- [ ] Sauvegardes cloud — liste / create / restore / messages d’indisponibilité
- [ ] Non-régression lots 01–09
- [ ] Thème Éclipse ; safe areas ; FR/EN

### Docs

- `artifacts/mobile/docs/openings-0.0.8-lot10-architecture.md`
- `artifacts/mobile/docs/openings-0.0.8-lot10-migrations.md`
- `artifacts/mobile/docs/openings-0.0.8-lot10-security-rls.md`
- `artifacts/mobile/docs/openings-0.0.8-lot10-test-report.md`
- `artifacts/mobile/docs/openings-0.0.8-lot10-audit.md`
- `docs/openings-0.0.8-lot09-pixel-checklist.md`

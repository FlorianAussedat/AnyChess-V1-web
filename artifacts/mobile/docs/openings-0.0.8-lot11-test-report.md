# Lot 11 — Rapport de tests

## Automatisés

- `lib/communityRepertoires/__tests__/communityRepertoiresLot11.test.ts`
  - publication sans données personnelles
  - catalogue
  - téléchargement + remap + lignes inactives
  - compteur idempotent (retry)
  - détection nouvelle version sans écrasement
  - retrait catalogue / copie locale conservée
- `pnpm run typecheck`
- Non-régression ciblée lots 09/10 (inchangés)

## Limitations

| Sujet | Statut |
|-------|--------|
| MemoryCommunityRemote | Validé |
| RLS Supabase `community_*` | **Non validé** — migration préparée non appliquée |
| Consultation arbre complète (composants tree/study) | Aperçu PGN + échiquier ; arbre listé ; deep reuse study/tree en lot 12 |
| Signalement UI | API remote prête ; UI minimale reportée polish |
| Volumes 1k/5k catalogue | Hors mesure agent |

## Pixel

Checklist cumulative : `docs/openings-0.0.8-lot11-pixel-checklist.md` — **non déclarée exécutée**.

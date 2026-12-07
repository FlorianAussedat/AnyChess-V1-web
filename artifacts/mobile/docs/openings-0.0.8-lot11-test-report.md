# Lot 11 — Rapport de tests (finalisation fonctionnelle)

## Automatisés

- `lib/communityRepertoires/__tests__/communityRepertoiresLot11.test.ts`
  - sanitization allowlist + exclusion gameLibrary / mastery
  - commentaires ≠ headers PGN ; lignes via `trainingPathsForPgn`
  - octets UTF-8 réels
  - catalogue Memory + états
  - téléchargement auteur/lecteur, remap, lignes inactives
  - compteur idempotent + file d’attente de reprise
  - provenance multi-entrées + téléchargement partiel (copie supplémentaire, edits perso conservés)
  - retrait catalogue / copie locale
  - isolation comptes (storages distincts)
  - parse multi-parties / variantes / FEN / commentaires
  - volume ~25 fichiers (échelle lignes)
- `lib/i18n/__tests__/i18nCoverage.test.ts` — clés `community.*` FR/EN
- `lib/cloud/__tests__/previewCompatibility.test.ts` — `SYNCABLE_STORAGE_KEYS` (+ provenance)
- `pnpm run typecheck` (ciblé CI)

## Migration SQL préparée (non appliquée)

`supabase/migrations-prepared/0.0.8-community-repertoires.sql`

- `record_community_download` SECURITY DEFINER + `integer` ROW_COUNT
- protection champs calculés
- vue méta `community_publication_catalog`
- `report_community_publication` DEFINER

## Recette Supabase réelle (avant publication — avec lot 10)

1. Appliquer **uniquement** en environnement de staging dédié (jamais prod sans validation) les migrations lots 10 + 11.
2. Deux comptes : auteur / lecteur.
3. Publier un arbre multi-niveaux + fiches ; vérifier RLS (lecteur lit catalogue, n’UPDATE pas la pub d’autrui).
4. Consultation complète avant download (variantes, annotations, FEN, fiches).
5. Download complet → provenance ; publish v2 → bandeau ; download partiel → copies multiples.
6. Retry compteur (couper réseau après import) → `flushPendingDownloadCounts`.
7. Signaler ; retirer ; vérifier copies locales.
8. Sync/restore lots 09/10 : clé provenance présente après restore.
9. Non-régression lots 02/03 (fiches / activation) et 09/10 (backup/sync).

## Limitations assumées

| Sujet | Statut |
|-------|--------|
| RLS réel | Recette staging ci-dessus — **pas** appliqué en prod |
| Compteur | Confirmation client (documentée dans le SQL) |
| Volumes 5k lignes | Parsing metadata OK ; perf UI catalogue → lot 12 |
| Pixel APK | Différé lot 13 |

## Pixel

Checklist : `docs/openings-0.0.8-lot11-pixel-checklist.md` — **non déclarée exécutée**.

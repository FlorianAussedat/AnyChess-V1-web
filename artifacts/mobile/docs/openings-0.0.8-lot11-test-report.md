# Lot 11 — Rapport de tests (clôture technique)

## Automatisés (agent)

- `communityRepertoiresLot11.test.ts` — 15 tests
  - sanitization / UTF-8 canonique / commentaires ≠ headers
  - download + lignes inactives + partiel + provenance multi-entrées
  - JSONB reorder / accents / annotations → même SHA-256
  - merge provenance 2 appareils
  - journal d’import + rollback orphelins
  - catalogue `unconfigured` (pas de Memory silencieux)
- i18n FR/EN, previewCompatibility (sync keys), lots 09/10 — OK
- `pnpm run typecheck` — OK

## Recette réelle (obligatoire lot 13)

- Supabase staging, 2 comptes, RLS/compteur
- Volumes 1k / 5k
- Pixel / APK Android
- Migration **non** appliquée en prod sans autorisation

## Limitations résiduelles

| Sujet | Note |
|-------|------|
| Compteur | Confirmation client après provenance (documentée) |
| SHA serveur | Validation structure/`pg_column_size` ; digest canonique côté client |
| Lot 12 | Non démarré — Codex graphique |
| APK / EAS / versionCode | Lot 13 |

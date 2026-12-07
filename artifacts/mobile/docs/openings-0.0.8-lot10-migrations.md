# Lot 10 — Migrations SQL

## Fichier préparé

`supabase/migrations-prepared/0.0.8-user-private-backups.sql`

## Statut distant

**PRÉPARÉE — NON APPLIQUÉE** sur la production / le projet Supabase.

## Contenu (additif, non destructif)

- Table `public.user_private_backups`
- Index `(user_id, created_at desc)`
- Unique `(user_id, content_sha256)` (dedup)
- RLS owner-only (`auth.uid() = user_id`)
- Grants `authenticated` ; revoke `anon`

## Application

À faire manuellement dans l’éditeur SQL Supabase **après validation explicite**.

Sans cette migration, l’app liste les backups cloud comme indisponibles / vides et n’écrit pas en prod (MemoryCloud couvre les tests).

## Coûts / quotas estimés

| Hypothèse | Ordre de grandeur |
|-----------|-------------------|
| Snapshot gzip typique (1–5k lignes) | ~0.2–2 Mo |
| 14 snapshots / compte | ~3–30 Mo |
| Free tier Supabase DB | Compatible si rétention soft respectée |
| Transfert exercice (stats batch) | Quelques Ko (doc batch), pas le répertoire entier |
| Transfert edit PGN | Body shard concerné seulement |

Aucune offre payante activée dans ce lot.

# Lot 10 — Migrations SQL

## Fichier préparé

`supabase/migrations-prepared/0.0.8-user-private-backups.sql`

## Statut distant

**PRÉPARÉE — NON APPLIQUÉE** sur la production / le projet Supabase.

## Contenu (additif, non destructif)

- Table `public.user_private_backups`
- Colonnes `source` (`manual`|`automatic`) et `keep_forever`
- Index `(user_id, created_at desc)`
- Unique `(user_id, content_sha256)` (dedup)
- RLS owner-only (`auth.uid() = user_id`)
- Grants `authenticated` ; revoke `anon`
- `ALTER … ADD COLUMN IF NOT EXISTS` pour upgrades additifs

## Prérequis

- Projet Supabase existant avec `auth.users` et table `user_documents` (lots antérieurs).
- Aucune dépense supplémentaire requise pour appliquer ce SQL en free tier raisonnable.

## Application

1. Relire le SQL dans `supabase/migrations-prepared/0.0.8-user-private-backups.sql`.
2. Appliquer manuellement dans l’éditeur SQL Supabase **après validation explicite**.
3. Vérifier RLS : `select * from user_private_backups` sous JWT A / B.
4. Smoke app : Mes données → liste / create / restore.

Sans cette migration, l’app liste les backups cloud comme indisponibles / vides (MemoryCloud couvre les tests).

## Vérifications RLS (2 comptes)

1. Compte A : `insert` snapshot → OK.
2. Compte B : `select` / `get` id A → 0 row / deny.
3. Compte B : `delete` id A → deny.

## Coûts / quotas estimés

| Hypothèse | Ordre de grandeur |
|-----------|-------------------|
| Snapshot gzip typique (1–5k lignes) | ~0.2–2 Mo |
| 14 snapshots auto / compte + manuelles conservées | ~3–40 Mo |
| Free tier Supabase DB | Compatible si rétention soft respectée |
| Transfert exercice (stats batch) | Quelques Ko (doc batch), pas le répertoire entier |
| Transfert edit PGN | Body shard concerné seulement |

Aucune offre payante activée dans ce lot.

## Retour arrière

- Drop policy + table `user_private_backups` uniquement (additif) ; `user_documents` intact.
- L’app redevient « cloud backup unavailable » sans perte du sync live.

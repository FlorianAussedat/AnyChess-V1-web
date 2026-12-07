# Lot 11 — Migrations SQL

## Fichier préparé (NON APPLIQUÉ)

`supabase/migrations-prepared/0.0.8-community-repertoires.sql`

- Tables `community_publications`, `community_download_events`, `community_publication_reports`
- RLS : lecture publique des publications actives (auth) ; écriture auteur uniquement
- RPC `record_community_download` (compteur idempotent par user+version)

## Application

Uniquement après validation explicite sur staging. **Pas en production depuis ce lot.**

## Avant / après migration

| Avant | Après |
|-------|--------|
| Catalogue Memory démo | Catalogue Supabase live |
| Compteur mémoire | Compteur RPC |

Aucun service payant créé.

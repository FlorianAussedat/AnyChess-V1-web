# Lot 11 — Migrations SQL

## Fichier préparé (NON APPLIQUÉ)

`supabase/migrations-prepared/0.0.8-community-repertoires.sql`

### Tables

- `community_publications` — payload sanitizé + métadonnées + `comment_coverage`
- `community_download_events` — unique `(publication_id, user_id, publication_version)`
- `community_publication_reports` — unique `(publication_id, reporter_id)`

### Vues / RPC

- Vue méta `community_publication_catalog` (pas de `content` jsonb)
- `record_community_download(uuid, integer)` — **SECURITY DEFINER**, `ROW_COUNT` en `integer`, vérifie auth + version publiée, idempotent
- `report_community_publication(uuid, text)` — SECURITY DEFINER, incrémente `report_count`
- Trigger `community_publications_protect_computed` — bloque écritures client sur `download_count` / `report_count`

### Limite documentée (compteur)

La confirmation de téléchargement est émise par le client **après** import local réussi. Un échec réseau après import est repris via `flushPendingDownloadCounts`. Les consultations et imports échoués ne comptent pas. Un client malveillant pourrait revendiquer un download sans importer — limite V1 sans pipeline de livraison serveur.

## Application

Uniquement après validation explicite sur staging (recette conjointe lot 10). **Pas en production depuis ce lot.**

## Avant / après migration

| Avant | Après |
|-------|--------|
| Pas de tables community_* | Catalogue Supabase live |
| Memory tests / démo explicite | `SupabaseCommunityRemote` |
| Compteur mémoire | RPC DEFINER atomique |

Aucun service payant créé.

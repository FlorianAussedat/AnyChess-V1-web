# Lot 11 — Migrations SQL

## Fichier préparé (NON APPLIQUÉ)

`supabase/migrations-prepared/0.0.8-community-repertoires.sql`

**Ne jamais appliquer en production sans autorisation explicite.**

### Tables

- `community_publications`
- `community_download_events` — écriture **uniquement** via RPC DEFINER
- `community_publication_reports` — écriture **uniquement** via RPC DEFINER

### RPC

| Fonction | Rôle |
|----------|------|
| `publish_community_publication(payload, expected_version)` | Insert/update avec CAS, version serveur, validation structure/taille |
| `withdraw_community_publication(id)` | Retrait auteur |
| `record_community_download(id, version)` | Compteur atomique + event |
| `report_community_publication(id, reason)` | Signalement |
| `validate_community_content(content, byte_size)` | Arbre / orphelins / taille jsonb réelle |

### Permissions

- Clients : `SELECT` catalogue + pubs ; **pas** d’INSERT direct sur events/reports.
- Writes publications : RPC uniquement (trigger refuse les UPDATE hors `anychess.community_rpc`).

### Empreintes

Le client calcule `content_sha256` via JSON canonique (clés objets triées, tableaux stables).  
La validation serveur porte sur structure + `pg_column_size(content)`, indépendamment de la métadonnée déclarée.

## Recette staging (lots 10 + 11)

Voir `docs/openings-0.0.8-lot11-pixel-checklist.md` § Recette Supabase.  
Volumes 1k/5k et Android → **lot 13**.

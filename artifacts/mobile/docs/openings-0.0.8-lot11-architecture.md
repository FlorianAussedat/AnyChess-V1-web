# Lot 11 — Répertoires communautaires V1 (architecture)

## Objectif

Publier / découvrir / consulter / télécharger des répertoires d’ouvertures. **Pas** un wiki collaboratif.

## Séparation des données

| Domaine | Stockage |
|---------|----------|
| Personnel (sync) | `user_documents` |
| Sauvegardes privées | `user_private_backups` |
| Catalogue communautaire | `community_publications` (+ events / reports) |

Contenu publié : dossiers, PGN, fiches pédagogiques uniquement (allowlist stricte).  
**Exclus :** mastery, stats, activations, parties personnelles, préférences, profil, sauvegardes, `syncConflict`, refs `gameLibrary`.

## Flux

1. **Publier** — `buildPublishContent` (allowlist + UTF-8 + parseur de lignes) + aperçu exact + attestation de droits.
2. **Catalogue** — `SupabaseCommunityRemote` (méta seule, pagination serveur) ; états distincts : non connecté / non configuré / migration absente / vide / hors ligne / erreur.
3. **Consultation** — moteur study/lecteur PGN en lecture seule (coups, variantes, commentaires, `%cal`/`%csl`, FEN, multi-parties, fiches) — **aucune** écriture perso.
4. **Téléchargement** — nouveaux ids, remap fiches, lignes `enabled:false` (lot 03), provenance multi-entrées, compteur RPC idempotent + reprise réseau.
5. **Mise à jour partielle** — diff new/modified/unchanged/removed ; sélection manuelle ; jamais d’écrasement silencieux ; copie supplémentaire.
6. **Retrait / signalement** — publication masquée ; copies locales conservées ; motif + confirmation.

## Remotes

- `SupabaseCommunityRemote` — catalogue réel (auth cloud existante).
- `MemoryCommunityRemote` — **tests** et démos **explicitement** activées seulement (`useMemoryCommunityRemoteForDemo`).
- SQL préparé : `supabase/migrations-prepared/0.0.8-community-repertoires.sql` (**non appliqué**).

## Compteur `record_community_download`

- `SECURITY DEFINER`, `ROW_COUNT` typé `integer`, version publiée vérifiée, idempotent `(publication, user, version)`.
- Champs calculés protégés par trigger (`download_count`, `report_count`).
- Limite inhérente : confirmation client après import local réussi (pas de CDN serveur).

## Sync lots 09/10

`anychess.community.downloads.v1` et `anychess.community.pendingDownloadCounts.v1` sont syncables avec le workspace.

## UI (Éclipse, polish lot 12)

- `/openings/community` catalogue
- `/openings/community/[id]` fiche + sélection + téléchargement + signalement
- `/openings/community/preview` consultation PGN/fiche complète
- `/openings/community/publish` publication / nouvelle version
- `/openings/community/mine` mes publications

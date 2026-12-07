# Lot 11 — Répertoires communautaires V1 (architecture)

## Objectif

Publier / découvrir / consulter / télécharger des répertoires d’ouvertures. **Pas** un wiki collaboratif.

## Séparation des données

| Domaine | Stockage |
|---------|----------|
| Personnel (sync) | `user_documents` |
| Sauvegardes privées | `user_private_backups` |
| Catalogue communautaire | `community_publications` (+ events / reports) |

Contenu publié : dossiers, PGN, fiches pédagogiques uniquement.  
**Exclus :** mastery, stats, activations, parties, préférences, profil, sauvegardes.

## Flux

1. **Publier** — `buildPublishContent` + `publishCommunityRepertoire` (droits attestés).
2. **Catalogue** — recherche, filtres camp/langue, tris popularité/nouveauté/màj.
3. **Consultation** — arbre + aperçu PGN/échiquier lecture seule (aucune écriture perso).
4. **Téléchargement** — nouveaux ids, remap fiches, lignes `enabled:false` (lot 03), provenance locale, compteur RPC idempotent.
5. **Mise à jour auteur** — bannière « Mis à jour depuis votre téléchargement » ; import manuel seulement.
6. **Retrait** — publication masquée ; copies locales conservées.

## Remotes

- `MemoryCommunityRemote` — tests + démo UI avant migration.
- SQL préparé : `supabase/migrations-prepared/0.0.8-community-repertoires.sql` (**non appliqué**).

## UI (Éclipse, polish lot 12)

- `/openings/community` catalogue
- `/openings/community/[id]` fiche + téléchargement
- `/openings/community/preview` PGN lecture seule
- `/openings/community/publish` publication
- `/openings/community/mine` mes publications
- Entrée hub + action Gérer les PGN (icône upload)

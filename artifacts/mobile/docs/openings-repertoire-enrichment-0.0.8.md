# Ouvertures 0.0.8 PR03 — Enrichissement du répertoire

## Objectif

Favoris, tags, recherche/filtres, duplication, variantes depuis un ply, détection de doublons, commentaires + flèches/cases, distinction maîtrise vs présentation — sans archivage ni TTS #147.

## Modèle de données

### Sidecar `anychess.openingEnrichments.v1`

Conservé **hors** de `anychess.repertoire.v2` pour qu’un client Stable 0.0.7 qui réécrit le JSON répertoire sans champs additifs ne puisse pas effacer définitivement favoris/tags.

```ts
{
  version: 1,
  tags: Record<tagId, { id, name, color?, createdAt, updatedAt }>,
  files: Record<fileId, { favorite?, tagIds?, contentFingerprint?, updatedAt }>,
  syncDeletedIds?: string[] // tag ids + `file:<fileId>`
}
```

- Favoris miroirés sur `StoredPgnFile.priority` (écran Apprendre).
- Tags : ids stables ; renommage global ; suppression sans supprimer les lignes ; refs orphelines élaguées.
- Document syncable (LWW par entrée + tombstones).

### Annotations graphiques

Stockées dans les commentaires PGN via `%cal` / `%csl` (compatible conventions GUI). Pas d’import/export PGN multivariantes complet dans cette PR.

### Identité échiquéenne

`side|startFen|sans…` (SAN anglais chess.js) pour doublons et empreinte. Transpositions = PR08.

### Convention de position (commentaires)

- ply 0 = position initiale
- ply N = après N demi-coups sur la ligne active

## Comportements clés

| Action | Effet |
|--------|--------|
| Favori | Sidecar + `priority` ; filtre ; place dans le dossier inchangée |
| Tags | CRUD + bulk ; filtre ; pas de tags précréés |
| Filtres | Présentation seule — ne mute pas `sortIndex` |
| Dupliquer | Nouvel id, copie PGN+tags, pas favori/maîtrise ; ouvre l’éditeur ; pas de dialogue doublon |
| Variante depuis ply | Préfixe + annotations du préfixe ; indépendante |
| Doublon | Dialogue Consulter / Enregistrer / Annuler |
| Mod échiquéenne | Réconcilie annotations ; `pruneOrphans` maîtrise (historique sous anciennes clés) |
| Mod présentation | Pas de reset maîtrise |

## Favoris — source de vérité

- **0.0.8 SoT :** `openingEnrichments.files[id].favorite`
- **Miroir :** `StoredPgnFile.priority` (Apprendre + visibilité 0.0.7)
- Seed `priority→favorite` uniquement si le sidecar n’a **aucune** décision (`favorite` undefined) — ne ressuscite jamais un `favorite=false`
- Après sync : `syncPriorityFromEnrichment()` aligne `priority` sur le sidecar

## Maîtrise — révision de contenu

Sur modification échiquéenne (SAN / FEN / couleur travaillée) :

1. `contentRevision++` dans le sidecar
2. `retireFileMastery(fileId)` — historique déplacé vers `retired`, clés actives tombstonées
3. Restaurer l’ancienne séquence **ne** réactive **pas** l’ancienne maîtrise

Les edits de présentation (nom, tags, favoris, commentaires, flèches) ne bumpent pas la révision.

## Annotations — protection 0.0.7

Backup `annotatedPgnBackup` dans le sidecar. Si un éditeur ancien retire `%cal`/`%csl` à empreinte échiquéenne égale, `recoverAnnotationsFromBackup` restaure à la sauvegarde 0.0.8.

## Risque 0.0.7 ↔ 0.0.8

Le sidecar syncable survit aux réécritures `repertoire.v2`. Limite LWW : deux appareils qui éditent le même tag/favori en parallèle — le `updatedAt` le plus récent gagne ; pas de fusion champ-à-champ des `tagIds` (dernier gagnant). Pas de migration Supabase prod.

## Tests

`openingEnrichmentPr03.test.ts`, `openingPr03Validation.test.ts`, `openingDuplicateVariantService.test.ts` + régressions PR01/PR02 / i18n / sync.

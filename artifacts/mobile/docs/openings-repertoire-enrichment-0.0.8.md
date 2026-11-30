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

## Risque 0.0.7 ↔ 0.0.8

Le back-fill local de `sortIndex` (PR02) ne suffit pas pour favoris/tags. Le sidecar syncable est la mitigation : même si 0.0.7 écrase le répertoire, les enrichissements restent sur leur propre document distant. Pas de migration Supabase prod dans cette PR.

## Tests

`lib/repertoire/__tests__/openingEnrichmentPr03.test.ts` + régressions PR01/PR02 / i18n / sync.

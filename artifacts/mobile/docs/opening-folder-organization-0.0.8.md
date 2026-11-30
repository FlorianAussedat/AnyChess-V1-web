# Organisation du répertoire d’ouvertures (0.0.8 PR02)

Base : arborescence 0.0.7 (`parentId`, document `anychess.repertoire.v2`). Cette PR ajoute le classement manuel, les modes de tri d’affichage, le fil d’Ariane, la sélection multiple de dossiers et les compteurs récursifs.

## Modèle

| Champ | Emplacement | Rôle |
| --- | --- | --- |
| `folder.id` / `file.id` | document sync | Identifiants stables (inchangés) |
| `folder.parentId` | document sync | Hiérarchie (null = racine Blancs/Noirs) |
| `folder.side` | document sync | Répertoire Blancs ou Noirs |
| `folder.sortIndex` / `file.sortIndex` | document sync | Ordre manuel entre frères |
| `anychess.openings.librarySortMode.v1` | local appareil | Mode d’affichage (manual, name, dates) |

Le mode de tri automatique **ne réécrit pas** `sortIndex`. Repasser en « Classement manuel » restaure l’ordre enregistré.

## Migration

`migrateOpeningHierarchy` (chargement local + merge sync) :

1. Corrige parents orphelins / cycles / sous-dossiers sous « À classer » (comportement 0.0.7).
2. Remplit les `sortIndex` manquants par groupe de frères (ordre alpha de secours), de façon **idempotente**.
3. Ne change pas les ids, le PGN, les stats ni la maîtrise.

Retour arrière : retirer la lecture de `sortIndex` côté UI ; les champs additifs restent inoffensifs pour un client plus ancien.

## Synchronisation

Toujours via `mergeRepertoire` → LWW par `updatedAt` sur dossiers/études, puis `migrateOpeningHierarchy`. Pas de second canal. Hors ligne : CRUD dossiers/lignes/ordre dans AsyncStorage, sync au retour réseau.

## Exercices

Apprendre / Réviser / Jouer / Récite la ligne / visualisation continuent d’utiliser les études de tout le sous-arbre (`getFilesInSubtree`, `listReviewPoolEntries`). Aucune ligne n’est exclue parce qu’elle est dans un sous-dossier.

## Hors périmètre (PR ultérieures)

Favoris, tags, archivage, stats détaillées, SRS, arbre interactif, TTS #147.

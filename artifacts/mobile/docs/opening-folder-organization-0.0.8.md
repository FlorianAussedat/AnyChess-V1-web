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

### Champs additifs `sortIndex` (compat 0.0.7)

Lorsqu’un enregistrement plus récent **omet** `sortIndex` (client Stable 0.0.7), la fusion **conserve** la valeur présente sur l’autre version. Un renommage Stable ne peut donc plus effacer silencieusement le classement 0.0.8.

Limites LWW restantes :

- Deux appareils qui réordonnent le même frère : le `updatedAt` le plus récent gagne entièrement (y compris `sortIndex`).
- Pas de CRDT d’ordre ; après conflit concurrent, un seul classement « gagnant » reste.

### Déplacements groupés

`moveSelection` calcule un snapshot complet (prune parent/enfant, cycles, couleurs) puis **une** écriture. Échec de persistance → restauration mémoire, aucun état partiel.

## Classement manuel (glisser-déposer)

- Poignée `reorder-three` via `react-native-gesture-handler` + `react-native-reanimated` déjà installés — **aucune nouvelle dépendance native**, pas de rebuild Dev obligatoire.
- Actif uniquement en mode « Classement manuel », hors sélection multiple.
- Réordonne les frères du même niveau ; déplacement hiérarchique toujours via `FolderPickModal`.
- Index de drop : `measureInWindow` (pageY + hauteur) des frères ; repli sur estimation 72 px si mesures absentes.
- Auto-scroll près des bords ; scroll de la liste désactivé pendant le drag.
- Boutons monter/descendre conservés (accessibilité).
- Interactions tactiles Pixel : validation manuelle à la prochaine livraison Dev (non couvertes ici).

### Fenêtre 0.0.7 sur le document distant

Si un client Stable 0.0.7 réécrit le document cloud **sans** `sortIndex`, le blob distant peut temporairement perdre ces champs. Un client 0.0.8 qui merge encore une copie locale les récupère (back-fill LWW) puis les rétablit au prochain push. Un **nouvel** appareil 0.0.8 qui télécharge uniquement pendant cette fenêtre ne voit que le classement alpha de migration — pas le manuel d’origine.

## Exercices

Apprendre / Réviser / Jouer / Récite la ligne / visualisation continuent d’utiliser les études de tout le sous-arbre (`getFilesInSubtree`, `listReviewPoolEntries`). Aucune ligne n’est exclue parce qu’elle est dans un sous-dossier.

## Hors périmètre (PR ultérieures)

Favoris, tags, archivage, stats détaillées, SRS, arbre interactif, TTS #147.

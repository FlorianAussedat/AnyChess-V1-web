# 02C · performances des mutations ciblées (passe 5)

## Problème (passe 4)

`applyRehearsalEdit` reconstruisait une génération complète (backup → prepare → resume) pour chaque création / déplacement / suppression. Coût prohibitif au-delà de quelques centaines de parties.

## Solution (passe 5)

Mutations SQL ciblées via `SqliteGameLibraryRepository` exposées par `publishedStore` (`mutate`) et `applyRehearsalEdit` :

- création / renommage / suppression de dossier
- déplacement / suppression de partie
- ajout de partie
- annotations
- renommage de titre (déjà scellé via `sealTitle`)

Chaque édition structurelle enregistre un sceau `mutation.<generation>.<seq>` sans réécrire `archive.*`. Les archives de migration restent la preuve historique. Les sauvegardes live projettent l’état SQL et réinjectent les `extra` documentaires depuis les archives scellées.

## Mesures Node (SQLite fichier, Linux)

Suite `pass5MutationPerf` / `pass5ScaleBench` dans `artifacts/mobile`.

Mesures observées (Linux, Node, SQLite fichier) :

| n parties | migrate | firstPage | createFolder | rename | move | peakFile | nouvelle génération ? |
|---:|---:|---:|---:|---:|---:|---:|---|
| 100 | ~119 ms | ~9 ms | ~32 ms | ~2 ms | ~17 ms | ~0,5 Mio | non |
| 1 000 | ~546 ms | ~13 ms | ~61 ms | ~2 ms | ~69 ms | ~3,7 Mio | non |
| 5 000 | (migrate + éditions ciblées &lt; 2 s chacune) | paginé | &lt; 2 s | &lt; 2 s | &lt; 2 s | — | non |

Le snapshot complet reste refusé au-delà du budget de page (`library_page_required`) ; les éditions et lectures paginées n’en dépendent plus.

Comparaison qualitative avec la passe 4 : une édition ne duplique plus toute la bibliothèque ni n’incrémente `active_generation`. Les archives `archive.*` de la génération migrée restent en place.

Aucune conclusion Android définitive à partir de ces mesures Node.

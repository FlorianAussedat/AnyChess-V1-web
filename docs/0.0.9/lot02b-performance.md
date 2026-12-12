# 02B · Mesures de performance (Node)

**Attention** — mesures Node 22 / Linux via `node:sqlite`. Elles ne prédisent pas les performances natives Android (Expo SQLite, I/O flash, CursorWindow, contention UI).

Commandes :

```bash
cd artifacts/mobile
pnpm run test:game-library-sqlite
```

## Comparaison AsyncStorage monolithique vs SQLite (1 000 parties synthétiques)

|Opération|AsyncStorage (ms)|SQLite (ms)|Écritures SQL observées|
|---|---:|---:|---:|
|Import lot|14|262|—|
|Éditer une partie|6|1|2|
|Lire une partie|≈0|≈0|0|
|Liste / page|≈0 (tout en RAM)|2 (page 50)|0|
|Recherche|—|1|0|
|Déplacer|—|1|2|
|Volume document UTF-16|1 040 885|lignes SQL séparées|—|

Heap Node ≈ 31 MiB après le scénario 1k.

Preuve clé : une édition ou un déplacement touche **2 écritures SQL**, pas une réécriture de toute la bibliothèque (contrairement à `GameLibraryStore.persist` qui resérialise le JSON entier).

## 10 000 parties

|Métrique|Valeur|
|---|---:|
|Import (chunks 1k, sans scan doublons)|933 ms|
|Page médiane (50)|11 ms|
|Recherche|5 ms|
|Édition|≈0 ms / 2 écritures|
|Heap|≈ 66 MiB|

## 50 000 parties (exploratoire)

|Métrique|Valeur|
|---|---:|
|Import (chunks 2k)|4 242 ms|
|Page 50|62 ms|
|Édition|1 ms / 2 écritures|
|Compteur|50 000|
|Heap|≈ 34 MiB (après GC relatif)|

Pas de palier 100k exécuté ici (budget agent) ; le comportement page/édition reste ciblé à 50k.

## Lectures

- L’import AsyncStorage mémoire est très rapide car tout reste en RAM et un seul `setItem` JSON ; SQLite paie les INSERT mais gagne sur édition, pagination et volume.
- Sur appareil, le coût AsyncStorage réel (quota, compression, fenêtres) est beaucoup plus élevé que ce banc mémoire — voir audit lot 01.
- La détection de doublons en lot précharge un index une fois (évite O(n²)) ; pour imports synthétiques uniques on peut la désactiver.

# 02B · Mesures de performance (Node)

**Attention** — Node `node:sqlite`, pas Android natif.

```bash
cd artifacts/mobile
pnpm run test:game-library-sqlite
```

## Comparaison (ordres de grandeur, post-fiabilisation)

|Opération|AsyncStorage mémoire|SQLite|
|---|---|---|
|Import 1k (avec dédup)|très rapide (1 JSON)|centaines de ms|
|Édition 1 partie|reserialize tout|peu d’écritures SQL ciblées|
|Page 50 / recherche|RAM|index SQL, sans matérialiser tous les PGN|
|Import 10k chunks sans dédup|—|~1 s|
|Exploratoire 50k|—|quelques secondes|

## Dédup et FEN initiale

Après correction : les candidats de doublons **ne sont plus indexés par FEN**. Un corpus massif de parties depuis la position standard ne provoque plus un rassemblement O(n) par ligne via FEN. Index utilisés : id, content fingerprint, moves fingerprint, `platform\\0externalId`.

La classification stricte charge l’enregistrement complet lorsque content/annotation/rawPgn concordent, afin de comparer l’`identity` — coût acceptable vs fausse identité.

## Projection backup

`projectSnapshotV2` lit dossiers, parties+sources, annotations et tombstones dans **une** transaction, avec vérification des digests PGN. Coût mémoire = taille de la projection monolithique (plafond cloud inchangé).

Mesurer sur Pixel avant toute optimisation ultérieure (lot 07). Bundling Metro complet : **en attente** (interdit APK / Android auto dans ce lot).

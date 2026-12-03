# Validation approfondie — stockage fractionné repertoire (PR #174)

**Branche :** `cursor/openings-folder-import-fix-4ccb`  
**Base :** `major-update/0.0.8`  
**Périmètre :** sécurisation de l’architecture soft-shard avant Ready for review.

## 1. Architecture et ordre des écritures

| Étape | Action | Si échec |
|-------|--------|----------|
| 1 | Écrire / mettre à jour les enveloppes `anychess.repertoire.body.{fileId}.v1` (skip si inchangé) | Index **non** modifié ; bodies partiels = orphelins additifs ou absents |
| 2 | Écrire l’index stubbé `anychess.repertoire.v2` | Index précédent conservé ; bodies éventuellement en avance / orphelins |
| 3 | Purger les body keys dont le `fileId` n’est **pas** dans l’index durable | Best-effort ; jamais de suppression d’un body encore référencé |

**Hystérésis :** externalisation ≥ 1,5 Mo JSON hydraté ; re-inline seulement &lt; 1,0 Mo une fois déjà externalisé.

**Garantie :** un index stubbé n’est jamais écrit tant que les bodies requis de cette mutation n’ont pas été persistés. Un simple rollback mémoire (RepertoireService) reste nécessaire pour l’UI, mais ne remplace pas cette discipline disque.

## 2. Migration Preview 0.0.8 (inline → shards)

- Documents entièrement inline chargés inchangés.
- Au premier `save` au-delà du seuil : bodies puis index stubbé.
- Idempotente : restarts ×2 + re-save ne dupliquent pas les lignes ni les keys.
- Conservés : ids, dossiers / sous-dossiers, PGN / variantes / annotations dans le texte, `priority`, structure.
- Maîtrise / SRS / stats / enrichments = **autres clés** — non touchées par ce chemin.

## 3. Volumétrie (simulée — backend type Android)

Environnement de test : `LimitedRows` (plafond global ~48 Mio, max / clé ~2 Mio type CursorWindow) + `MemoryKeyValueStorage`.  
**Ce ne sont pas des mesures APK device.**

| Scénario | Fichiers | Hydraté (approx) | Index bytes | Bodies | Save / Load | Résultat |
|----------|----------|------------------|-------------|---------|-------------|----------|
| Migration inline | 250 | ~1,9 Mo | stub | 250 | ~2 ms / ~10 ms save | OK, idempotente |
| 1006 + import 33 | 1039 | shardé | petit | ≥1006 | import ~60 ms | 33 lignes persistées |
| 5000 | 5000 | ~2,1 Mo | ~2,5 Ko | 5000 | ~464 ms / ~59 ms | index ≪ 2 Mio |
| 10000 | 10000 | ~4,2 Mo | ~5 Ko | 10000 | ~1,9 s / ~108 ms | OK sous budget simulé |
| Rich annotated | 400 | ~196 Ko | inline | 0 | rapide | sous seuil → pas de shard |

## 4. Interruptions / quota / sync

Couvert par `repertoireShardValidation.test.ts` :

- Échec d’écriture d’un fragment → index précédent intact, pas de nouvelle ligne fantôme.
- Échec d’écriture de l’index après bodies → index précédent ; orphelin possible pour le nouveau `fileId`.
- Purge d’orphelins uniquement après index OK ; bodies référencés jamais effacés.
- Body manquant au hydrate → stub vide signalé (`missingBodyFileIds`), pas de wipe d’index.
- Keys body dans `listExtendedSyncableStorageKeys` + merge LWW enveloppes.
- Save / reload hors cloud OK.

## 5. Import / doublons

- 33 lignes distinctes → 33 persistées ; `duplicateCount === 0` ⇒ section UI absente (contrat source).
- Troncs communs ≠ doublons ; doublons exacts batch détectés ; `import` vs `skip`.
- Échec batch puis retry → pas de ghosts ; bilan aligné sur `imported.length`.

## 6. Limites résiduelles

1. **Quota global SQLite / AsyncStorage** : fractionner les clés évite la limite ~2 Mio / valeur pour l’index, mais la **somme** des bodies + pool partagé + backups peut encore déclencher `SQLITE_FULL`.
2. **Premier save massif** : 10 k bodies ≈ 1–2 s en Node simulé ; sur device, budget I/O plus élevé.
3. **Bodies hors pool partagé** : une clé AsyncStorage par étude (comme les batches de stats) — bien pour la taille unitaire, coût en nombre de clés.
4. **Historique `review` / autres modules** : hors de cette PR.

### Alternative si la volumétrie device reste insuffisante

Sans refonte complète maintenant : migration progressive vers **SQLite natif** (expo-sqlite / op-sqlite) pour le corpus PGN (table `repertoire_files(id, folder_id, pgn_text, …)`), en gardant l’index léger syncable. À valider produit / perf séparément — **non lancé** ici.

## 7. Distinction tests

| Type | Exécuté | |
|------|---------|--|
| Unit / integration Node (LimitedRows, Memory KV) | Oui | volumétrie, crash, migration, import |
| Typecheck mobile | Oui | |
| CI GitHub Actions | Après push | |
| APK Preview sur Pixel / emulators | **Non** | volontairement hors livraison |

## 8. Fichiers clés

- `lib/repertoire/storage/repertoireBodyShards.ts`
- `lib/repertoire/storage/AsyncStorageRepertoireStorage.ts`
- `lib/repertoire/__tests__/repertoireShardValidation.test.ts`
- `lib/repertoire/__tests__/folderImportQuotaFix.test.ts`

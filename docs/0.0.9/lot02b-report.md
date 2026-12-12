# 02B · Architecture SQLite de la bibliothèque de parties

## Décision proposée à Florian

La destination SQLite est construite **dans la base corpus existante**, derrière une interface de dépôt, **sans activer** le nouveau backend et **sans migrer** `anychess.gameLibrary.v1`. Orientation architecturale acceptée ; **fusion non autorisée**. Conserver le brouillon.

Base : `major-update/0.0.9` après #228. Branche `cursor/game-library-sqlite-02b-ea59`. PR [#229](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/229). Aucune intervention 0.0.8 / main / #224 / Supabase. Aucun APK ni `versionCode`.

## Passe de fiabilisation (post-8418002)

Défauts reproduits puis corrigés :

|#|Défaut confirmé|Correction|
|---|---|---|
|1|`node:crypto` statique dans `fingerprints.ts`|SHA-256 via `personalBackup/integrity.ts` (WebCrypto / RN / Node) ; digests Unicode vérifiés|
|2|Lectures sans revalidation propriétaire ; défaut `guest`|`resolveScope` exige liaison SQL ; refuse `pending` / mismatch ; `invalidateScope` ; pas de guest implicite|
|3|`active_generation` lu en gen=`gen` vs écrit en gen=`0`|Pointeur contrôle en `generation=0` ; `prepareGeneration` ne touche pas l’actif|
|4|`prepareRecord` → `this.db` depuis une transaction|Handle `tx` obligatoire ; test d’hygiène qui échoue sur appel extérieur|
|5|Cycles de dossiers possibles|Refus self/descendant/cycle ; garde visited sur descendants|
|6|JSON invalide → objet vide|`requireJson` / `optionalJson` ; projection incomplète → erreur|
|7|Annotations séparées hors empreinte ; FEN en index doublons|Empreinte complète (+ identity) ; index doublons sans FEN ; ids externes qualifiés plateforme|
|8|Journal migration peu protégé|Owner, gen cible, transitions, compteurs/digests stricts, source `unreadable:` ≠ vide|
|9|Coût FEN standard|Candidats uniquement content/moves/external|

## 1. Architecture retenue

Étendre `anychess_openings_v1.db`. Tables `game_*` + `migration_operations`. `GameLibraryStore` reste AsyncStorage. `meta.library.active_backend = async_v1`.

## 2–5. Schéma, intégrité, historique, dédup

Voir [lot02b-sqlite-schema.md](lot02b-sqlite-schema.md). Empreintes : moves / content / annotation (PGN+coups+annotations+analyse+unknown+variantes) / identity. Jamais « identique » sur empreintes insuffisantes.

## 6. Cartographie `gameLibrary.v1`

Inchangée : store AsyncStorage, imports PGN/Chess.com/Lichess, lecteur/analyseur, sync `mergeGameLibrary`, backups, tombstones. Cache store invalidé au changement de compte (`CloudSyncEngine`).

## 7. Résultats de tests

|Suite|Résultat|
|---|---|
|SQLite 02B (sqlite + reliability + perf + non-régression)|55/55|
|Rejeu 02A (`startup02a`, `guest02a`) + openings + accountCache|41/41 ciblés|
|Typecheck mobile|OK|
|Graphe fingerprints sans `node:crypto` statique|OK|
|Digest Unicode `café ♟️` stable|OK|

Suite générale : non rejouée en entier ici ; comparer à baseline identique avant d’attribuer une régression (historique déjà rouge hors 02B).

## 8. Performance

Voir [lot02b-performance.md](lot02b-performance.md). Dédup sans index FEN ; édition toujours ciblée (peu d’écritures).

## 9. Compatibilité sauvegarde / cloud

Projections strictes : échec d’intégrité → pas de snapshot « valide ». Contrat distant monolithique inchangé. Pas de double écriture.

## 10. Risques résiduels (priorisés)

1. **Élevé** — Recette Android 02A / Expo SQLite native non prouvée.
2. **Élevé** — Activation prématurée ou ancien binaire réécrivant AsyncStorage après bascule future.
3. **Moyen** — Lectures SQL désormais transactionnelles (cohérence owner) : coût à mesurer sur Pixel.
4. **Moyen** — Projection sync monolithique hors plafond cloud.
5. **Moyen** — Suite générale historiquement rouge : baseline obligatoire.
6. **Faible** — Web corpus mémoire ; pas de favoris parties ; search UI limitée.
7. **Faible** — `identity` inclut dossier/nom : réimport après rename local = divergent (conservateur, voulu).

## 11. Préconditions 02C

Voir [lot02c-migration-contract.md](lot02c-migration-contract.md). Copie historique **sans** déduplication automatique.

## 12. SHA GitHub

Point de départ passe : `8418002a3423f481ce9b802ea6851fb0ecb0513f`.  
Commit code fiabilisation : `056025a32ce4349f9d9063ff0dd929d8a4bfa49f`.  
HEAD GitHub vérifié à la livraison : tip de la PR #229 (brouillon) — SHA exact dans la description GitHub.

# AnyChess 0.1.0 — Lot 05D.1 : prototype de synchronisation locale

Référence : `major-update/0.1.0` à `497bbcc9402d2a585c3c9e6fd613481833fd31f9`, checkpoint `checkpoint/0.1.0-lot05c`.

Ce lot relie les stores produit de la bibliothèque SQLite au contrat 05C et au serveur simulé. Aucun accès à Supabase n’a eu lieu. `REMOTE_SYNC_ENABLED` reste faux, l’outbox reste désarmée par défaut et `CloudSyncEngine` reste désactivé.

## 1. Architecture retenue

```mermaid
flowchart LR
  UI[Écrans] --> S[GuestGameLibraryStore]
  S --> D[(SQLite métier)]
  S --> O[Outbox 05B, charge canonique v2]
  O --> P[Session 05C]
  P --> M[Serveur simulé]
  P --> A[LibrarySyncAdapter]
  A --> D
  A -. notification .-> UI
```

| Fichier | Rôle |
| --- | --- |
| `lib/sqlitePreview/sync/payload.ts` | Format canonique v2, sérialisation et validation |
| `lib/sqlitePreview/sync/libraryEntities.ts` | Lecture et écriture des lignes métier comme entités |
| `lib/sqlitePreview/sync/recordLibrary.ts` | Opérations sortantes du store produit |
| `lib/sqlitePreview/sync/remote/libraryAdapter.ts` | `SyncLocalAdapter` réel |
| `lib/sqlitePreview/sync/remote/libraryClient.ts` | Client prototype, lié au propriétaire et à la session |
| `lib/gameLibrary/mainLineComments.ts` | Mise à jour ciblée des commentaires dans le PGN stocké |
| `lib/gameLibrary/saveReaderGameToLibrary.ts` | Enregistrement et mise à jour depuis le lecteur |
| `docs/0.1.0/lot05d1-supabase/anychess_sync_payload_v2.sql` | Validation SQL non appliquée |

Aucune table ni colonne SQLite n’est ajoutée. Le schéma produit reste `2`.

### Garanties

- Une modification locale écrit la donnée et l’opération dans la même transaction.
- L’adaptateur écrit directement les lignes, dans la transaction de la session, sans passer par l’outbox.
- Après convergence, un cycle ne fait plus qu’un `open`.
- L’adaptateur vérifie le propriétaire de la base à chaque appel. Le client abandonne toute réponse reçue après la fermeture de la session propriétaire.
- Après validation d’une page, les écrans de bibliothèque et le lecteur du même propriétaire sont prévenus et relisent SQLite.
- Une entité reçue avant son parent attend les pages suivantes. Le curseur durable n’avance pas tant qu’une entité attend. Si la référence reste introuvable à la fin du flux, l’entité distante est conservée en conflit.
- La suppression distante d’une partie ne détruit pas un commentaire local non synchronisé.

## 2. Format canonique

La charge métier est la version 2 du contrat 05C. La version 1 reste le format opaque du banc 05C ; l’adaptateur réel la refuse.

- JSON sans espace, clés triées par ordre des octets UTF-8.
- Nombres limités aux entiers sûrs. Caractère nul et demi-codets isolés refusés. Profondeur maximale 32.
- Le champ `v` vaut 2 et doit correspondre à `payloadVersion`.
- Le récepteur resérialise la charge et exige un texte identique.
- Les clés de premier niveau sont fermées. Une évolution passe par une nouvelle `payloadVersion`, qu’un client ancien refuse sans avancer son curseur.
- Le client et le serveur valident la charge après l’empreinte et avant toute lecture de parent. Un refus donne `invalid_payload`.
- Une suppression porte `{ "deleted": true, "id": …, "v": 2 }`.
- Une entité locale non encodable reste enregistrée localement et est isolée par le cycle.

Les coups sont transmis tels qu’ils sont stockés, FEN compris. Aucune conversion PGN ou SAN n’a lieu pendant le transfert. Ce choix s’écarte de l’encodage compact envisagé en 05C afin de garantir la conservation intégrale.

### Inventaire des champs synchronisés

Dossier (`folder`) :

| Champ | Colonne |
| --- | --- |
| `id` | `game_folders.id` |
| `name` | `name` |
| `parentId` | `parent_id` |
| `systemKey` | `system_key` |
| `sortIndex` | `sort_index` |
| `createdAt`, `updatedAt` | `created_at`, `updated_at` |

Partie (`game`) :

| Champ | Colonne |
| --- | --- |
| `id` | `games.id` |
| `folderId` | `folder_id` |
| `displayName` | `display_name` |
| `fingerprint` | `content_fingerprint` |
| `movesFingerprint` | `moves_fingerprint` |
| `headers` | `headers_json`, tous les en-têtes, y compris inconnus |
| `initialFen` | `initial_fen` |
| `moves` | `moves_json` sans les commentaires portés par les annotations |
| `hasVariations` | `has_variations` |
| `result`, `white`, `black`, `gameDate` | `result`, `white`, `black`, `game_date` |
| `importedAt` | `imported_at` |
| `sourceFileName` | `source_file_name` |
| `platform`, `externalId` | `platform`, `external_id` |
| `unknownFields`, `analysisMeta` | `unknown_fields_json`, `analysis_meta_json`, texte brut |
| `source.pgn` | `game_sources.raw_pgn` sans les commentaires de la ligne principale |
| `source.provenance` | `game_sources.provenance_json`, texte brut |
| `extraAnnotations` | lignes `game_annotations` d’un autre type que `move-comment:` |

Un coup est codé `[san, fenAfter]` ou `[san, fenAfter, autresChamps]` lorsque `ply` vaut sa position. `autresChamps` contient `nags`, tout champ inconnu et `clock` lorsque le coup n’a pas d’annotation. Les autres formes sont transmises telles quelles.

Annotation (`annotation`, identifiant `<gameId>:<ply>`) : `gameId`, `ply`, `target`, `comment` et `clock`. Voir la [fiabilisation](lot05d1-fiabilisation.md).

### Couverture des informations d’échecs

| Information | Emplacement |
| --- | --- |
| Dossiers et sous-dossiers | `folder.parentId` |
| Métadonnées, résultat, en-têtes PGN supplémentaires | `headers`, colonnes dédiées et `source.pgn` |
| Position initiale personnalisée | `initialFen` et `[FEN]` dans `source.pgn` |
| Coups | `moves` |
| Variantes imbriquées et leurs commentaires | `source.pgn` |
| Commentaires de la ligne principale | entités `annotation` |
| NAG, pendule | `moves` et `source.pgn` |
| Flèches, cases colorées, évaluations PGN | commandes `[%cal]`, `[%csl]`, `[%eval]` conservées dans les commentaires |

Le lecteur de parties ne dessine pas ces commandes PGN. Les flèches de l’analyseur et les évaluations Stockfish sont calculées en mémoire et ne sont pas des données de la bibliothèque.

### Champs exclus

| Champ | Justification |
| --- | --- |
| `workspace_id`, `generation` | Identité locale du fichier |
| `revision` | Compteur local. La révision distante est attribuée par le serveur |
| `games.updated_at` | Change à chaque commentaire. Le transmettre couplerait partie et annotation |
| `games.annotation_fingerprint` | Recalculé depuis les commentaires |
| `game_sources.raw_pgn_sha256` | Recalculé depuis le PGN |
| `game_annotations.updated_at` des commentaires | Projection locale |
| Dossier système `folder_system_unfiled` | Présent sur chaque installation. Une référence vers lui est implicite |
| `game_deleted_entities` | Recréé à la réception d’un tombstone |
| Session du lecteur, caches d’analyse | Données d’appareil selon 05A |

## 3. Persistance des annotations

Avant ce lot, le lecteur refusait un second enregistrement et n’offrait aucun moyen de modifier un commentaire. `updateGameMoveComment` n’était appelé par aucun écran et laissait `raw_pgn` inchangé.

- Le lecteur propose d’ajouter, modifier ou supprimer le commentaire du coup courant lorsque la bibliothèque SQLite est active.
- Sur une partie déjà enregistrée, ce commentaire est écrit immédiatement dans SQLite, sans enregistrer les coups d’exploration.
- Le bouton Enregistrer met à jour la partie existante.
- `moves_json`, `game_annotations`, `annotation_fingerprint` et `raw_pgn` sont écrits dans la même transaction. Les exports lisent ce PGN cohérent.
- Une modification de commentaire seule produit une seule opération `annotation`.
- Une modification de variante produit une opération `game`.
- Si la partie a changé ailleurs depuis son ouverture, l’enregistrement est refusé et le message l’indique.
- L’enregistrement depuis le lecteur conserve désormais tous les en-têtes connus et la pendule.

## 4. Tests bidirectionnels

`sqlitePreviewLot05d1LocalSync.test.ts` utilise deux fichiers SQLite indépendants, le store produit `GuestGameLibraryStore` et un serveur simulé commun. Les parties comprennent des variantes imbriquées sur trois niveaux, des NAG, une pendule, des commandes `[%cal]`, `[%csl]` et `[%eval]`, un en-tête personnalisé et une position initiale FEN.

| Scénario | Résultat |
| --- | --- |
| Création sur A, réception sur B | Réussi |
| Modification sur B, réception sur A | Réussi |
| Renommage et déplacement | Réussi |
| Modification d’une variante | Réussi |
| Modification et suppression d’un commentaire | Réussi |
| Suppression d’une partie et d’un dossier | Réussi |
| Hors connexion puis reconnexion | Réussi |
| Modification pendant un envoi | Réussi |
| Acquittement perdu | Réussi, une seule révision |
| Interruption et redémarrage | Réussi |
| Échec d’application distante | Annulé, reprise réussie |
| Conflits | Détectés, deux contenus conservés |
| Première connexion avec bibliothèque existante | Fusion après accord |
| Base vide | Récupération seule |
| Restauration d’une ancienne sauvegarde | Retour à l’état courant, aucune publication |
| Changement de compte | Isolation, réponse tardive ignorée |
| Enfant reçu avant son parent | Réussi |
| Modification isolée | Une opération envoyée, une entité reçue |
| Boucle | Aucune |

Chaque scénario de convergence compare les entités canoniques, le contenu lu par le store, l’arbre du lecteur et le PGN exporté.

## 5. Performances

Mesures Node sur disque local avec `syncLocalVolume.bench.ts`. Parties légales de 50 à 110 demi-coups, une sur quatre commentée, réparties dans 10 dossiers. Le serveur simulé tourne dans le même processus.

| Parties | Entités | Première publication | Première récupération | 1 modification | 20 modifications | Cycle à vide |
| --- | --- | --- | --- | --- | --- | --- |
| 100 | 135 | 0,33 s, 9 req., 0,88 Mo | 0,26 s, 5 req., 0,89 Mo | 6 + 5 ms, 2 + 2 req., 9 Ko | 26 + 34 ms, 2 + 2 req., 0,17 Mo | 2 ms, 1 req. |
| 1 000 | 1 260 | 2,7 s, 31 req., 8,8 Mo | 2,2 s, 11 req., 8,9 Mo | 11 + 8 ms, 2 + 2 req., 9 Ko | 26 + 41 ms, 2 + 2 req., 0,17 Mo | 8 ms, 1 req. |
| 5 000 | 6 260 | 15,8 s, 131 req., 44,1 Mo | 12,0 s, 36 req., 44,4 Mo | 36 + 25 ms, 2 + 2 req., 9 Ko | 30 + 76 ms, 2 + 2 req., 0,17 Mo | 39 ms, 1 req. |

| Parties | SQLite avant sync | SQLite émetteur | SQLite récepteur | Charges serveur | Pic de tas JS publication / récupération |
| --- | --- | --- | --- | --- | --- |
| 100 | 1,4 Mo | 2,4 Mo | 1,4 Mo | 0,8 Mo | 25 / 26 Mio |
| 1 000 | 12,2 Mo | 22,2 Mo | 12,6 Mo | 8,0 Mo | 61 / 49 Mio |
| 5 000 | 60,6 Mo | 110,1 Mo | 62,1 Mo | 40,2 Mo | 311 / 266 Mio |

Outbox : la première publication crée une ligne par entité. Après acquittement, ces lignes restent `acked` avec leur charge jusqu’à la purge de 180 jours, ce qui explique l’écart entre émetteur et récepteur. Le récepteur n’écrit aucune ligne en recevant. Une modification isolée ajoute une seule ligne.

Ces mesures incluent le serveur simulé et le comptage des octets. Elles ne qualifient pas Android.

## 6. Limites résiduelles

- Une partie pèse environ 8 Ko, contre 1,3 Ko pour l’encodage compact de 05C. Les estimations de coût de 05C doivent être revues ou un encodage sans perte plus compact doit être étudié.
- L’outbox acquittée conserve les charges complètes pendant 180 jours.
- La réconciliation reste une seule transaction.
- La mise en forme autour des commentaires de la ligne principale peut être normalisée dans le PGN stocké du récepteur. Le contenu est identique.
- Les commentaires de variantes voyagent avec la partie.
- Le store produit n’a pas d’action de déplacement de dossier. `parentId` est néanmoins synchronisé.
- Aucune résolution de conflit : elle relève de 05E.
- Les écritures de l’ancien écran `SqlitePreviewRoot` ne produisent toujours pas d’opérations.
- L’interface du lecteur a été vérifiée par tests de composant et de store, sans exécution sur appareil.
- La version 1 opaque reste admise par le contrat pour le banc 05C.

## 7. Prérequis du contre-audit

1. Rejouer `sqlitePreviewLot05d1LocalSync.test.ts`, `test:sqlite-preview`, `test:game-library-sqlite` et le typecheck.
2. Rejouer `syncPayloadV2Sql.probe.ts` sur PGlite.
3. Examiner la séparation entre partie et annotations, et l’attente des références.
4. Examiner le refus d’écrasement dans le lecteur.
5. Vérifier qu’aucun module produit n’importe `sync/remote/`.

## 8. Préparation de la validation Supabase isolée

Après autorisation distincte :

1. Appliquer `anychess_sync_v1.sql` puis `anychess_sync_payload_v2.sql` sur un Supabase local.
2. Fermer la version 1 avec `min_payload = 2`.
3. Brancher `createRpcSyncTransport` sur le client Supabase de test et réutiliser `LibrarySyncClient`.
4. Rejouer les scénarios bidirectionnels avec deux comptes.
5. Mesurer le coût de `valid_payload_v2`, environ 2 ms par partie sur PGlite.
6. Suivre ensuite le plan de [lot05c-tests-validation.md](lot05c-tests-validation.md).

## 9. Validation

| Suite | Résultat |
| --- | --- |
| `sqlitePreviewLot05d1LocalSync.test.ts` | 24 / 24 |
| `test:sqlite-preview` | 447 / 447 et 8 / 8 Metro |
| `test:game-library-sqlite` | 287 / 287 |
| Authentification, lecteur, bibliothèque, export, commentaires, analyseur | 250 / 250 |
| `i18nCoverage` | Réussi |
| `typecheck` | Réussi |
| `check:android-pipeline`, `check:android-autolinking` | Réussis |
| `syncSqlParity.probe.ts` | Identique au simulateur |
| `syncPayloadV2Sql.probe.ts` | 35 cas identiques, deux bibliothèques convergées via SQL |

Le seul test 05C modifié porte la version inconnue de 2 à 3.

## 10. Verdict

**GO** pour le contre-audit du lot 05D.1. Deux bibliothèques SQLite réelles convergent dans les deux sens, sans perte silencieuse, double application, boucle ni mélange de comptes dans les scénarios testés.

**NO-GO** pour toute activation produit, migration distante, compilation APK ou démarrage de 05E sans nouvelle décision.

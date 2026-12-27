# AnyChess 0.1.0 — Lot 05C : contrats distants

Référence : `major-update/0.1.0` à `54ca3d44c34272ed36c6d6d6e718ff5d13f68f81`. Checkpoint précédent : `checkpoint/0.1.0-lot05b`.

Ce lot fixe le contrat de synchronisation de l’architecture SQLite-first. Il fournit les types TypeScript, une interface de transport, une session de protocole de test, un serveur simulé en mémoire et une proposition SQL locale. Rien n’est appliqué à Supabase. La synchronisation produit reste désactivée.

Documents liés : [fiabilisation](lot05c-fiabilisation.md), [modèle Supabase](lot05c-supabase.md), [coûts et volumétrie](lot05c-couts-volumetrie.md), [tests et validation](lot05c-tests-validation.md), [rapport](lot05c-rapport.md).

## 1. Architecture

```mermaid
flowchart LR
  UI[Écrans] --> S[(SQLite)]
  S --> O[Outbox 05B]
  O --> P[Session de protocole]
  P --> T[SyncTransport]
  T --> M[Serveur simulé, tests]
  T -. 05D, après autorisation .-> R[RPC Supabase v1]
  R --> D[(Schéma privé anychess_sync)]
  P --> A[SyncLocalAdapter, 05D]
  A --> S
```

Les priorités sont, dans l’ordre, l’intégrité des données, la sécurité et l’isolation, les performances, la maintenabilité, puis les coûts. Le forfait gratuit de Supabase n’est pas une contrainte d’architecture.

Principes :

- SQLite reste l’autorité locale. Le serveur conserve l’état courant du compte, une ligne par entité.
- Chaque changement reçoit un numéro de séquence propre à l’espace. La lecture ne renvoie que les entités modifiées depuis le curseur du client.
- Il n’existe aucune opération de remplacement global. Une suppression n’existe que sous forme d’opération explicite.
- Toute installation commence par une réconciliation. Le serveur refuse toute publication avant sa fin.
- Les écritures passent uniquement par six RPC. Les tables ne sont pas accessibles au client.

| Fichier | Rôle |
| --- | --- |
| `artifacts/mobile/lib/sqlitePreview/sync/remote/contract.ts` | Types, limites, erreurs, curseurs, lots |
| `artifacts/mobile/lib/sqlitePreview/sync/remote/rpcTransport.ts` | Correspondance vers les RPC, sans connexion |
| `artifacts/mobile/lib/sqlitePreview/sync/remote/consent.ts` | Consentement durable de première publication |
| `artifacts/mobile/lib/sqlitePreview/sync/remote/validate.ts` | Contrôle des réponses du serveur |
| `artifacts/mobile/lib/sqlitePreview/sync/remote/session.ts` | Session de protocole sur l’outbox 05B |
| `artifacts/mobile/lib/sqlitePreview/__tests__/memorySyncServer.ts` | Serveur simulé, réservé aux tests |
| `docs/0.1.0/lot05c-supabase/*.sql` | Proposition SQL non appliquée |

## 2. Anciens mécanismes Supabase

| Mécanisme | Classement | Motif |
| --- | --- | --- |
| Supabase Auth, `auth.users`, sessions | Réutiliser | Identité commune du compte |
| `sharedProfile`, pseudo, bucket `avatars` | Réutiliser | Compte, pseudo et avatar communs selon 05A |
| `auth-confirm`, `delete-account` | Réutiliser | La suppression du compte efface les espaces par cascade |
| `sqlite_cloud_backups` et son bucket | Réutiliser, séparé | Sauvegarde historique. La synchronisation ne l’utilise pas |
| `wifiSyncPolicy`, `devicePreferences` | Réutiliser en 05D | Politique locale à l’appareil |
| `library_sync_events` préparé | Reprendre les idées seulement | Idempotence, lots, curseur. Dépend de `user_documents`, sans `app_id` |
| `opening_score_events` préparé | Isoler | Piste pour 05G, non applicable tel quel |
| Tables communautaires préparées | Isoler | Lot 06 |
| `pgn-translate` | Isoler | Hors synchronisation |
| `user_documents` et sa révision 0.0.7 | Abandonner pour 0.1.0 | Laisser en place pour l’historique, ne plus y écrire |
| `CloudSyncEngine`, `SupabaseCloud`, `syncTransport`, `mergeDocuments` | Abandonner | Moteur historique. Jamais réactivé |
| `replace_user_workspace_atomic`, `publish_workspace_generation`, `replace_workspace_with_score` | Abandonner | Remplacement global contraire au contrat |
| `user_private_backups`, `privateCloudBackups` | Abandonner | Remplacés par le lot 04 |

## 3. Identités

| Identité | Valeur | Règle |
| --- | --- | --- |
| Propriétaire distant | `auth.uid()` | Seule source d’autorité. `expectedUserId` sert uniquement de garde contre un changement de session |
| Propriétaire local | `acct-` + uid sans tirets | L’espace invité ne peut pas ouvrir de session |
| Application | `preview` ou `dev` | `production` est réservée et refusée |
| Installation | `install-<32 hex>` | Propre au fichier du compte. Conservée lors d’une restauration |
| Espace distant | `(user_id, app_id)` et `space_epoch` | `space_epoch` invalide tous les curseurs si l’espace est recréé |
| Entité | `(entity_kind, entity_id)` | Identifiant local stable, 1 à 200 caractères sans caractère de contrôle |
| Opération | `op-<32 hex>` | Unique dans l’espace. Immuable dès le premier envoi |
| Génération | entier par installation | Incrémentée à chaque réconciliation. Une requête d’une ancienne génération est refusée |

## 4. Révisions

- `local_revision` : compteur local 05B. Il n’est pas transmis.
- Révision distante : attribuée par le serveur, commence à 1, augmente de 1 à chaque changement appliqué.
- `baseRevision` : révision distante sur laquelle repose l’opération. `0` signifie que le client pense que l’entité n’existe pas à distance.
- `changeSeq` : position globale dans l’espace. Sert au curseur.

Aucune horloge client n’intervient.

## 5. Publication

Une opération porte l’entité complète. Les types 05B `create`, `update`, `move` et `rename` deviennent `upsert`. `delete` reste `delete`.

```json
{ "opId": "op-…", "seq": 42, "entityKind": "game", "entityId": "game_…",
  "kind": "upsert", "baseRevision": 3, "payloadVersion": 1,
  "payload": "{\"id\":\"game_…\"}", "digest": "<sha256 hex>" }
```

Décision du serveur, dans cet ordre :

| Condition | Résultat |
| --- | --- |
| Enveloppe invalide | `rejected invalid_op` |
| Charge de plus de 1 Mio | `rejected payload_too_large` |
| Type ou version de charge inconnus | `rejected unsupported_kind` ou `unsupported_payload` |
| Empreinte fausse | `rejected digest_mismatch` |
| `opId` connu, même enveloppe | Résultat d’origine, `replayed: true` |
| `opId` connu, enveloppe différente | `rejected op_id_reused` |
| `seq` antérieur aux accusés purgés de l’installation | `conflict stale_operation` |
| Entité absente, suppression | `converged`, révision 0 |
| Entité absente, `baseRevision > 0` | `conflict entity_missing` |
| Entité absente, `baseRevision = 0` | `applied`, révision 1 |
| Tombstone et suppression | `converged` |
| Même contenu et même version | `converged` |
| Tombstone et écriture | `conflict tombstoned`, sauf annotation dont la base est le tombstone |
| Base différente | `conflict revision_mismatch` |
| Version de charge inférieure | `conflict payload_downgrade` |
| Parent absent ou supprimé | `conflict parent_missing` ou `parent_deleted` |
| Suppression d’un parent ayant des enfants vivants | `conflict has_children` |
| Cycle de dossiers | `conflict reference_cycle` |
| Quota dépassé par cette opération | `deferred quota_exceeded`, sans accusé |
| Sinon | `applied`, révision + 1 |

Un conflit ou un rejet n’empêche pas les autres opérations du lot. Une erreur de requête annule tout le lot.

### Idempotence et accusés durables

L’état et l’accusé sont écrits dans la même transaction. L’accusé contient l’empreinte de toute l’enveloppe, le résultat et la révision. La preuve renvoyée est `ack:<opId>:<digest>`, exactement celle qu’exige `acknowledgeSyncOp`.

Après un accusé perdu, le client interroge `lookup` avant de lire. Il obtient le résultat d’origine et acquitte localement. Si le serveur n’a rien reçu, l’opération repart à l’identique.

Les accusés sont conservés au moins 180 jours, et tant que l’installation émettrice, encore active, ne les a pas déclarés réglés par `settledSeq`. Une fois purgés, `receipt_floor` empêche qu’une ancienne opération soit réappliquée.

### Modification pendant un aller-retour

L’outbox 05B conserve pour B la base connue avant l’accusé de A. Avant le premier envoi de B, la session remplace cette base par la révision obtenue par A. Seule une opération jamais envoyée peut être rebasée. Une opération déjà envoyée reste strictement identique.

## 6. Lecture, pagination et curseurs

- Curseur : `v1.<space_epoch>.<seq>.<anchor>`. `anchor` est l’empreinte chaînée des changements jusqu’à cette position.
- `pull` renvoie les entités dont `changeSeq` dépasse le curseur, au plus 200 lignes ou 2 Mio.
- La page et le nouveau curseur sont écrits dans la même transaction SQLite. Une interruption reprend au dernier curseur durable.
- `cursor_expired` si l’époque diffère ou si le curseur précède `floor`. Le client repasse par une réconciliation.
- Si `open` annonce un `head` égal au curseur local, aucun `pull` n’est émis.
- Après une publication, si les seuls nouveaux changements sont ceux du client, le curseur avance sans les retélécharger.

`snapshot` parcourt l’état complet par type puis identifiant : dossiers, parties, annotations. La première page fixe `resumeCursor`. Les changements survenus pendant le parcours sont rattrapés par un `pull` depuis ce point.

## 7. Transactions serveur

Chaque RPC est une transaction. Elle verrouille la ligne de l’espace avec `FOR UPDATE`. Deux installations du même espace sont donc sérialisées, et l’ordre de `changeSeq` suit l’ordre des validations. Un client ne peut pas sauter un changement validé en retard. Des espaces différents ne se bloquent pas.

## 8. Cycle et reprise

1. Vérifier propriétaire, application et armement.
2. Repasser les opérations `in_flight` en `retry`.
3. `open`.
4. Si réconciliation : la terminer. Sinon régler les opérations déjà envoyées par `lookup`.
5. `pull` jusqu’à la fin.
6. Vérifier la somme de contrôle de l’état si rien n’est en attente.
7. `push` par lots, une opération par entité dans chaque lot, parents avant enfants.

Un seul cycle tourne par base. Chaque écriture locale revérifie le propriétaire, l’installation et `restore_epoch`. Une réponse arrivée après une restauration est ignorée.

## 9. Erreurs et tentatives

| Code | Conduite |
| --- | --- |
| `unavailable`, `invalid_response` | Reprise 2 s, 8 s, 30 s, 2 min, puis 15 min |
| `rate_limited` | `Retry-After` plafonné à 60 s, sinon 5 s |
| `quota_exceeded` | Attente de 15 min, outbox conservée. En publication, seule l’opération concernée est différée |
| `unauthenticated` | Un renouvellement de session, puis reconnexion |
| `stale_generation`, `reconcile_required`, `cursor_expired`, `invalid_cursor` | Nouveau cycle par `open` |
| `owner_mismatch`, `unsupported_app`, `unsupported_protocol`, `invalid_request`, `mass_delete_refused` | Arrêt |
| `batch_too_large` | Lot réduit de moitié ; une opération seule est isolée |

Aucune erreur n’efface de donnée locale ni d’opération. Un rejet définitif passe l’opération en `blocked` et conserve sa version.

## 10. Suppressions et tombstones

Une suppression remplace la charge par une chaîne vide et garde la ligne. Les autres appareils reçoivent ce tombstone par `pull`. Un dossier ou une partie supprimés ne peuvent pas être recréés sous le même identifiant.

Le compactage retire un tombstone après 180 jours, seulement si toutes les installations actives l’ont dépassé. `floor` avance alors jusqu’à sa position.

## 11. Réconciliation

| Mode | Déclenchement |
| --- | --- |
| `initial` | Installation inconnue et base locale sans historique distant |
| `restore` | `restore_epoch` a changé |
| `expired` | Absence de plus de 180 jours, curseur absent ou expiré, ou installation inconnue avec historique local |
| `discontinuity` | Époque différente, `head` en recul, ancre divergente ou révision en recul |

Déroulement :

1. Le mode est enregistré dans `sync_meta.remote_reconcile` et le curseur local est invalidé.
2. Les opérations déjà envoyées sont réglées par `lookup`. Sans accusé, en mode `restore` ou `expired`, elles passent en conflit.
3. L’état distant est parcouru et appliqué entité par entité.
4. Les entités locales absentes du serveur sont traitées.
5. Le curseur est enregistré, puis `complete_reconcile` autorise la publication.

| Situation | `initial` | `restore` ou `expired` |
| --- | --- | --- |
| Absente localement | Appliquer le distant | Appliquer le distant |
| Même contenu | Adopter la révision | Adopter la révision |
| Contenu local synchronisé et plus ancien | Appliquer le distant | Appliquer le distant |
| Contenu local divergent sans base connue | Conflit, deux versions | Conflit, deux versions |
| Opération en attente sur la bonne base | Conservée | Conservée |
| Opération en attente divergente | Conflit | Conflit |
| Locale seulement, jamais synchronisée | Publiée en création | Conflit, ni publiée ni effacée |
| Locale seulement, anciennement synchronisée | Sans objet | Supprimée localement seulement si des tombstones ont été compactés et si la disparition n’est pas massive ; sinon conflit |
| Opération en attente sur une entité absente | Publiée si base 0 | Conflit |

Une réconciliation interrompue recommence depuis le début avec le même mode. L’application est idempotente.

## 12. Protection contre une publication destructive

- Aucune RPC de remplacement ou de purge.
- Aucune suppression n’est déduite d’une absence locale.
- Pas de publication tant que l’installation est en réconciliation.
- Une suppression exige la révision courante.
- Une restauration change `restore_epoch` et force une réconciliation.
- Garde de suppression massive : sur 24 heures et par installation, plus de 200 suppressions, ou au moins 20 représentant plus de la moitié de l’espace, exigent `confirmMassDelete`.

## 13. Première publication

Les données créées avant l’armement n’ont pas d’outbox. Leur publication exige un consentement explicite et durable, décrit dans [fiabilisation](lot05c-fiabilisation.md). Sans cet accord, la session s’arrête avant de terminer la réconciliation et renvoie `awaitingConfirmation`. En mode `initial`, après la récupération et l’accord, chaque entité locale absente du serveur reçoit une opération `create` de base 0, dossiers d’abord. L’envoi suit les lots ordinaires et reprend après interruption.

## 14. Évolution du schéma

- `protocol` et le suffixe `_v1` des RPC permettent de faire coexister deux versions.
- `entity_kinds` est un registre. Les lots 05F à 05H y ajoutent leurs types.
- `payloadVersion` est borné par type. Un client ancien ne peut pas écraser une charge plus récente.
- Un client qui reçoit un type ou une version qu’il ne comprend pas s’arrête sans avancer son curseur.
- Les champs de provenance du lot 06 sont réservés dans la charge par `ReservedProvenance`.
- La charge est un texte opaque pour le serveur. Son format relève de chaque domaine.

## 15. Contrats RPC

Toutes les RPC prennent `p_request jsonb` et renvoient `jsonb`. Champs communs : `protocol`, `expectedUserId`, `appId`, `installId`.

| RPC | Entrée supplémentaire | Sortie |
| --- | --- | --- |
| `anychess_sync_v1_open` | `restoreEpoch`, `cursor`, `settledSeq` | `protocol`, `spaceEpoch`, `head`, `floor`, `liveCount`, `stateHash`, `generation`, `state`, `mode` |
| `anychess_sync_v1_push` | `generation`, `settledSeq`, `ops[]`, `confirmMassDelete?` | `head`, `stateHash`, `results[]` |
| `anychess_sync_v1_lookup` | `generation`, `ops[]` | `results[]`, `null` si inconnu |
| `anychess_sync_v1_pull` | `generation`, `cursor`, `limit` | `entities[]`, `cursor`, `floor`, `hasMore`, `stateHash`, `rangeCount`, `pageHash` |
| `anychess_sync_v1_snapshot` | `generation`, `page`, `limit` | `entities[]`, `nextPage`, `resumeCursor`, `total`, `rangeCount`, `pageHash` |
| `anychess_sync_v1_complete_reconcile` | `generation`, `cursor`, `settledSeq` | `state`, `generation` |

Résultats d’opération :

- `{ opId, outcome: "applied" | "converged", revision, changeSeq, proof, replayed }`
- `{ opId, outcome: "conflict", reason, remote, replayed }`
- `{ opId, outcome: "rejected", code }`
- `{ opId, outcome: "deferred", code: "quota_exceeded" }`

Entité : `{ entityKind, entityId, revision, changeSeq, deleted, payloadVersion, payload, digest, originInstallId, anchor }`.

Les erreurs de requête sont levées avec le message `anychess_sync:<code>`.

| Limite | Valeur |
| --- | --- |
| Lot d’envoi | 50 opérations, 2 Mio |
| Charge d’une entité | 1 Mio |
| Page de lecture | 200 lignes, 2 Mio |
| Rétention | 180 jours |
| Installations par espace | 20 |
| Quota par espace | 256 Mio, configurable |

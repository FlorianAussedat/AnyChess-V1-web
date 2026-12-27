# Lot 05B — Réalignement et fiabilisation

| Référence | SHA |
| --- | --- |
| Branche officielle intégrée (lot 04 bis, #268) | `d885c242f5467e85e55204bdaa6a4199eec69888` |
| Premier SHA contre-audité | `30aef82f2668a079a4f1fd4c599a899554ce8a3c` |
| Dernier SHA contre-audité | `f8f0bfa63c3cd8b5f1ee2d172fd00191f65c5f14` |
| Code validé | `9013d1acc2729dc2f27806e6435a4738cc2595b1` |

## Réalignement

Cinq blocs de conflit ont été résolus : quatre dans `sqliteCloudBackupSession.ts` et un dans `sqliteCloudLogicalDigest.ts`. Les fichiers fusionnés automatiquement ont été relus. `sqliteCloudBackupResume.ts` réconciliait avant la clôture du journal cloud, ce qui aurait invalidé l’empreinte physique vérifiée à la reprise. Cet ordre est corrigé.

Les tests permanents du lot 04 bis sont inchangés. Le protocole cloud ne reçoit qu’un champ optionnel `syncReconcileId`.

## Anomalies

| Cas | Avant | Après |
| --- | --- | --- |
| Même `op_id`, révision 2 regroupée (`30aef82f`) | Révision 2 perdue | Les deux versions restent en conflit |
| Séquence après restauration (`30aef82f`) | `UNIQUE constraint failed` | Séquences uniques et croissantes |
| P1-A restaurations successives (`f8f0bfa6`) | Révision 2 effacée de `sync_conflicts` | Toutes les versions conservées une seule fois |
| P1-B opération envoyée (`f8f0bfa6`) | Retour en `pending` et contenu remplaçable | `retry`, contenu immuable, nouvelle opération séparée |
| P1-C opération acquittée (`f8f0bfa6`) | Retour en `pending` | Reste `acked` ; mise en quarantaine si l’acquittement a été purgé |

## Modèle

- `sync_conflicts` devient un ensemble de versions identifiées par leur contenu.
- `sync_outbox` porte `origin_install_id` et `restore_epoch`.
- `sync_meta` porte `restore_epoch`, `restore_reconciled` et `pruned_seq`.
- La restauration fusionne opérations, conflits, tombstones et révisions connues.

## Restauration métier et opérations techniques

Restaurer une sauvegarde choisit volontairement un ancien état métier. Cela ne réactive pas les anciennes opérations techniques.

Garanties locales du lot 05B :

- un acquittement connu de l’appareil l’emporte sur l’état plus ancien de la sauvegarde ;
- une opération technique inconnue de l’appareil est mise en quarantaine ;
- une opération potentiellement envoyée garde son identité et son contenu ;
- l’époque de restauration et le point de contrôle invalidé signalent qu’un rapprochement est nécessaire.

À définir avec le contrat serveur 05C :

- idempotence serveur par `op_id` et empreinte, y compris au-delà de la rétention locale ;
- rapprochement de l’état métier restauré avec l’état distant et création d’une nouvelle publication ;
- résolution des conflits et des quarantaines ;
- détection des opérations envoyées par un autre appareil.

## Journaux

`restoreRecovery.ts` fixe l’ordre unique : journal cloud, journal local, puis réconciliation. Le journal de réconciliation est scellé, publié atomiquement et lié au journal de fichier. Le journal local est lui aussi publié par renommage atomique.

Les interruptions réelles de processus couvrent, sur les parcours produit local et cloud : écriture temporaire, capture, déplacement de l’original, échange, adoption, clôture du journal de fichier, transaction de réconciliation, réconciliation validée et suppression du journal. Chaque cas est suivi de deux redémarrages.

## Autres corrections

- L’identité est vérifiée avant toute migration. L’adoption d’un espace restauré ne migre plus le fichier.
- Le marqueur vc5 n’est plus réécrit.
- L’adoption d’une base invitée par un compte efface l’historique de synchronisation invité.
- Un changement de compte reprend les journaux en attente du compte ouvert.
- Les charges de la bibliothèque décrivent l’entité complète. La suppression d’un dossier enregistre ses parties et annotations.
- Les projections de commentaires sont contrôlées à la validation des sauvegardes.
- L’ouverture de la base pour réconciliation passe par l’adaptateur de la plateforme.

## Limites et risques résiduels

- Aucune exécution Android. Expo Legacy ne garantit pas `fsync` lors d’une coupure électrique.
- Si le journal de réconciliation disparaît après la clôture du journal de fichier et avant la réconciliation, cette absence ne peut pas être détectée.
- Le journal de réconciliation contient l’état technique complet et grandit avec l’outbox.
- Les versions en conflit s’accumulent jusqu’à une résolution future.
- `game_sources.raw_pgn` reste la source importée lorsqu’un commentaire est modifié.
- Les écritures de l’ancien écran `SqlitePreviewRoot` et la normalisation de `ensureGuestLibrary` ne produisent pas d’opérations.
- L’identité d’installation est propre à chaque fichier propriétaire.

**NO-GO fusion** de #269 avant un nouveau contre-audit.

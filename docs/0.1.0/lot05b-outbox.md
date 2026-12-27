# Lot 05B — Outbox transactionnelle

## Garantie

Lorsque la fondation est armée, la mutation métier et l’opération sortante sont dans la même transaction. Si l’outbox échoue, la mutation est annulée. Lorsque la fondation est désarmée, aucune opération n’est enregistrée.

## Identité

Chaque opération a un `op_id` stable. La séquence `(owner_id, app_id, seq)` est unique et croissante. Le propriétaire de la session doit être celui de la base, et `app_id` doit correspondre à l’application en cours. Ces contrôles s’appliquent à l’enregistrement, à la lecture et à chaque transition.

## Regroupement

Seule une opération `pending` jamais envoyée (`attempt_count = 0`) est mise à jour sur place. Une création regroupée reste une création. La charge décrit l’entité complète. La révision ne recule jamais.

Une opération envoyée (`in_flight`, `retry`, `acked`) n’est jamais réécrite. La modification suivante crée une nouvelle opération, qui ne peut partir qu’après l’acquittement de la précédente.

## Statuts

| Depuis | Vers |
| --- | --- |
| `pending` | `in_flight`, `conflict`, `blocked` |
| `retry` | `in_flight`, `conflict`, `blocked` |
| `in_flight` | `acked`, `retry`, `conflict`, `blocked` |
| `conflict` | `blocked` |
| `blocked` | aucun |
| `acked` | aucun |

Un conflit non résolu retient toutes les opérations de l’entité. Chaque mutation suivante est conservée comme une version distincte dans `sync_conflicts`.

## Acquittement

Uniquement depuis `in_flight`, avec la preuve `ack:<op_id>:<digest>`. Une révision distante fournie fait avancer `remote_revision` et `base_revision`. Rejouer la même preuve est sans effet. Une autre preuve est refusée. Le lot 05B n’envoie rien au serveur.

## Tombstones

Recréer un dossier ou une partie supprimés produit un conflit et conserve le tombstone. Un commentaire de coup est un emplacement réutilisable de sa partie : il peut être recréé avec une révision supérieure.

Les opérations acquittées de plus de 180 jours peuvent être purgées sans réutiliser leurs séquences. Un tombstone de plus de 180 jours n’expire que si aucune opération ni aucun conflit ne reste ouvert pour son entité. Les conflits n’expirent pas.

## Avant l’activation future

Les données déjà présentes n’ont pas d’historique d’outbox. La première publication devra lire l’état courant.

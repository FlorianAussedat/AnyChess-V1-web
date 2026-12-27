# Lot 05B — Outbox transactionnelle

## Garantie

Lorsque la fondation est armée, la mutation métier et l’opération sortante sont dans la même transaction. Si l’outbox échoue, la mutation est annulée. Sans réseau, l’écriture locale reste possible.

Lorsque la fondation est désarmée, la mutation métier réussit et aucune opération n’est enregistrée.

## Identité

Chaque opération a un `op_id` stable. La séquence `(owner_id, app_id, seq)` est déterministe. Le propriétaire et la variante isolent les lignes.

## Regroupement

Une opération encore `pending` pour la même entité est mise à jour sur place. Son `op_id` et sa `base_revision` restent ceux de la première écriture non publiée. Une opération déjà `in_flight` n’est pas regroupée : la modification suivante crée une nouvelle opération.

Les opérations acquittées de plus de 180 jours peuvent être purgées. Les opérations en attente ne sont pas purgées.

## Statuts

`pending`, `in_flight`, `acked`, `retry`, `conflict`, `blocked`.

Transitions autorisées : `pending` et `retry` vers `in_flight`, `conflict` ou `blocked` ; `in_flight` vers `acked`, `retry`, `conflict` ou `blocked` ; `conflict` seulement vers `blocked`. `acked` et `blocked` ne sortent pas. Un conflit non résolu ne redevient pas une opération envoyable.

Une opération n’est acquittée que depuis `in_flight`, avec une preuve liée à son empreinte. Le lot 05B n’envoie rien au serveur. La preuve de test n’est pas un accusé distant.

Une opération `in_flight` ou `acked` n’est pas réécrite. La mutation suivante crée une autre opération. Le propriétaire de la base et la variante Preview ou Dev sont vérifiés avant chaque transition. La recréation d’une entité encore tombstone est enregistrée en conflit, et le tombstone reste.

## Avant l’activation future

Les données déjà présentes n’ont pas d’historique d’outbox. La première publication devra lire l’état courant, pas supposer que chaque ancienne modification a une opération.

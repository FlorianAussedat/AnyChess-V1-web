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

Une opération n’est acquittée qu’avec une preuve durable. Le lot 05B n’envoie rien au serveur. La preuve de test n’est pas un accusé distant.

## Avant l’activation future

Les données déjà présentes n’ont pas d’historique d’outbox. La première publication devra lire l’état courant, pas supposer que chaque ancienne modification a une opération.

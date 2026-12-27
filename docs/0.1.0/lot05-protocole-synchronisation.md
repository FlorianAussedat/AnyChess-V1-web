# AnyChess 0.1.0 — Lot 05A : protocole de synchronisation

Contrat proposé. Aucune implémentation n’est commencée.

## Portée validée

Le protocole s’applique à une variante à la fois : `preview`, `dev`, et plus tard la variante de production. Deux appareils de la même variante et du même compte convergent. Une base vide ne publie pas de suppression. Les opérations antérieures à l’activation locale n’ont pas d’entrée d’outbox : la première publication devra photographier l’état local existant.

## Identités

| Identité | Rôle | Stable |
| --- | --- | --- |
| `auth.uid()` | Propriétaire distant | Oui, pour le compte |
| `acct-` + uid sans tirets | Propriétaire SQLite | Oui, pour le compte |
| `app_id` | `preview` ou `dev` | Oui, par application |
| `device_id` | Appareil d’origine d’une opération | Oui, tant que l’installation dure |
| `space_id` | Fichier local | Non, après réinstallation |
| `entity_id` | Partie, dossier, fichier, document | Oui, après création |
| `op_id` | Opération sortante | Oui, UUID créé avec l’écriture |
| `base_revision` | Révision distante connue au moment de l’écriture | Oui, pour cette opération |
| `cursor` | Position de lecture distante | Oui, monotone par propriétaire et application |

`device_id` sert au diagnostic et à l’idempotence. Il n’arbitre pas un conflit. L’heure locale du téléphone n’arbitre pas un conflit.

## Écriture locale

```mermaid
sequenceDiagram
  participant UI as Écran
  participant DB as SQLite
  participant Out as Outbox
  UI->>DB: BEGIN
  DB->>DB: Écrire la donnée et incrémenter la révision locale
  DB->>Out: Insérer op_id, entité, base_revision, empreinte, charge
  DB->>DB: COMMIT
  Note over DB,Out: Hors ligne, la transaction suffit
```

Règles :

- Si la transaction échoue, ni la donnée ni l’outbox ne restent.
- Plusieurs modifications successives de la même entité peuvent être compactées dans l’outbox tant qu’aucune n’a été publiée. La dernière charge et la première `base_revision` encore non acquittée sont conservées.
- Une opération déjà publiée et non acquittée n’est pas compactée avec une modification plus récente. La plus récente attend son propre `op_id`.
- Les tables de synchronisation devront être admises par une nouvelle version de schéma. Le garde actuel les refuserait.

## Publication

Le client publie par lots, au plus 50 opérations ou 2 Mio, comme le protocole de bibliothèque déjà préparé.

Le serveur, dans une RPC :

1. Vérifie `auth.uid()` et `app_id`.
2. Si `op_id` est déjà connu, renvoie l’accusé d’origine.
3. Si la révision distante courante est encore `base_revision`, accepte, incrémente la révision distante, écrit l’état et le journal, renvoie la nouvelle révision.
4. Si la révision distante a avancé et que l’empreinte diffère, refuse l’écrasement et renvoie un conflit avec l’état distant.
5. Si la révision distante a avancé mais que l’empreinte est identique, traite l’opération comme déjà convergée.

L’accusé est écrit localement dans la même base, puis l’opération passe à `acked`. Elle n’est retirée qu’ensuite. Une réponse perdue se rejoue avec le même `op_id`.

## Lecture

Le client tire les événements dont la position est supérieure au curseur local. Il applique chaque événement dans une transaction :

- Entité absente localement : insertion.
- Révision locale égale à la base attendue et outbox vide pour cette entité : application.
- Outbox locale non vide pour cette entité : l’événement distant est conservé comme conflit ou comme base, et la modification locale reste.
- Même révision et même empreinte : ignoré.
- Même révision et empreinte différente : conflit, aucun écrasement.

Le curseur n’avance qu’après COMMIT local. Une interruption reprend au dernier curseur durable.

## Modifications pendant un aller-retour

Scénario interdit de perte :

1. L’appareil publie l’opération A.
2. Avant l’accusé, l’utilisateur enregistre la modification B.
3. L’accusé de A arrive.

A peut être acquittée. B reste dans l’outbox, avec sa propre révision. L’application d’un état distant ne doit pas remplacer B. Le test correspondant est obligatoire avant tout GO de prototype.

## Première récupération

Une bibliothèque volumineuse ne descend pas en un seul document.

1. L’appareil vide constate l’absence de curseur.
2. Il demande l’état courant paginé, dossiers puis parties, ou un journal depuis l’origine.
3. Il applique page par page et rend l’interface utilisable dès les premiers dossiers.
4. Il ne publie rien tant que cette récupération n’est pas terminée, sauf une modification locale nouvelle, qui reste en outbox et part après.
5. Une base locale non vide ne suit pas ce chemin d’écrasement. Elle réconcilie entité par entité.

## Suppressions

Une suppression écrit un tombstone local et une opération `delete`. Le serveur conserve le tombstone. Un appareil retardataire qui revient avec une ancienne révision reçoit le tombstone et ne ressuscite pas l’entité.

Un appareil absent plus longtemps que la rétention des tombstones doit refaire une récupération d’état courant, puis réconcilier ses propres opérations encore en outbox. Il ne doit pas republier une entité absente de l’état courant sans décision. La durée de rétention proposée est de 180 jours, révisable après mesure. Elle doit dépasser la durée hors ligne acceptable annoncée au produit.

## Déclencheurs

| Déclencheur | Action | Délai proposé |
| --- | --- | --- |
| Écriture locale | Outbox immédiate | Aucun réseau |
| Modifications successives | Regroupement | 2 secondes après la dernière écriture, 8 secondes au plus |
| Fin d’exercice ou d’activité | Publication | Immédiat si le réseau est disponible |
| Démarrage, connexion, retour au premier plan | Pull puis push | Immédiat |
| Retour du réseau | Reprise | Immédiat, avec le délai de regroupement |
| Fermeture d’activité | Tentative courte | Seulement si le processus tourne encore |
| Demande manuelle | Pull puis push | Immédiat, exceptionnelle |
| Arrière-plan système | Opportuniste | Seulement si Android ou iOS l’accordent |

Aucun coup joué dans le lecteur ne déclenche une requête. La partie enregistrée, l’annotation enregistrée et la préférence enregistrée le peuvent, après regroupement.

L’application ne promet pas une synchronisation lorsqu’elle est complètement arrêtée.

## Erreurs, reprises, limites

- Réseau coupé : état hors connexion, outbox conservée, aucun effacement local.
- `401` ou `403 bad_jwt` : un renouvellement, comme au lot 04. Ensuite, reconnexion nécessaire.
- `429` : respecter `Retry-After`, plafond 60 secondes, sinon 5 secondes, comme le lot 03.
- `5xx` et délai : reprise progressive 2 s, 8 s, 30 s, 2 min, puis 15 min, bornée. Pas de boucle serrée.
- Conflit : arrêt de l’écrasement pour cette entité, poursuite des autres entités.
- Changement de compte : les réponses de l’ancien propriétaire sont ignorées. Le bail de session existe déjà.
- Wi-Fi seulement : réutiliser la politique actuelle, en la gardant locale à l’appareil.
- Données mobiles et batterie : pas de publication opportuniste d’une grosse bibliothèque en arrière-plan. Le premier plan reste le chemin normal.
- Quota ou stockage insuffisant : l’écriture locale déjà réussie reste. La publication attend. Aucun état bloqué sans nouvelle tentative possible.

Un cycle de synchronisation a un propriétaire, une application, un jeton de vol et une date de début. Un second cycle du même propriétaire attend le premier. Un cycle d’un autre propriétaire est refusé.

## Désactivation

Un drapeau local, distinct des deux verrous actuels, pourra couper le nouveau flux. La coupure laisse l’outbox en place. Elle ne vide pas SQLite. Le retour au moteur historique reste interdit.

## Contrats distants à préparer plus tard, non appliqués

Tables proposées, noms de travail :

- `sync_entities` : état courant par `user_id`, `app_id`, `entity_kind`, `entity_id`.
- `sync_ops` : journal et idempotence par `op_id`.
- `sync_tombstones` : suppressions retenues.
- RPC `sync_push_ops` et `sync_pull_ops`.

RLS : lecture et écriture du seul `auth.uid()`. Les RPC vérifient aussi `app_id`. Aucune politique `anon`. Les écritures passent par la RPC, pas par un PATCH libre de révision.

Le SQL préparé `library_sync_events` est une base d’idées. Il ne doit pas être appliqué tel quel : sa génération dépend encore de `user_documents`, et il ne sépare pas Preview et Dev.

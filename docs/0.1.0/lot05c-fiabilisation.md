# AnyChess 0.1.0 — Lot 05C : fiabilisation après contre-audit

SHA audité : `9e97ebce68eca6e8453e919c4378359b55e0dd40`.

## Avant et après

| Anomalie | Avant | Après |
| --- | --- | --- |
| Serveur remplacé par un espace vide | Bibliothèque locale vidée sans conflit | Mode `discontinuity`, données conservées en conflit, aucune republication |
| Serveur restauré à un état antérieur | Seconde partie supprimée localement | Mode `discontinuity`, les deux parties conservées |
| Charge de 2 200 000 caractères | `batch_too_large` à chaque cycle, file bloquée | Opération isolée avec diagnostic, les autres publiées |
| Quota dépassé | Création et suppression bloquées | Suppression appliquée, puis création reprise |
| Page vide avec curseur avancé | Divergence durable | Réponse refusée, curseur inchangé |

## P0 — Continuité de l’état distant

Cause : `settleLocalOnly` traitait toute absence distante comme un tombstone expiré. Le changement d’époque et le recul de `head` étaient ramenés au mode `expired`.

| Situation | Reconnaissance | Traitement |
| --- | --- | --- |
| Première connexion sur un espace neuf | Aucun historique local | `initial`, publication après accord |
| Suppression distante légitime | Tombstone reçu | Appliquée |
| Expiration normale du curseur | Même époque, curseur sous `floor` | `expired` |
| Tombstone expiré | Continuité établie, `floor > 0`, contenu local inchangé | Suppression locale |
| Réinitialisation de l’espace | `spaceEpoch` différent | `discontinuity` |
| Restauration du serveur | `head` en recul ou ancre divergente | `discontinuity` |
| Perte partielle de l’état distant | Absence sans compactage, ou disparition massive | Conflit, données conservées |

Mécanismes :

- Le serveur chaîne chaque changement : `anchor = sha256(précédent, seq, type, id, révision, empreinte)`.
- Le curseur transporte cette ancre. Le serveur garde les ancres des curseurs remis.
- Le client conserve `remote_continuity` dans `sync_meta`, même lorsque le point de contrôle est invalidé.
- Une révision distante inférieure à la base locale fait basculer en `discontinuity`.

En `discontinuity`, les entités distantes absentes localement sont importées, les contenus identiques adoptent la nouvelle révision, et tout le reste est conservé en conflit. Les opérations en attente sont retenues. Rien n’est republié automatiquement.

Limites : un client qui n’a jamais vu l’état perdu ne peut pas le détecter. Une restauration serveur suivie d’aucune divergence observable par ce client reste invisible pour lui. Après une restauration volontaire de la base Supabase, l’exploitant devrait renouveler `space_epoch` de tous les espaces. Un journal d’audit externe à la base serait nécessaire pour une preuve indépendante.

## P1 — Opérations non publiables

Cause : les opérations entraient dans un lot sans validation individuelle.

- Chaque opération est validée avant le lot, en octets UTF-8.
- Les erreurs permanentes (`invalid_op`, `payload_too_large`, `unsupported_kind`, `unsupported_payload`, `digest_mismatch`, `op_id_reused`) isolent l’opération en `blocked`.
- Les erreurs temporaires (`unavailable`, `rate_limited`, `quota_exceeded`, `invalid_response`) laissent l’opération en `retry`.
- Diagnostic : `last_error = isolated:<code>:<octets>`, exposé par `listIsolatedSyncOps`.
- Reprise : `recoverIsolatedSyncEntity` retire l’opération isolée après correction explicite et crée une nouvelle opération.
- Si le serveur répond `batch_too_large`, le lot est divisé. Une opération seule est isolée.

## P1 — Quota

Cause : le dépassement annulait tout le lot.

- Le serveur diffère seulement l’opération qui ne tient pas, sans enregistrer d’accusé.
- Le client poursuit avec les entités indépendantes, puis retente une fois les opérations différées si de la place a pu être libérée.
- Un enfant attend l’acquittement de son parent. La suppression d’un parent attend celle de ses enfants.
- L’ordre d’une même entité est inchangé.

## P1 — Réponses et curseurs

Cause : le client acceptait tout curseur croissant.

- Toutes les réponses sont contrôlées par `validate.ts`.
- Un curseur de lecture ne peut avancer que jusqu’à la dernière entité reçue, avec la même ancre. Une page vide garde le curseur.
- Le compactage place `floor` sur le dernier changement retiré, et un curseur sous `floor` est refusé. Aucun changement retiré ne peut donc se trouver après un curseur valide.
- Le snapshot vérifie l’ordre, la stabilité de `resumeCursor` et le nombre total d’entités.
- Les résultats d’envoi vérifient preuve, révision et séquence.
- `stateHash` résume les entités vivantes. Si la vue locale diverge alors que rien n’est en attente, le cycle suivant relit l’état complet.

## Audit complémentaire

- Régression de révision pendant une lecture : refus et relecture complète.
- Même révision avec un autre contenu : refus.
- Manque d’espace local : transaction annulée, curseur inchangé, erreur `sqlitepreview_storage_full`.
- Réconciliation interrompue : le mode est conservé avec l’époque de l’espace.
- Installations anciennes : une ancre absente après plus de 180 jours d’absence mène à `expired` ; sinon à `discontinuity`.
- Dépendances cycliques entre dossiers : la dépendance est ignorée pour éviter un blocage.
- Parité SQL et simulateur étendue au quota, aux charges trop grandes et aux ruptures de continuité.

## Limites restantes

- `stateHash` n’est vérifié que lorsqu’aucune opération ni aucun conflit n’est en cours.
- Les ancres ajoutent une écriture par curseur remis.
- Attendre l’acquittement du parent ajoute un aller-retour par niveau de dépendance.
- Les entités en conflit après une rupture attendent le mécanisme de résolution de 05E.
- Une réconciliation interrompue recommence au début.

## Garanties

Démontré localement : les cinq reproductions, les invariants ci-dessus et la parité sur PostgreSQL embarqué.

À vérifier sur Supabase : restauration réelle d’une sauvegarde de base, concurrence entre connexions, limites HTTP de taille, coût des ancres et comportement sous charge.

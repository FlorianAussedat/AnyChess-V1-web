# AnyChess 0.1.0 — Lot 05D.2A : validation Supabase locale

Base : `major-update/0.1.0` à `e2dfca1b7082c0e0d0f30346be16ada6fd41e497`, checkpoint `checkpoint/0.1.0-lot05d1`, PR précédente #272.

La synchronisation bidirectionnelle SQLite a été exécutée contre une instance Supabase locale réelle et jetable. Aucun projet Supabase distant n’a été consulté ni modifié. La synchronisation produit reste désactivée.

## 1. Architecture retenue

```mermaid
flowchart LR
  Store[GuestGameLibraryStore] --> SQLite[(SQLite du compte)]
  Client[LibrarySyncClient] --> Session[runSyncCycle]
  Session --> Adapter[LibrarySyncAdapter]
  Adapter --> SQLite
  Session --> Rpc[createRpcSyncTransport]
  Rpc --> Supa[createSupabaseSyncTransport]
  Auth[SupabaseCloudAuth] --> Supa
  Supa --> Kong[Kong]
  Kong --> Rest[PostgREST]
  Rest --> PG[(PostgreSQL anychess_sync)]
```

- Le protocole, la session, l’adaptateur et les contrôles de réponse sont ceux de 05C et 05D.1. Aucun second mécanisme de synchronisation n’est ajouté.
- `sync/remote/supabaseTransport.ts` fournit seulement l’appel HTTP attendu par `createRpcSyncTransport`. Le classement des erreurs reste dans `syncErrorFromRpc`.
- Les sessions viennent du client d’authentification de l’application, `SupabaseCloudAuth`.
- Un transport est lié à un compte et à une application. Il vérifie l’identité de la session et du jeton avant l’envoi, puis à nouveau après la réponse.
- Tant que `REMOTE_SYNC_ENABLED` vaut `false`, le transport exige `harness: true` et n’accepte qu’une origine `127.0.0.1` ou `[::1]`. Il refuse les clés privilégiées et les redirections.
- Délai d’attente de 30 s sur l’en-tête et le corps. Tailles de requête et de réponse bornées. Un seul renouvellement de jeton après un 401.

## 2. Environnement réellement exécuté

| Composant | Version |
| --- | --- |
| Système | Ubuntu 24.04.5, 4 vCPU, 16 Go de RAM |
| Node / pnpm | 22.24.0 / 10.33.4 |
| Docker | 29.1.3 |
| Supabase CLI | 3.8.0 |
| PostgreSQL | `supabase/postgres:17.12.0.012` |
| Auth | `supabase/gotrue:v2.200.0`, jetons ES256 |
| PostgREST | `supabase/postgrest:v16.8` |
| Passerelle | `supabase/kong:2.8.1` |

Seuls ces quatre services sont démarrés. Realtime, Storage, Studio, Edge Runtime et Analytics sont désactivés. Les ports 56521 et 56522 n’écoutent que sur `127.0.0.1`.

Sur cette machine, des règles `iptables-legacy` préexistantes bloquaient le trafic entre conteneurs. Il a fallu autoriser les ponts Docker `br-+` dans la chaîne `DOCKER-USER` héritée.

Ordre d’application SQL :

1. [`anychess_sync_v1.sql`](lot05c-supabase/anychess_sync_v1.sql)
2. [`anychess_sync_payload_v2.sql`](lot05d1-supabase/anychess_sync_payload_v2.sql)
3. [`anychess_sync_hardening.sql`](lot05d2a-supabase/anychess_sync_hardening.sql)

Les deux propositions antérieures s’appliquent sans modification avec le rôle `postgres` non superutilisateur de Supabase.

`supabase issues` en local : aucun problème de sécurité. Deux informations de performance : la clé étrangère `entities_entity_kind_fkey` sans index dédié, et des index inutilisés sur une base neuve. `supabase db lint` ne signale que des avertissements de volatilité et d’initialisation de tableaux.

## 3. Modifications apportées

| Fichier | Modification |
| --- | --- |
| `sync/remote/supabaseTransport.ts` | Nouveau transport Supabase |
| `sync/remote/rpcTransport.ts` | Classement des erreurs PostgreSQL transitoires et du compte supprimé |
| `guestLibraryStore.ts` | Le store détaché de test ne retient plus son dernier résultat |
| `docs/0.1.0/lot05d2a-supabase/anychess_sync_hardening.sql` | Retrait de `service_role` et fermeture de la version 1 |
| `scripts/lot05d2a/` | Lancement reproductible de l’instance jetable |
| `__tests__/localSupabase/` | Suite d’intégration et mesures |
| `__tests__/sqlitePreviewLot05d2aTransport.test.ts` | Contrôles hors ligne du transport |
| `lot05d1Fixture.ts`, `lot05d1Crash.probe.ts` | Rejeu possible contre un autre serveur |
| `syncVolumeGames.ts` | Générateur de parties partagé, extrait sans changement de `syncLocalVolume.bench.ts` |
| `package.json` | `test:local-supabase` et `bench:local-supabase` |

Aucune table ni colonne SQLite n’est modifiée. Aucun module produit n’importe `sync/remote/`.

## 4. Résultats multi-appareils

`convergence.it.ts` utilise trois bibliothèques SQLite indépendantes du même compte, chacune avec sa propre session Auth. Après stabilisation, `converged()` compare les entités canoniques entre elles et avec PostgreSQL, les dossiers, les coups, l’arbre du lecteur et le PGN exporté. Il valide la sauvegarde, exige une outbox et des conflits vides, puis un cycle à vide sans dépendance en attente.

| Scénario | Résultat |
| --- | --- |
| Première publication après consentement explicite, refus puis accord | Réussi |
| Bibliothèque initialement vide | Réussi |
| Bibliothèques préexistantes différentes | Réussi |
| Création, renommage et déplacement de dossiers | Réussi |
| Création, modification, renommage et déplacement de parties | Réussi |
| Import PGN complexe et multi-parties | Réussi |
| Annotations, commentaires, NAG, pendules, variantes et en-têtes | Réussi |
| Suppression et recréation d’une annotation, suppression et réimport d’une partie | Réussi |
| Modifications hors connexion et simultanées | Réussi |
| 120 opérations en quatre envois | Réussi |
| Pages d’une à sept entités | Réussi |
| Dépendances reçues dans l’ordre inverse | Réussi |
| Publication fractionnée d’une partie et de 53 annotations | Réussi, attente signalée jusqu’à complétion |
| Interruptions et redémarrages des trois installations | Réussi |

`replay05d1.it.ts` rejoue les 47 tests 05D.1 sur Supabase local, dont les régressions des contre-audits et les sept cas de publication fractionnée. Un seul de ces tests, « rejects invalid payloads on the server before reading references », instancie directement le simulateur. Ce cas est couvert sur Supabase par `contract.it.ts`.

Le store produit n’a pas d’action de déplacement de dossier. Le test enregistre ce déplacement par le même chemin que le store.

## 5. Résultats de concurrence et d’incidents

| Scénario | Résultat |
| --- | --- |
| Deux connexions PostgreSQL indépendantes sur le même espace | Sérialisées par le verrou d’espace ; une transaction annulée ne laisse rien |
| Quatre publications HTTP simultanées | `change_seq` continu, un seul gagnant sur l’entité partagée |
| Même lot envoyé deux fois en parallèle | Une application, un rejeu |
| Deux modifications concurrentes de la même entité | Un conflit, deux versions conservées |
| Suppression pendant une modification | Modification conservée, conflit enregistré |
| Déplacement pendant la suppression du dossier cible | Aucune référence orpheline, conflit enregistré |
| Processus tué avec une opération `in_flight`, avant ou après validation serveur | Reprise sans doublon |
| Interruption pendant la récupération initiale et perte de `completeReconcile` | Reprise complète |
| Expiration du jeton pendant une requête en cours | La requête aboutit, le cycle suivant continue |
| Quota atteint | Opérations différées, publiées après libération |
| Erreurs temporaires 500, 502, 503 | Reprise au cycle suivant |
| Arrêt de PostgREST puis redémarrage de toute l’instance | État conservé, reprise réussie |
| Absence de plus de 180 jours | Réconciliation `expired`, aucune résurrection |

Les conflits légitimes restent dans `sync_conflicts` pour 05E.

### Sauvegardes et restauration

`restore.it.ts` passe par les parcours produit de sauvegarde locale et cloud.

| Scénario | Résultat |
| --- | --- |
| Restauration d’une ancienne sauvegarde | Identité d’installation conservée, curseur invalidé, retour à l’état courant sans publication |
| États `pending`, `retry`, `in_flight`, `acked`, `conflict` | Toutes les opérations et preuves conservées ; seule l’opération jamais envoyée et identique des deux côtés est publiée |
| Opération divergente et restauration interrompue | Deux versions conservées, reprise après interruption de la réconciliation |
| Restauration pendant une lecture | Réponse ignorée |
| Dépendance en attente au moment de la sauvegarde | Reconstruite puis résolue |
| Recul du serveur | `discontinuity`, données locales conservées, aucune publication |
| Serveur reculé puis dépassé | Détecté par l’ancre |
| Remplacement de l’espace serveur | `discontinuity`, aucune republication |
| Restauration locale face à un serveur reculé | `discontinuity` |

## 6. Résultats d’isolation

| Scénario | Résultat |
| --- | --- |
| Comptes A et B, deux installations chacun | Aucune donnée, opération, preuve, installation ni époque croisée dans les bases SQLite |
| Requêtes forgées avec l’identité d’un autre compte | `owner_mismatch` sur les six RPC |
| Même `installId` et même `opId` sous un autre compte | Espaces indépendants |
| Accès direct au schéma privé | Refusé par PostgREST ; RLS borne aussi `anychess_sync_writer` |
| `anon`, `service_role`, utilisateur anonyme | Refusés |
| Preview et Dev du même compte | Espaces séparés, base d’une autre variante refusée |
| Session expirée ou révoquée | Travail conservé localement, reprise après reconnexion |
| Déconnexion pendant un cycle | Réponse ignorée, reprise après reconnexion |
| Changement de compte pendant un envoi | Réponse ignorée, aucune requête suivante émise |
| Changement de session propriétaire produit | `stale_session`, aucune écriture |
| Opérations locales du compte précédent | Restent dans sa base et ne partent qu’avec son compte |

`app_id` sépare les espaces métier de Preview et Dev. Comme prévu en 05C, ce n’est pas une frontière de sécurité contre le titulaire du compte.

## 7. Anomalies découvertes

| Anomalie | Avant | Après | Test |
| --- | --- | --- | --- |
| Privilège hérité de Supabase | `service_role` avait `EXECUTE` sur les six façades publiques. L’appel échouait seulement sur le schéma privé | Seuls `authenticated` et `postgres` ont ce droit | `contract.it.ts` |
| Version 1 opaque encore admise | Une entité v1 pouvait être stockée et bloquer toutes les installations v2 de l’espace | `unsupported_payload` | `contract.it.ts` |
| Compte supprimé avec jeton encore valide | Violation de clé étrangère classée `invalid_request` | `unauthenticated` | `contract.it.ts`, test unitaire |
| Erreurs PostgreSQL transitoires | `40001` renvoyé en 409 classé `invalid_request`, donc arrêt | `unavailable`, donc reprise | `transport.it.ts`, test unitaire |
| Rétention mémoire du banc de test | Le store détaché gardait le dernier instantané : 208 Mio retenus à 10 000 parties | 17 Mio retenus | Mesures de volumétrie |

La dernière correction ne concerne que le store détaché utilisé par les tests.

## 8. Performances et volumétrie

Mesures `localSupabaseVolume.bench.ts` avec les mêmes parties que 05D.1 : 50 à 110 demi-coups, une sur quatre commentée, 10 dossiers. Le volume réseau additionne les corps de requête et de réponse. Données brutes : [`local-supabase-volume.jsonl`](lot05d2a-mesures/local-supabase-volume.jsonl).

| Parties | Entités | Première publication | Première récupération | Cycle à vide | 1 modification (envoi + réception) | 20 modifications (envoi + réception) |
| --- | --- | --- | --- | --- | --- | --- |
| 100 | 135 | 663 ms · 10 req. · 917,7 Ko | 262 ms · 5 req. · 892,8 Ko | 10 ms · 1 req. · 571 o | 18 ms · 2 req. · 10,0 Ko + 15 ms · 2 req. · 10,0 Ko | 89 ms · 2 req. · 176,8 Ko + 43 ms · 2 req. · 173,5 Ko |
| 1 000 | 1 260 | 5,77 s · 32 req. · 9,1 Mo | 2,25 s · 11 req. · 8,9 Mo | 18 ms · 1 req. · 575 o | 23 ms · 2 req. · 10,0 Ko + 17 ms · 2 req. · 10,0 Ko | 90 ms · 2 req. · 176,8 Ko + 54 ms · 2 req. · 173,6 Ko |
| 5 000 | 6 260 | 29,13 s · 132 req. · 45,8 Mo | 10,57 s · 36 req. · 44,6 Mo | 54 ms · 1 req. · 575 o | 47 ms · 2 req. · 10,0 Ko + 32 ms · 2 req. · 10,0 Ko | 91 ms · 2 req. · 176,8 Ko + 90 ms · 2 req. · 173,6 Ko |
| 10 000 | 12 510 | 68,61 s · 257 req. · 91,5 Mo | 19,82 s · 67 req. · 89,3 Mo | 102 ms · 1 req. · 579 o | 82 ms · 2 req. · 10,0 Ko + 53 ms · 2 req. · 10,0 Ko | 86 ms · 2 req. · 176,8 Ko + 131 ms · 2 req. · 173,6 Ko |

| Parties | Lot massif | Import local | Import (envoi + réception) | Suppression locale | Suppression (envoi + réception) | Reprise (envoi + réception) |
| --- | --- | --- | --- | --- | --- | --- |
| 100 | 20 | 34 ms | 112 ms · 4 req. · 189,6 Ko + 50 ms · 2 req. · 184,7 Ko | 25 ms | 55 ms · 4 req. · 15,6 Ko + 30 ms · 2 req. · 9,2 Ko | 100 ms · 4 req. · 350,4 Ko + 44 ms · 2 req. · 174,6 Ko |
| 1 000 | 100 | 204 ms | 481 ms · 6 req. · 912,3 Ko + 196 ms · 2 req. · 889,2 Ko | 163 ms | 194 ms · 6 req. · 70,8 Ko + 99 ms · 2 req. · 40,7 Ko | 459 ms · 6 req. · 1,4 Mo + 192 ms · 2 req. · 898,3 Ko |
| 5 000 | 500 | 1,10 s | 2,41 s · 16 req. · 4,6 Mo + 926 ms · 5 req. · 4,5 Mo | 927 ms | 1,08 s · 16 req. · 346,2 Ko + 468 ms · 5 req. · 199,6 Ko | 2,40 s · 16 req. · 5,0 Mo + 917 ms · 5 req. · 4,5 Mo |
| 10 000 | 1 000 | 2,97 s | 5,08 s · 28 req. · 9,2 Mo + 1,88 s · 8 req. · 8,9 Mo | 2,25 s | 2,75 s · 28 req. · 695,3 Ko + 909 ms · 8 req. · 400,2 Ko | 5,18 s · 28 req. · 9,6 Mo + 1,73 s · 8 req. · 8,9 Mo |

| Parties | SQLite avant | SQLite émetteur | SQLite récepteur | Opérations acquittées | PostgreSQL total | dont index | dont accusés | Charges serveur |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 100 | 1,4 Mo | 2,4 Mo | 1,4 Mo | 135 lignes, 802,0 Ko | 860,2 Ko | 229,4 Ko | 131,1 Ko | 802,0 Ko |
| 1 000 | 12,3 Mo | 22,3 Mo | 12,6 Mo | 1 260 lignes, 8,1 Mo | 4,9 Mo | 688,1 Ko | 524,3 Ko | 8,1 Mo |
| 5 000 | 60,7 Mo | 110,9 Mo | 62,2 Mo | 6 260 lignes, 40,3 Mo | 22,7 Mo | 2,6 Mo | 2,2 Mo | 40,3 Mo |
| 10 000 | 121,2 Mo | 221,6 Mo | 124,2 Mo | 12 510 lignes, 80,6 Mo | 45,0 Mo | 5,0 Mo | 4,4 Mo | 80,6 Mo |

| Parties | Pic de tas publication / récupération | Tas retenu après | RSS maximal | Temps HTTP publication / récupération | Requête la plus longue | Transaction SQLite la plus longue publication / récupération | Transactions SQLite p95 publication / récupération |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 100 | 35 / 31 Mio | 20 Mio | 198 Mio | 431 ms / 49 ms | 162 ms | 102 ms / 155 ms | 102 ms / 155 ms |
| 1 000 | 42 / 35 Mio | 16 Mio | 217 Mio | 3,54 s / 258 ms | 165 ms | 969 ms / 278 ms | 29 ms / 278 ms |
| 5 000 | 109 / 85 Mio | 17 Mio | 448 Mio | 16,33 s / 1,03 s | 208 ms | 4,48 s / 1,14 s | 55 ms / 290 ms |
| 10 000 | 160 / 98 Mio | 17 Mio | 796 Mio | 32,85 s / 2,04 s | 187 ms | 10,59 s / 2,25 s | 114 ms / 263 ms |

Le lot massif vaut 10 % de la bibliothèque, au moins 20 parties. La suppression massive supprime le dossier de cet import. La reprise suit une réponse d’envoi perdue puis une page de lecture perdue.

### Comparaison avec 05D.1

| Parties | Publication 05D.1 | Publication 05D.2A | Récupération 05D.1 | Récupération 05D.2A |
| --- | --- | --- | --- | --- |
| 100 | 0,29 s, 10 req. | 0,66 s, 10 req. | 0,21 s, 5 req. | 0,26 s, 5 req. |
| 1 000 | 2,2 s, 32 req. | 5,8 s, 32 req. | 1,9 s, 11 req. | 2,2 s, 11 req. |
| 5 000 | 13,9 s, 132 req. | 29,1 s, 132 req. | 10,0 s, 36 req. | 10,6 s, 36 req. |

Le nombre de requêtes et les volumes sont identiques. L’écart de publication vient du coût serveur : `valid_payload_v2` prend environ 1,9 ms par partie. La requête la plus longue des mesures dure 208 ms, loin du délai de 8 s du rôle `authenticated`.

### Risques déjà identifiés

- **Transactions longues.** La finalisation de la première publication occupe une transaction SQLite de 4,5 s à 5 000 parties et de 10,6 s à 10 000. La récupération atteint 1,1 s et 2,3 s. Le découpage proposé en 05D.1 reste nécessaire.
- **Dépendances en mémoire.** Les dépendances non résolues restent chargées pendant le cycle. Le pic de tas atteint 160 Mio à 10 000 parties et le tas retenu revient à 17 Mio. Le RSS de 800 Mio comprend SQLite et l’allocateur Node.
- **Charges acquittées.** Les opérations `acked` conservent 80,6 Mo à 10 000 parties, soit presque la moitié de la base émettrice. La rétention de 180 jours est inchangée.
- **Croissance.** La publication passe de 29 s à 69 s entre 5 000 et 10 000 parties. `nextBatch` relit toutes les têtes de l’outbox à chaque lot.

### Réseau distant et Android

Ces chiffres sont locaux. Sur un réseau distant, il faut ajouter la latence de chaque requête et le temps de transfert. Avec 100 ms de latence et 10 Mbit/s, la publication de 10 000 parties ajouterait environ 26 s de latence et 70 s de transfert. La compression gzip divise le volume par environ 5,5. Sur Android, les transactions SQLite et la sérialisation seront plus lentes. Aucune de ces estimations n’a été mesurée.

## 9. Estimation actualisée des coûts Supabase

Mesures PostgreSQL réelles à 10 000 parties : charge 8 065 o, stockage des entités 4 044 o par partie index compris, accusé 350 o, réponse 8 925 o par partie. Les tarifs et hypothèses de [05C](lot05c-couts-volumetrie.md) sont conservés.

| Parties | Base par compte | Première récupération | Egress mensuel |
| --- | --- | --- | --- |
| 100 | 0,6 Mo | 0,9 Mo | 0,4 Mo |
| 1 000 | 5,2 Mo | 8,9 Mo | 1,6 Mo |
| 5 000 | 26 Mo | 45 Mo | 7,0 Mo |
| 10 000 | 52 Mo | 89 Mo | 14 Mo |
| 50 000 | 259 Mo | 446 Mo | 67 Mo |

L’egress mensuel suppose ici que chaque modification est relue par un autre appareil, ce qui est plus prudent que l’estimation précédente.

| Utilisateurs actifs, mélange de référence | Base | Egress mensuel | Sauvegardes | Coût mensuel estimé |
| --- | --- | --- | --- | --- |
| 10 | 67 Mo | 17 Mo | 77 Mo | 0 $ |
| 50 | 285 Mo | 84 Mo | 384 Mo | 0 $ |
| 100 | 558 Mo | 169 Mo | 768 Mo | 25 $ |
| 1 000 | 5,5 Go | 1,7 Go | 7,7 Go | 25 $ |
| 10 000 | 55 Go | 17 Go | 77 Go | environ 83 $ |

La limite de 500 Mo de base du forfait gratuit serait atteinte vers 90 utilisateurs actifs. Le disque inclus dans Pro couvre environ 1 100 utilisateurs. Le quota de 256 Mio correspond à environ 33 000 parties. Ces estimations reposent sur des parties synthétiques peu annotées.

## 10. Risques résiduels

| Gravité | Risque | Proposition |
| --- | --- | --- |
| Élevée | Transaction SQLite de finalisation proportionnelle à la bibliothèque | Découpage reprenable décrit en 05D.1, section 11 |
| Élevée | Réponse de `push` ou `lookup` non bornée en cas de conflits : 50 conflits sur des entités de 1 Mio ont produit 100 Mo pour une requête de 17 Ko | Plafonner les octets de conflits par réponse et faire relire le reste, avec évolution conjointe du serveur, du simulateur et du client |
| Élevée | Aucune exécution sur Android ni sur réseau distant | Qualification 05D.2B et recette consolidée |
| Moyenne | Charges acquittées conservées 180 jours | Étudier la suppression de la charge en gardant identité, empreinte et preuve |
| Moyenne | Volume d’une partie, environ 8 Ko | Encodage sans perte plus compact |
| Moyenne | Publication fractionnée abandonnée par son émetteur | Récupération des publications abandonnées |
| Moyenne | Conflits sans résolution | Lot 05E |
| Moyenne | `nextBatch` parcourt toute l’outbox à chaque lot | Sélection incrémentale des têtes |
| Moyenne | Le client et le simulateur admettent encore la version 1 pour le banc 05C | Fermer la version 1 côté client avant déploiement |
| Moyenne | Compactage serveur non planifié | Tâche quotidienne découpée par tranches |
| Faible | La coupure d’urgence `disable` est classée `owner_mismatch` | Code dédié d’indisponibilité du service |
| Faible | Un jeton reste accepté jusqu’à son expiration après déconnexion | Comportement standard de Supabase ; le client abandonne son jeton |
| Faible | `lookup` renvoie la charge complète de chaque opération | Lookup par empreinte |
| Faible | Réponse trop volumineuse classée `invalid_response` et donc réessayée | Traité avec le plafonnement des conflits |

## 11. Éléments non testés

- Supabase distant : exclu par le périmètre.
- Android, Hermes et expo-sqlite : aucune compilation autorisée.
- Latence et bande passante réelles.
- Limitation de débit réelle de la passerelle hébergée : le 429 a été injecté par un relais local.
- Charge de nombreux comptes simultanés.
- Bibliothèque de 50 000 parties : hors des tailles demandées et au-delà du quota de 256 Mio.
- Coupure électrique de l’appareil.
- Résolution des conflits : lot 05E.

## 12. Procédure de reproduction

Prérequis : Docker local, Supabase CLI 3.8.0, Node 22 et les dépendances du dépôt.

```sh
scripts/lot05d2a/local-supabase.sh test
scripts/lot05d2a/local-supabase.sh bench 100 1000 5000 10000
```

Depuis `artifacts/mobile`, `pnpm run test:local-supabase` et `pnpm run bench:local-supabase 100 1000` font de même. Pour garder une instance :

```sh
scripts/lot05d2a/local-supabase.sh up
cd artifacts/mobile
ANYCHESS_LOCAL_SUPABASE_ENV=/tmp/anychess-lot05d2a/stack.json \
  node --experimental-strip-types --import ./scripts/register-tsx-loader.mjs \
  --test --test-concurrency=1 lib/sqlitePreview/__tests__/localSupabase/transport.it.ts
cd ../.. && scripts/lot05d2a/local-supabase.sh down
```

Garde-fous : la CLI tourne dans un environnement vidé et un dossier temporaire ; un démon Docker distant est refusé ; l’URL doit être `http://127.0.0.1:56521` ; la suite vérifie un marqueur aléatoire écrit dans la base du conteneur dédié. Les fichiers `*.it.ts` ne sont pas lancés par `test:sqlite-preview`.

## 13. Procédure de retour arrière

- Dépôt : ne pas fusionner cette PR, ou annuler ses commits. Aucun checkpoint ni benchmark historique n’est modifié.
- Instance locale : `scripts/lot05d2a/local-supabase.sh down` supprime conteneurs et volumes.
- Schéma serveur : `anychess_sync_v1_disable.sql` coupe l’accès sans perte ; `anychess_sync_v1_rollback.sql` supprime le schéma vide. Les deux ont été exécutés localement.

## 14. Prérequis du futur lot 05D.2B

1. Contre-audit et clôture de 05D.2A.
2. Autorisation explicite et projet Supabase distant isolé, distinct de `zqfxnzwtptepulmgpxhb`.
3. Décision sur le plafonnement des réponses de conflit.
4. Fermeture de la version 1 côté client.
5. Ouverture contrôlée du transport à l’origine de ce projet isolé.
6. Mesure de la latence, de la compression et des limites de la passerelle hébergée.
7. Planification du compactage.

## 15. Points pour le contre-audit indépendant

1. Rejouer `scripts/lot05d2a/local-supabase.sh test`.
2. Vérifier les garde-fous du transport et du lanceur contre un environnement distant.
3. Examiner la liaison du transport au compte et à l’application, et le renouvellement après 401.
4. Examiner le nouveau classement des erreurs PostgreSQL.
5. Vérifier que le rejeu 05D.1 atteint bien Supabase.
6. Examiner les scénarios de restauration et de recul serveur.
7. Évaluer le risque de réponse de conflit volumineuse.
8. Confirmer l’absence de branchement produit.

## Non-régression

| Suite | Résultat |
| --- | --- |
| Intégration Supabase locale | 102 / 102, deux exécutions |
| 05B | 81 / 81 |
| 05C | 83 / 83 |
| 05D.1 | 47 / 47 |
| `test:sqlite-preview`, sauvegardes et restaurations comprises | 475 / 475 et 8 / 8 Metro |
| `test:game-library-sqlite` | 287 / 287 |
| Authentification, lecteur, bibliothèque, annotations, fichiers, analyse, ouvertures, i18n | 351 / 351 |
| `typecheck` application et tests | Réussi |
| `check:android-pipeline`, `check:android-autolinking` | Réussis |
| `syncSqlParity.probe.ts` | 59 étapes identiques |
| `syncPayloadV2Sql.probe.ts` | 38 cas identiques |

## Verdicts

- **Validation du lot 05D.2A : GO.** Les scénarios exécutés sur Supabase local convergent sans perte silencieuse, doublon, boucle ni fuite entre comptes.
- **Passage en contre-audit : GO.**
- **Future validation Supabase distante isolée : GO sous conditions.** Après le contre-audit, l’autorisation du propriétaire et le traitement des prérequis de la section 14.
- **Activation produit : NO-GO.** Il manque la qualification distante et Android, le découpage des transactions, la résolution des conflits et la recette consolidée.

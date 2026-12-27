# Lot 05B — Réalignement et fiabilisation

| Référence | SHA |
| --- | --- |
| Branche officielle intégrée (lot 04 bis, #268) | `d885c242f5467e85e55204bdaa6a4199eec69888` |
| Premier SHA contre-audité | `30aef82f2668a079a4f1fd4c599a899554ce8a3c` |
| Dernier SHA contre-audité | `f8f0bfa63c3cd8b5f1ee2d172fd00191f65c5f14` |
| Troisième SHA contre-audité | `3a6563c2473922008bd0a8f269ee7df4d989ac67` |
| Code validé | `adf05260003ef66b0a7c542c2ff6cf2af8dbdeb1` |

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
| Acquittement divergent (`3a6563c2`) | `op_id` dérivé avec l’ancienne preuve | `op_id` et preuve d’origine conservés, version historique isolée |
| Journal disparu après clôture du journal de fichier (`3a6563c2`) | Ouverture d’un état incomplet | Marqueur d’obligation, ouverture bloquée |
| `sync_entity_state` après restauration (`3a6563c2`) | Révision 2 avec l’empreinte de la révision 1 | Contenu cohérent, compteur séparé |
| Plusieurs divergences dans une même restauration (`3a6563c2`) | Collision de séquence | Allocation strictement croissante |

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

## Volumes

Mesures Node sur disque local avec `syncVolume.bench.ts`. Chaque opération est modifiée après la sauvegarde, puis la même sauvegarde est restaurée trois fois.

| Opérations | Enregistrement | Regroupement | Capture | Journal initial | Restauration | Conflits | Journal suivant | Base |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 100 | 42 ms | 34 ms | 12 ms | 0,10 Mo | 74 à 83 ms | 200 | 0,31 Mo | 0,55 Mo |
| 1 000 | 363 ms | 284 ms | 41 ms | 1,0 Mo | 390 à 453 ms | 2 000 | 3,2 Mo | 3,4 Mo |
| 5 000 | 1 878 ms | 1 341 ms | 239 ms | 5,0 Mo | 2 026 à 2 045 ms | 10 000 | 15,8 Mo | 16,0 Mo |

Les restaurations suivantes ne créent ni doublon ni croissance du journal. Tant que la fondation est désarmée, le journal reste presque vide.

## Recette physique reportée à la fin du lot 05

Ces obligations sont reprises dans la [recette consolidée](lot05-recette-consolidee.md). Aucune compilation intermédiaire. Utiliser des données jetables pour les essais suivants.

1. Mettre à jour une vc5 contenant des parties annotées. Vérifier les données, deux redémarrages et l’absence d’espace vierge.
2. Restaurer une sauvegarde locale vc5 puis une sauvegarde schéma 2, deux fois chacune.
3. Restaurer une sauvegarde cloud vc5 puis une sauvegarde schéma 2.
4. Interrompre l’application pendant une restauration locale et une restauration cloud. Vérifier l’état obtenu après deux redémarrages.
5. Changer de compte après une restauration interrompue et vérifier l’isolation.
6. Mesurer la durée de restauration d’une bibliothèque représentative.
7. Sur une version instrumentée, supprimer le journal de réconciliation après la clôture du journal de fichier et vérifier le blocage.

## Limites et risques résiduels

- Aucune exécution Android. Expo Legacy ne garantit pas `fsync` lors d’une coupure électrique.
- La disparition simultanée du journal et du marqueur d’obligation ne peut pas être détectée.
- Le journal de réconciliation contient l’état technique complet. Avec 5 000 opérations divergentes, il atteint environ 16 Mo. Une rétention ou un stockage hors mémoire sera à prévoir avant l’activation produit.
- Les versions en conflit s’accumulent jusqu’à une résolution future.
- `game_sources.raw_pgn` reste la source importée lorsqu’un commentaire est modifié.
- Les écritures de l’ancien écran `SqlitePreviewRoot` et la normalisation de `ensureGuestLibrary` ne produisent pas d’opérations.
- L’identité d’installation est propre à chaque fichier propriétaire.

## Verdict

**GO pour la validation du contre-audit.** Les trois points sont corrigés et couverts sur les parcours produit. La PR #269 a été intégrée au commit `981a26f8c765f0505a9723e782f4c1d701252ced`. La qualification Android reste ouverte.

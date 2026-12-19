# Plan de cycle de vie — blocs historiques et sauvegardes internes

Aucune purge, compactage ou collecte automatique n’est implémentée. `cleanupAllowed` et `deletionAuthorized` restent `false`. Une absence de référence observée pendant un parcours incomplet n’autorise jamais une suppression.

## Racines à inventorier

| Famille | Rôle | Collecte |
| --- | --- | --- |
| Racines actives syncables | Documents live | Protégées |
| Racines de workspace | Instantanés de compte | Protégées tant que le workspace est référencé |
| Racines de sauvegarde interne `anychess.cloud.backup.*` | Copies de récupération `verifiedBackup` | Protégées ; l’index n’a pas de plafond destructif |
| Racines de récupération / journaux de restore | Reprise après interruption | Protégées tant que la restauration n’est pas résolue |
| Anciennes générations produit | États encore lisibles | Protégées jusqu’à preuve complète |
| Blocs `anychess.storage.pool.v1.chunks.*` référencés | Contenus partagés | Protégés |
| Blocs candidats non référencés | Versions remplacées ou écritures interrompues | **Non collectés** |
| Artefacts fichiers `anychess-personal-backup/` | Sauvegardes personnelles versionnées | Génération courante et précédente conservées ; pas de purge auto |
| Fichier historique `anychess-last-create.anychess` | Produit antérieur, lecture seule | Conservé ; jamais écrasé par le nouveau magasin |

## Politique proposée (non implémentée)

1. Inventorier toutes les racines, y compris illisibles. Si une racine est illisible, `referencesComplete=false` et la collecte est interdite.
2. Distinguer blocs partagés, blocs exclusifs d’un ancien workspace, anciennes racines valides, racines de récupération, blocs réellement abandonnés.
3. N’envisager une collecte qu’après : inventaire complet, aucune restauration en cours, sauvegarde personnelle validée exportée, marge d’espace pour une nouvelle génération.
4. Toute collecte future doit être explicite, journalisée, réversible tant que la preuve n’est pas close, et refusée près du plafond si elle exige des écritures supplémentaires non bornées.
5. Les sauvegardes internes identiques peuvent être dédupliquées à la création (`verifiedBackup`) ; les états métier distincts restent conservés.
6. Les artefacts personnels publient une nouvelle génération, valident, puis basculent le manifeste. La génération précédente reste sur disque.

## Saturation et synchronisation

Une saturation locale peut faire échouer `sync.backup`, `storage.pool.block_write`, `storage.pool.publish` ou `sync.apply_write`. `local_quota` pose `quotaBlocked` et suspend les reprises automatiques. Une lecture distante réussie ne prouve pas que les documents reçus ont été enregistrés. Les scores en attente (`schema_missing`) sont un domaine distinct du quota local.

Le diagnostic autonome doit rester utilisable si la sync, le compte ou le workspace sont dégradés. Il ne migre pas, ne répare pas et n’écrit pas.

## Ce qui reste hors de ce plan

- Pas d’augmentation arbitraire du quota comme correction durable.
- Pas d’activation SQLite bibliothèque.
- Pas de développement dédié à récupérer l’installation Pixel actuelle.
- La destination cible à long terme reste : petits marqueurs en clé-valeur, corpus volumineux en SQLite transactionnel, historiques en tables incrémentales, sauvegardes en fichiers versionnés. Cette migration devra accepter une installation proche du plafond sans dupliquer intégralement une base déjà saturée.

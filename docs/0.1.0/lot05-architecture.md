# AnyChess 0.1.0 — Lot 05A : architecture de synchronisation

Étude documentaire du lot 05A, mise à jour après validation du propriétaire le 27 décembre 2026. Les décisions produit de cette validation sont définitives. Le lot 05B implémente ensuite les fondations locales. Aucune migration Supabase n’est appliquée. Le moteur de synchronisation distant reste désactivé.

## Point de départ

| Référence | Valeur vérifiée le 27 décembre 2026 |
| --- | --- |
| Dépôt | `FlorianAussedat/AnyChess-V1-web` |
| PR de référence | [#266](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/266), tête `843350dc65a120481c4790c88798b078c075edd0` |
| Branche de #266 | `cursor/lot04-cloud-backup-vc4-a38b` |
| APK Preview vc5 | SHA embarqué `1b35f08f217795f6c2ed7ce8223f5a05e55d9e89` |
| Recette Pixel vc5 | GO fonctionnel rapporté. Pas de GO production |
| Branche de cette étude | `cursor/lot05a-sync-architecture-c9c6` |
| SHA de départ de cette branche | `843350dc65a120481c4790c88798b078c075edd0` |
| Branche d’intégration | `major-update/0.1.0`, tête de référence `843350dc65a120481c4790c88798b078c075edd0` |
| Trajectoire 0.1.0 | [PR #259](https://github.com/FlorianAussedat/AnyChess-V1-web/blob/a44f0028b3910cc7a70f8190efd041d9b992aae3/docs/audit-sante-architecture/trajectoire-0.1.0.md), absente de la branche produit |

La tête distante de #266 correspond à la dernière tête connue indiquée pour cette mission. Cette branche part de ce SHA. Elle ne part pas de `main`. Elle ne modifie ni #266 ni les branches d’un autre audit.

Le rattachement futur à une branche d’intégration 0.1.0 devra repartir de `843350dc`, puis intégrer cette documentation sans fusionner la synchronisation tant qu’un GO distinct n’est pas donné.

## Objectif

L’utilisateur enregistre localement, hors ligne, sans action de sauvegarde. Lorsque le réseau et la session le permettent, les modifications partent vers le compte. Un nouvel appareil récupère l’état courant après connexion. Une sauvegarde du lot 04 reste un retour volontaire vers un état historique.

## État réel de l’architecture au SHA `843350dc`

AnyChess 0.1.0 Preview et Dev sont déjà SQLite-first.

- L’autorité locale est le fichier métier du propriétaire : `sqlitepreview-guest.db` ou `sqlitepreview-account-acct-….db`.
- La session d’authentification vit dans `sqlitepreview-session.db`.
- AsyncStorage natif n’est plus le stockage métier. Une façade Metro écrit des documents entiers dans `kv_docs`.
- La bibliothèque de parties est relationnelle : `game_folders`, `games`, `game_sources`, `game_annotations`, `game_deleted_entities`.
- Les répertoires d’ouvertures sont relationnels : `folders`, `files`, `sync_deleted`.
- Préférences, maîtrise, statistiques, puzzles, finales, sessions d’activité et lecteur restent des documents `kv_docs`.
- Le journal de score d’ouverture vit dans un fichier séparé `anychess-opening-score-*.db`, hors de l’empreinte logique du lot 04.
- Le profil distant, le pseudo, la mascotte et l’avatar sont déjà synchronisés par le lot 03, hors du fichier SQLite métier.
- Le lot 04 copie le fichier SQLite entier, au plus 32 Mio, dans `sqlite_cloud_backups` et le bucket `sqlite-cloud-backups`. Cette copie est une sauvegarde, pas une propagation de modifications.

La synchronisation métier est fermée par deux verrous indépendants :

1. `cloudSyncDisabled: true` dans les extras Android Preview et Dev.
2. `isSqlitePreviewRuntime()` dans `CloudSyncEngine.sync` et dans `lifecycle.ts`.

Le runtime SQLite Preview refuse donc `sync()` même si le premier drapeau était levé. Ce double verrou doit rester en place pendant les essais du nouveau flux.

### Schéma local observé

Le garde `schemaGuard.ts` n’admet que 12 tables et refuse toute table, vue ou déclencheur supplémentaire. `PRAGMA user_version` reste `0`. La version produit est `sqlitepreview.schema = 1` et `library.schema = 1`.

Tables d’ouvertures : `meta`, `folders`, `files`, `sync_deleted`, `kv_docs`. Aucune de ces tables n’a de colonne `revision`.

Tables de bibliothèque : `game_library_meta`, `game_folders`, `games`, `game_sources`, `game_annotations`, `game_deleted_entities`, `migration_operations`. Seules `game_folders` et `games` portent `revision`. `game_annotations` n’a que `updated_at`.

Les identifiants de partie et de dossier sont de la forme `game_<temps>_<aléa>` et `folder_<temps>_<aléa>`. Ils restent stables tant que la ligne existe. Une réinstallation sans restauration crée de nouveaux identifiants d’espace. Le propriétaire distant `acct-` suivi de l’identifiant Supabase sans tirets reste stable pour le même compte.

### Chemins d’écriture observés

Aucune écriture métier n’inscrit aujourd’hui une opération sortante durable.

- `writeGuestDocument` et `GuestKeyValueStorage` écrivent `kv_docs` dans une transaction, sans révision ni journal.
- `GuestGameLibraryStore` est le store produit de la bibliothèque. Il incrémente `revision` sur renommage, déplacement et suppression. L’import écrit `revision = 1`. La suppression écrit `game_deleted_entities`.
- `SqliteRepertoireStorage` remplace le snapshot d’ouvertures, puis réécrit `sync_deleted`.
- Le store produit de bibliothèque ne contient pas de méthode `updateGame`. Les commentaires importés vivent dans `moves_json` et `game_sources.raw_pgn`. Les flèches et cases d’une partie en cours vivent dans la session de lecteur `anychess.gameSession.v1`, document exclu de la synchronisation historique. Les annotations d’ouverture sont encodées dans les commentaires PGN du fichier, puis persistées par le snapshot de répertoire.
- La table `game_annotations` est installée, contrôlée à la restauration et incluse dans l’empreinte logique. Le chemin produit invité ne l’alimente pas aujourd’hui. Le premier prototype de synchronisation d’annotation doit donc d’abord rendre l’écriture d’annotation durable, ou synchroniser le commentaire déjà persisté dans la partie.

### Moteur historique

`CloudSyncEngine` synchronise des documents `user_documents` par clé. Il relit l’inventaire distant entier, fusionne par clé, puis pousse avec une révision compare-and-swap côté client. Ce modèle ne voit pas les tables `games` et `game_folders`. La clé historique `anychess.gameLibrary.v1` est refusée en écriture dans le runtime SQLite Preview. La clé `anychess.repertoire.v2` n’est qu’une projection dont le texte PGN est vide.

Un protocole de journal paginé existe déjà : `librarySyncProtocol.ts` et le SQL préparé `library_sync_events`. Il n’est pas branché. `PREVIEW_LIBRARY_SQLITE_SYNC` vaut `false`. Le garde de schéma refuserait ses tables locales. Le SQL préparé lie encore la génération à un document `user_documents`.

## Classement des composants

| Composant | Classe | Justification |
| --- | --- | --- |
| Auth Supabase, renouvellement de session, `deletionDecision` | A | Déjà utilisés par les lots 03 et 04. Indépendants du modèle documentaire. |
| Isolation propriétaire, bail de session, barrière de restauration | A | Invariants déjà qualifiés. Le nouveau flux doit s’y brancher. |
| `wifiSyncPolicy`, `syncTransport` | A puis B | La classification réseau reste valable. L’appel doit viser le nouveau moteur. |
| Sauvegarde cloud SQLite du lot 04 | A comme sauvegarde, C comme synchronisation | Mécanisme de retour historique. Il ne propage pas les modifications. |
| Empreinte logique `sqliteCloudLogicalDigest` | B | Utile pour dédoublonner une sauvegarde et pour un contrôle de convergence. Elle ne remplace pas une révision par entité. |
| `librarySyncProtocol` et SQL `library_sync_events` | B | Ancêtre le plus proche : révision, empreinte, curseur, pages, conflit si même révision et empreinte différente. À réécrire pour le propriétaire, l’application, l’outbox transactionnelle et l’application réelle des lignes. |
| Fusions métier de `mergeDocuments` pour maîtrise, statistiques, préférences | B | Les règles de domaine restent une source d’idées. Le transport documentaire entier ne convient plus comme contrat principal. |
| `lifecycle`, `autoSyncPreference` | B | Les déclencheurs existent. Ils appellent aujourd’hui le moteur historique. |
| `CloudSyncEngine` | C | Inventaire complet, clés KV, parking d’espace, remplacement d’espace. Incompatible avec la bibliothèque relationnelle. |
| `syncableKeys` comme inventaire vivant | C | La bibliothèque n’y est plus. Le répertoire n’y est qu’un stub. |
| `user_documents` comme contrat de la bibliothèque et des répertoires | C | Un document entier ne porte pas la révision d’une partie. |
| Remplacement atomique d’espace et sauvegardes `.anychess` | C, puis E | Chemin historique. Le lot 04 a un autre contrat. |
| Verrous `cloudSyncDisabled` et `isSqlitePreviewRuntime` | D | À conserver jusqu’à un GO d’activation du nouveau flux. |
| Communauté, score distant, répertoires partagés | D | Hors du premier prototype. Lot 06 de la trajectoire. |
| Projection KV du répertoire, helpers Essai, `SqlitePreviewRoot` | E plus tard | À retirer lorsque plus aucun lecteur historique n’en dépend. |

Estimation de réutilisation, argumentée et non mesurée comme un pourcentage de lignes : environ **55 %** des fondations nécessaires existent déjà — identité, isolation, SQLite, révisions partielles, tombstones, sauvegardes, politique réseau, idées du journal de bibliothèque. Environ **15 %** demandent une adaptation. Le transport, l’outbox, le curseur distant et la résolution de conflits restent à construire. Réactiver `CloudSyncEngine` ne fournirait pas ces 30 % manquants.

## Comparaison des architectures

| Critère | Entités et révisions | Journal d’opérations et outbox | Hybride | Service spécialisé |
| --- | --- | --- | --- | --- |
| Fiabilité | Bonne si chaque écriture incrémente une révision et si le pull est paginé | Très bonne si l’opération et la donnée sont dans la même transaction | Très bonne | Dépend du fournisseur |
| Complexité | Moyenne | Élevée si chaque coup devient une opération | Moyenne à élevée, bornée par domaine | Faible côté application, forte en dépendance |
| Hors ligne | Naturel | Naturel | Naturel | Souvent naturel |
| Conflits | Révision de base + copie de conflit | Rejeu, puis état | Révision pour l’arbitrage, journal pour la durabilité | Souvent dernier écrivain ou CRDT |
| Coût Supabase | Faible si l’on publie l’état courant, pas chaque frappe | Plus élevé si le journal distant n’est pas compacté | Faible | Souvent un service supplémentaire |
| Android et iOS | Compatible | Compatible | Compatible | À vérifier, parfois un module natif |
| Existant AnyChess | Les révisions de parties existent déjà | Aucune outbox n’est installée | Peut réutiliser le protocole de journal préparé | Aucun service de ce type n’est autorisé |

Les solutions spécialisées — réplication SQLite générique, CRDT, service de sync tiers — n’apportent pas un bénéfice réel ici. Elles ajoutent une dépendance, souvent payante, et contournent l’isolation Preview / Dev déjà qualifiée. Elles ne sont pas recommandées.

### Architecture recommandée : hybride SQLite-first

```mermaid
flowchart LR
  UI[Écran métier] --> TX[Transaction SQLite]
  TX --> DATA[Ligne ou document local]
  TX --> OUT[Outbox durable]
  OUT --> BATCH[Publication par lots]
  BATCH --> RPC[RPC Supabase idempotente]
  RPC --> STATE[État distant par entité]
  RPC --> LOG[Journal distant compactable]
  LOG --> PULL[Pull par curseur]
  PULL --> APPLY[Application locale si la révision de base correspond]
  APPLY --> DATA
```

Principes :

1. SQLite reste l’autorité locale. Une écriture réussit sans réseau.
2. La même transaction écrit la donnée métier et une ligne d’outbox. Une interruption ne peut pas conserver l’une sans l’autre.
3. L’outbox porte un identifiant d’opération unique, le propriétaire, l’application, l’entité, la révision locale, la révision de base et l’empreinte.
4. Le serveur accepte l’opération une seule fois. Un rejeu du même identifiant renvoie le même accusé.
5. Le serveur conserve l’état courant de l’entité et un journal append-only. Le journal sert au pull incrémental. L’état courant sert à la première récupération et à la réparation.
6. Le client avance un curseur seulement après application locale durable.
7. Une modification locale survenue pendant un aller-retour reste dans l’outbox. L’accusé d’une opération antérieure ne l’efface pas.
8. Preview et Dev restent deux espaces. Le contrat distant porte `app_id`.
9. Une installation vide ne publie aucune suppression.
10. La sauvegarde du lot 04 reste indépendante.

Le détail du protocole est dans `lot05-protocole-synchronisation.md`. Les conflits et la restauration sont dans `lot05-conflits-restauration.md`.

## Changements SQLite à anticiper

Ces changements ne sont pas appliqués dans le lot 05A. Ils devront être une migration additive, avec montée de `sqlitepreview.schema` et de `library.schema`, mise à jour du garde, de la validation de restauration et de l’empreinte logique.

- Tables `sync_outbox`, `sync_checkpoint`, `sync_conflicts`, `sync_entity_state`.
- Colonne `revision` sur `game_annotations`, `folders`, `files` et sur les documents `kv_docs` synchronisables, ou table d’état de synchronisation équivalente.
- Tombstones d’ouvertures conservés avec une date, au lieu d’un identifiant seul réécrit à chaque snapshot.
- Identifiant d’appareil local, jamais utilisé seul pour arbitrer un conflit.
- Le garde actuel refuse toute nouvelle table. Le lot 05B devra faire évoluer ce garde sans accepter un objet inattendu.

`PRAGMA user_version` peut rester à `0` si la version produit continue d’être portée par `meta`, comme aujourd’hui. Ce choix devra être explicite dans le lot 05B.

## Interaction avec le lot 04

La synchronisation récupère l’état courant. La sauvegarde conserve un état choisi.

- Une synchronisation ne crée pas automatiquement une ligne d’historique à chaque échange.
- Une restauration historique suspend les échanges, conserve les écritures locales non synchronisées, puis réconcilie. Elle ne republie pas l’ancienne base comme vérité du compte.
- Une base vide après réinstallation récupère l’état courant. Elle ne publie pas une suppression globale.
- Le plafond de 32 Mio du lot 04 reste une limite de sauvegarde. Il ne doit pas devenir la limite de la bibliothèque synchronisée. Une bibliothèque plus grande devra se synchroniser par entités, et la sauvegarde fichier devra alors être revue dans un sous-lot distinct.

## Fonctionnement automatique, résumé

Les déclencheurs, délais et reprises sont spécifiés dans le protocole. En résumé : écriture locale immédiate ; regroupement de quelques secondes ; synchronisation au démarrage, à la connexion, au retour au premier plan, au retour du réseau, à la fin d’un exercice et à la fermeture d’une activité lorsque le système laisse encore le processus travailler. Android et iOS ne garantissent pas une synchronisation lorsque l’application est complètement arrêtée. Cette limite sera dite clairement.

## Sauvegardes automatiques

L’automatisation des sauvegardes du lot 04 est souhaitable. Elle ne doit pas entrer dans le premier prototype de synchronisation. Deux appareils qui sauvegarderaient chacun le fichier entier multiplieraient le stockage. La stratégie économique est dans le plan : sous-lot 05J, après la synchronisation de la bibliothèque, avec dédoublonnage par empreinte logique et un seul producteur logique par compte et par application lorsque c’est possible.

## Expérience utilisateur, résumé

L’écran distingue quatre faits : enregistré sur cet appareil ; transmis au compte ; sauvegarde historique disponible ; intervention réellement nécessaire. Les états proposés sont : à jour, en cours, hors connexion, modifications en attente, reconnexion nécessaire, synchronisation impossible, date de dernière réussite. Aucune refonte graphique n’est faite dans le lot 05A. Le détail est dans le plan d’implémentation, sous-lot 05K.

## Risques importants

1. Réactiver le moteur historique synchroniserait des stubs et manquerait la bibliothèque.
2. Le garde de schéma bloque toute table de synchronisation tant qu’il n’est pas migré.
3. Les annotations de partie ne sont pas toutes écrites dans `game_annotations` par le store produit.
4. Une base vide qui pousserait son état effacerait le compte.
5. Une restauration ancienne publiée comme état courant écraserait les autres appareils.
6. Les horloges locales ne peuvent pas arbitrer un conflit.
7. Le journal de score et la session de lecteur sont hors du fichier de sauvegarde actuel. Les inclure sans décision ferait diverger sauvegarde et synchronisation.
8. Le quota gratuit Supabase est déjà partagé par deux projets actifs. Le stockage fichier gratuit est de 1 Go pour l’organisation.
9. `user_documents` contient encore 27 lignes historiques, dont des documents volumineux de traduction. Le lot 05 ne doit pas les réutiliser comme état 0.1.0.
10. Preview et Dev partagent le même compte. Sans `app_id`, leurs bibliothèques se mélangeraient. Le lot 04 les sépare déjà.

## Décisions produit validées

1. Dev et Preview gardent des espaces métier séparés. Le compte, le pseudo et l’avatar peuvent rester communs. Parties, répertoires, statistiques, progression, synchronisation et sauvegardes restent séparés par variante. Deux appareils de la même variante et du même compte doivent pouvoir synchroniser. Une future variante de production aura son propre espace. Ses données ne se mélangent pas avec Dev ou Preview.
2. Aucun import automatique des données invité. Plus tard, l’utilisateur pourra choisir d’importer ou de conserver l’espace invité. Aucune suppression implicite, aucune fusion silencieuse, aucun écrasement distant.
3. Les modifications compatibles se fusionnent. Si la fusion n’est pas fiable, les deux versions sont conservées. Cela vaut pour deux commentaires différents sur un même coup, une variante modifiée des deux côtés, une suppression contre une modification, et une modification simultanée d’un répertoire. L’heure locale n’arbitre pas. Aucune modification utilisateur n’est perdue en silence.
4. Statistiques et progression suivent le compte. Leur implémentation est le lot 05G. Les événements d’apprentissage ont une identité stable. Pas de double comptage. Les indicateurs dérivés se reconstruisent depuis les événements lorsque c’est pertinent.
5. Les sauvegardes automatiques sont le lot 05J. Synchronisation et sauvegarde historique restent distinctes. 05B ne les implémente pas.
6. Les traces de suppression sont retenues 180 jours. Un client absent au-delà de cette période passe par une réconciliation complète. Il ne recrée pas automatiquement un élément supprimé. Ses modifications locales non transmises sont préservées.
7. Le lot 06 réintroduira les répertoires communautaires. Dès maintenant, le contrat prévoit l’identifiant de publication, la version téléchargée, la provenance autorisée, l’import partiel, la correspondance entre lignes originales et copies personnelles, les modifications personnelles et la disponibilité d’une nouvelle version. Une publication et sa copie personnelle restent distinctes. Une modification personnelle n’est jamais publiée automatiquement.
8. La limite de sauvegarde de 32 Mio sera réévaluée sur des mesures réelles, pour 100, 1 000, 5 000, 10 000 et 50 000 parties. Elle n’est ni supprimée ni augmentée dans 05A ou 05B.

## Verdict

**GO documentaire.** L’architecture hybride SQLite-first est retenue.

Le lot 05B est autorisé pour les fondations locales seulement. La synchronisation distante, le lot 05C, une APK et une fusion dans `main` restent hors de cette autorisation.

La première implémentation reste limitée à un dossier, une partie et une annotation réellement persistée.

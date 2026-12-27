# AnyChess 0.1.0 — Lot 05A : inventaire des données

SHA audité : `843350dc65a120481c4790c88798b078c075edd0`.
Les volumes sont des ordres de grandeur déduits du code et des plafonds existants. Ce ne sont pas des mesures d’un parc d’utilisateurs.

Légende de statut :

- **0.1.0** : persisté par le runtime SQLite Preview actuel.
- **Historique** : encore présent dans le dépôt ou sur le projet Supabase, hors du chemin produit 0.1.0.
- **Plus tard** : prévu par la trajectoire, non ouvert.

Légende de synchronisation proposée :

- **Compte** : suit l’utilisateur d’un appareil à l’autre, dans une même application.
- **Appareil** : reste local.
- **Dérivé** : recalculé, non synchronisé.
- **Déjà distant** : le compte Supabase est déjà la référence.

## 1. Comptes, profils, pseudo, avatar

| Donnée | Statut | Source de vérité actuelle | Table ou document | Identifiant | Sync proposée | Sauvegarde lot 04 | Local exclusif |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Session Auth | 0.1.0 | Session locale + Supabase Auth | `sqlitepreview-session.db` / `auth_session` | Compte | Déjà distant | Non | Jetons : oui |
| Propriétaire SQLite | 0.1.0 | `acct-` + uid sans tirets | `meta.sqlitepreview.owner` | Propriétaire | Non, dérivé du compte | Oui, dans le fichier | Non |
| Espace local | 0.1.0 | Fichier du propriétaire | `meta.sqlitepreview.space_id` | UUID d’espace | Non | Oui | Oui, sauf restauration cloud |
| Pseudo, mascotte, indicateur d’avatar | 0.1.0 | Supabase, lot 03 | Métadonnées Auth ; cache `anychess.profile.user.v1` | `auth.uid()` | Déjà distant | Cache local seulement | Cache hors ligne |
| Avatar | 0.1.0 | Bucket privé `avatars` | `{uid}/avatar.png` | uid | Déjà distant | Non | Cache et envoi en attente |
| Comptes fictifs locaux | 0.1.0, résiduel | Session DB | `local_accounts` | `owner_id` | Non | Non | Oui |

Granularité : le profil reste sur le contrat du lot 03. Il n’entre pas dans le premier prototype de bibliothèque.

## 2. Préférences, langue, thème

| Donnée | Statut | Source | Document | Identifiant | Sync | Sauvegarde | Local |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Préférences utilisateur | 0.1.0 | SQLite | `kv_docs` `anychess.preferences.user.v1` | Document unique | Compte, champ par champ | Oui | Non, sauf réglages d’appareil |
| Langue | 0.1.0 | Même document | `fr` / `en` | Champ | Compte | Oui | Non |
| Thème | 0.1.0 | Aucun stockage | Produit sombre uniquement | — | Non | Non | — |
| `syncOnWifiOnly` | Historique, normalisé | Préférences | Champ | Champ | Appareil | Oui | Oui |
| Préférences d’appareil | Clé définie | `anychess.device.preferences.v1` | Document | Appareil | Non | Si présent | Oui |
| Anciennes clés audio et coordonnées | Migration à la lecture | Anciennes clés | Scalaires | Clé | Non | Si encore présentes | Oui |

Conflit proposé : fusion par champ explicitement modifié. Le dernier écrivain global est refusé pour ce document. Fréquence : après regroupement, pas à chaque bascule si plusieurs changements se suivent. Volume : petit.

## 3. Bibliothèque de parties

| Donnée | Statut | Source | Table | Identifiant | Révision actuelle | Sync | Sauvegarde |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Dossiers | 0.1.0 | SQLite | `game_folders` | `id` | Oui | Compte, entité dossier | Oui |
| Ordre des dossiers | Partiel | `sort_index` souvent nul ; l’UI trie par nom | Colonne | Dossier | Via révision du dossier | Compte si l’ordre devient une donnée utilisateur | Oui |
| Parties | 0.1.0 | SQLite | `games` | `id` | Oui | Compte, entité partie | Oui |
| Coups et commentaires importés | 0.1.0 | `games.moves_json` | Partie | Via révision de la partie | Compte, avec la partie | Oui |
| Variantes | Conservées, ligne principale jouée | `has_variations` + `game_sources.raw_pgn` | Partie | Via la partie | Compte, avec la partie | Oui |
| PGN brut | 0.1.0 | `game_sources` | `game_id` | Pas de révision propre | Compte, avec la partie | Oui |
| Annotations relationnelles | Schéma présent | `game_annotations` | `(game_id, kind)` | `updated_at` seulement | Compte, après écriture produit réelle | Oui |
| Flèches et cases du lecteur | 0.1.0 | Session de lecteur | `anychess.gameSession.v1` | Session | Appareil, tant qu’elles ne sont pas enregistrées dans la partie | Oui, car le document est dans le fichier | Session ouverte : plutôt appareil |
| Badge d’analyse | Non persisté | Mémoire | — | — | Dérivé | Non | Non |
| Dossier système À classer | 0.1.0 | Constante `folder_system_unfiled` | Dossier | Recréé si absent | Compte, identifiant stable | Oui |

Conflit : deux ajouts hors ligne produisent deux identifiants, donc deux parties. Deux modifications de la même partie ou de la même annotation conservent les deux versions. Suppression contre modification : la suppression ne gagne pas en silence.

Suppression : tombstone `game_deleted_entities`. Aujourd’hui ces tombstones ne sont pas purgés.

Fréquence : regrouper les modifications d’une même partie. Ne pas publier chaque coup du lecteur tant que la partie n’est pas enregistrée.

Volume estimé : une partie commentée avec PGN brut se compte souvent en kilo-octets. 1 000 parties peuvent déjà approcher ou dépasser le plafond de sauvegarde de 32 Mio selon la taille des PGN. 10 000 parties dépassent ce plafond. La synchronisation par entités reste possible au-delà. La sauvegarde fichier devra être revue séparément.

Empreinte de contenu : l’import ignore un doublon de `content_fingerprint` sur le même appareil. Deux appareils hors ligne peuvent quand même créer deux identifiants pour le même PGN. La convergence devra alors fusionner ou signaler le doublon, sans en supprimer un en silence.

## 4. Répertoires d’ouvertures

| Donnée | Statut | Source | Table ou document | Identifiant | Révision | Sync | Sauvegarde |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Dossiers d’ouverture | 0.1.0 | SQLite | `folders` | `id` | Non, seulement `updated_at` texte | Compte | Oui |
| Fichiers PGN | 0.1.0 | `files.pgn_text` | `id` | Non | Compte, entité fichier | Oui |
| Ordre, priorité, activation | 0.1.0 | Colonnes | Fichier ou dossier | Non | Compte | Oui |
| Tombstones | 0.1.0 | `sync_deleted` | `id` seul | Non | Compte | Oui |
| Projection KV | 0.1.0 | Stub `anychess.repertoire.v2` et corps `anychess.repertoire.body.{id}.v1` | Fichier | Non | Non, projection | Présente dans le fichier |
| Favoris, tags, sauvegarde annotée | 0.1.0 | `anychess.openingEnrichments.v1` | Fichier | Non | Compte | Oui |
| Fiches de dossier | 0.1.0 | `anychess.openingFolderSheets.v1` | Dossier | Non | Compte | Oui |
| Préférences d’arbre | 0.1.0 si l’écran les écrit | Clés d’UI | Dossier | Non | Appareil | Si présentes | Oui |

Le snapshot d’ouvertures est aujourd’hui réécrit en entier. La synchronisation devra publier des entités, même si l’écriture locale reste un remplacement transactionnel au début. Une révision par dossier et par fichier est nécessaire.

Conflit : renommage sur A et déplacement sur B se fusionnent si les champs diffèrent. Deux modifications du même PGN conservent les deux textes.

## 5. Progression, maîtrise, répétition

| Donnée | Statut | Source | Document | Identifiant | Sync | Sauvegarde |
| --- | --- | --- | --- | --- | --- | --- |
| Maîtrise de ligne | 0.1.0 | `anychess.openingLineMastery.v1` | `fileId:pathId` | Compte, par ligne, union des tentatives | Oui |
| Activation de révision | 0.1.0 | `anychess.openingReviewLineActivation.v1` | Ligne | Compte | Oui |
| Connaissances | Dérivé | Calcul depuis maîtrise et activation | Ligne | Dérivé | Non |
| Répétition espacée | Dérivé | Reconstruit depuis le journal de statistiques | Ligne | Dérivé | Non |
| Restes Essai | 0.1.0, adoptés au boot | `sqlitepreview.opening-mastery.v1`, `sqlitepreview.progress.v1` | Document | Non, après adoption | Oui |

Stratégie : chaque tentative porte un identifiant stable. La fusion est l’union des tentatives, puis le recalcul de la maîtrise. Remplacer le document entier ferait perdre une séance hors ligne ou compterait deux fois une tentative déjà vue.

## 6. Statistiques, historique, sessions

| Donnée | Statut | Source | Document | Sync | Sauvegarde |
| --- | --- | --- | --- | --- | --- |
| Méta des statistiques | 0.1.0 | `anychess.openingStats.meta.v1` | Compte, avec tombstones de mois | Oui |
| Lots mensuels | 0.1.0 | `anychess.openingStats.batch.YYYY-MM.v1` | Compte, union par identifiant d’événement | Oui |
| Journal de score | 0.1.0, fichier séparé | `anychess-opening-score-*.db` | Plus tard, journal d’événements | Non, hors empreinte lot 04 |
| Sessions d’activité ouvertes | 0.1.0 | `anychess.activitySessions.v1` | Appareil | Oui |
| Session de lecteur | 0.1.0 | `anychess.gameSession.v1` | Appareil | Oui |

Les lots mensuels ont un plafond souple de 8 000 événements ou 1 500 000 octets. La fusion doit additionner des événements identifiés, jamais le maximum de deux compteurs.

## 7. Puzzles, finales, connaissances, records

| Donnée | Statut | Document | Plafond observé | Sync proposée | Sauvegarde |
| --- | --- | --- | --- | --- | --- |
| Historique puzzles | 0.1.0 | `anychess.puzzles.history.v1` | 200 | Compte, union | Oui |
| Séries | 0.1.0 | `anychess.puzzles.streaks.v1` | Par bande | Compte, recalcul depuis l’historique si possible | Oui |
| Tentatives | 0.1.0 | `anychess.puzzles.attempts.v1` | 200 identifiants | Compte, union bornée | Oui |
| Récents | 0.1.0 | `anychess.puzzles.recent.v1` | 50 | Appareil | Oui |
| Entraînement finales | 0.1.0 | `anychess.endgameTraining.v2` | Historique court | Compte, union | Oui |
| Finales théoriques | 0.1.0 | `anychess.theoreticalEndgame.v2` | 20 essais par thème | Compte, union | Oui |
| Quiz, nommer le coup, jouer le coup, mémoire | 0.1.0 | Documents de records | Petit | Compte, meilleur score et historique identifié | Oui |
| Culture | 0.1.0 | Historique et retours | 2 000 clés vues | Compte, union | Oui |
| Catalogue des records | Projection | Lecture des stores | — | Dérivé | Non |
| Favoris de finales v1 | Historique | Ancienne clé | — | Non | Si présent |

## 8. Communauté

La communauté est fermée sur le runtime SQLite Preview. Les clés `anychess.community.*` et les tables préparées ne sont pas un contrat 0.1.0. Elles restent hors du lot 05. Leur réouverture appartient au lot 06 de la trajectoire, après un contrat serveur vérifié.

## 9. Suppressions, caches, données temporaires

| Donnée | Statut | Sync | Sauvegarde | Local |
| --- | --- | --- | --- | --- |
| `game_deleted_entities` | 0.1.0 | Compte, jusqu’à convergence | Oui | Non |
| `sync_deleted` | 0.1.0 | Compte | Oui | Non |
| Tombstones dans les documents | 0.1.0 | Avec le document | Oui | Non |
| Caches mémoire d’époque | 0.1.0 | Non | Non | Oui |
| Cache et envoi d’avatar | 0.1.0 | Déjà distant pour l’objet | Non | Oui |
| Sauvegardes locales de génération | 0.1.0 | Non | Mécanisme local | Oui |
| Journal d’opération cloud | 0.1.0 | Non | Non | Oui |
| Copie `.cloud-pre-restore.retained` | 0.1.0 | Non | Locale | Oui |
| File de traduction PGN | 0.1.0 | Appareil, travail en cours | Oui | Oui |
| Traductions de commentaires | 0.1.0 | Compte, document dérivé coûteux | Oui | Non |
| Chemins récents de continuation | 0.1.0 | Appareil, anti-répétition | Oui | Oui |
| Noms d’utilisateur d’import | 0.1.0 si écrits | Appareil | Si présents | Oui |
| `migration_operations` | Schéma présent | Non | Oui | Oui |

Les traductions déjà présentes dans `user_documents` historiques atteignent plusieurs centaines de kilo-octets. Les synchroniser automatiquement à chaque commentaire serait coûteux. Proposition : les traiter après la bibliothèque, par document regroupé, et ne pas les inclure dans le prototype.

## 10. Données distantes observées, hors 0.1.0 produit

Lecture seule du projet `zqfxnzwtptepulmgpxhb` le 27 décembre 2026 :

- `user_documents` : 27 lignes, 0 suppression. Clés historiques, dont `anychess.gameLibrary.v1`, `anychess.repertoire.v2`, préférences, profil, statistiques, puzzles, finales, et documents de traduction.
- Ces lignes ne sont pas l’autorité de la Preview 0.1.0. La synchronisation métier 0.1.0 est fermée.
- `sqlite_cloud_backups` : 5 lignes, toutes `preview`, 2 comptes, 1 040 384 octets au total. Tailles de 155 648 à 286 720 octets.
- Bucket `sqlite-cloud-backups` : 5 objets, 1 040 384 octets. Bucket `avatars` : 1 objet, 59 279 octets.

Le lot 05 ne doit ni importer ces documents historiques dans SQLite, ni les effacer.

## 11. Ce qu’il ne faut pas synchroniser sans décision

- Caches, sessions ouvertes, lecteur en cours, anti-répétition, file de traduction.
- Jetons, base de session, espace invité d’un autre propriétaire.
- Données de l’autre application, tant que Preview et Dev restent séparés.
- Fichier SQLite entier.
- Score journal, tant que la sauvegarde lot 04 ne le contient pas. Sinon un appareil restauré et un appareil synchronisé divergeraient.
- Documents historiques `user_documents`.

## Décisions validées

Preview et Dev ne partagent pas ces données métier. Les statistiques, la maîtrise, les puzzles, les finales, les records et l’historique d’entraînement suivront le compte en 05G, avec une identité d’événement stable.

Les répertoires communautaires du lot 06 resteront distincts des copies personnelles. Le contrat futur conserve l’identifiant de publication, la version téléchargée, la provenance, l’import partiel et les modifications personnelles. Une copie personnelle n’est pas republiée automatiquement.

## 12. Couverture à exiger plus tard

Chaque table restaurable et chaque document `kv_docs` synchronisable devra avoir un test qui échoue si une nouvelle donnée métier est ajoutée sans règle de synchronisation, de sauvegarde ou d’exclusion explicite.

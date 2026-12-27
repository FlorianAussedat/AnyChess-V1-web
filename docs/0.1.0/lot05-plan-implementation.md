# AnyChess 0.1.0 — Lot 05A : plan d’implémentation

Ce plan est révisable. Il n’autorise aucun sous-lot. Le lot 05B ne commence qu’après un GO distinct.

Point de départ de rattachement : `843350dc65a120481c4790c88798b078c075edd0`.

## Découpage

Le découpage proposé dans la demande est retenu, avec trois corrections :

- 05B doit aussi rendre durable l’écriture d’annotation qui sera synchronisée, ou limiter le prototype au commentaire déjà persisté.
- 05I, première connexion, doit être esquissé dès 05D. Une bibliothèque qui se synchronise sans règle de base vide est dangereuse.
- 05J, sauvegardes automatiques, reste un sous-lot séparé. Il ne conditionne pas la synchronisation.

| Sous-lot | Objectif | APK Pixel |
| --- | --- | --- |
| 05A | Architecture et contrats | Non |
| 05B | Schéma, outbox, révisions | Non |
| 05C | Contrats Supabase et transport, sur environnement isolé seulement après autorisation | Non |
| 05D | Première sync réelle : un dossier, une partie, une annotation | Oui, après GO de compilation |
| 05E | Conflits, suppressions, reprise | Oui |
| 05F | Ouvertures et répertoires | Oui, si le parcours change |
| 05G | Progression, statistiques, entraînements | Oui, si le parcours change |
| 05H | Préférences et données restantes | Non, sauf recette groupée |
| 05I | Première connexion et récupération | Oui |
| 05J | Sauvegardes automatiques | Oui |
| 05K | Expérience utilisateur | Oui |
| 05L | Audit et qualification multi-appareils | Oui, deux appareils |

Limiter les compilations : une APK seulement lorsqu’un parcours appareil change, ou à 05D, 05E, 05I, 05J, 05K et 05L.

## 05B — Fondations SQLite

- Objectif : écrire la donnée et l’outbox dans la même transaction. Ajouter les révisions manquantes.
- Dépendances : GO 05B, décisions produit 1 à 3.
- Fichiers : `schemaGuard.ts`, schémas SQLite, `guestLibraryStore.ts`, `guestAccess.ts`, `GuestKeyValueStorage`, validation et empreinte de restauration.
- SQLite : tables de sync, révisions, tombstones datés. Migration additive. Anciennes bases 0.1.0 lisibles après migration.
- Supabase : aucun.
- Risques : garde trop strict, restauration d’une ancienne sauvegarde, écriture hors transaction.
- Tests : atomicité, crash entre donnée et outbox impossible, compactage, non-régression hors ligne.
- GO : tests Node de migration et d’outbox verts. NO-GO si une écriture métier peut réussir sans outbox.
- APK : non.

## 05C — Contrats distants

- Objectif : RPC idempotentes, RLS, pagination, curseur.
- Dépendances : 05B, autorisation explicite avant toute migration, même isolée.
- Fichiers : client de transport nouveau, sans réactiver `CloudSyncEngine`.
- SQLite : aucun nouveau, hors curseur local déjà prévu.
- Supabase : préparation seulement jusqu’à l’autorisation. Le projet actuel ne reçoit rien pendant 05A.
- Risques : appliquer le SQL historique `library_sync_events` tel quel.
- Tests : rejeu, conflit de révision, propriétaire étranger refusé, Preview et Dev séparés.
- GO : contrat relu, tests contre un double mémoire. NO-GO si une politique permet à un autre compte de lire.
- APK : non.

## 05D — Premier prototype

- Objectif : synchroniser un dossier, une partie et une annotation entre deux bases.
- Dépendances : 05B, 05C, transport mémoire puis isolé.
- Fichiers : stores de bibliothèque, moteur nouveau, indicateur minimal.
- SQLite : déjà migré.
- Supabase : seulement si 05C a été autorisé.
- Risques : annotation non persistée, perte pendant l’accusé.
- Tests : deux clients, réponse perdue, modification pendant l’aller-retour.
- GO : zéro perte, zéro double application. NO-GO sinon.
- APK : oui, après GO de compilation, pour deux installations de test.

## 05E — Conflits, suppressions, reprise

- Objectif : les onze scénarios de conflit, tombstones, interruption, session expirée.
- Dépendances : 05D.
- Fichiers : moteur, stockage des conflits, tombstones.
- Tests : suppression contre modification, appareil retardataire, fermeture forcée.
- GO : aucune perte silencieuse. NO-GO si le dernier arrivé écrase.
- APK : oui.

## 05F — Ouvertures

- Objectif : dossiers, fichiers PGN, ordre, enrichissements.
- Dépendances : 05E.
- Fichiers : `SqliteRepertoireStorage`, `openingsCorpus.ts`, `RepertoireService`.
- SQLite : révisions sur `folders` et `files`.
- Risques : réécriture complète du snapshot, projection KV périmée.
- GO : renommage et déplacement concurrents fusionnés. NO-GO si un PGN est remplacé en silence.
- APK : si le parcours appareil change.

## 05G — Progression et statistiques

- Objectif : union des tentatives, pas de double comptage.
- Dépendances : 05E.
- Fichiers : maîtrise, statistiques, puzzles, finales.
- Risques : fusion de documents entiers.
- GO : deux séances hors ligne additionnées une seule fois. NO-GO si une séance disparaît.
- APK : recette ciblée.

## 05H — Préférences et reste

- Objectif : préférences par champ, records, documents restants justifiés.
- Dépendances : 05E.
- Exclus : caches, sessions ouvertes, communauté, traductions tant que leur coût n’est pas accepté.
- GO : inventaire couvert par un test. NO-GO si une clé métier n’a ni règle ni exclusion.
- APK : non, sauf regroupement.

## 05I — Première connexion

- Objectif : récupération progressive, base vide, invité, changement de compte, déconnexion avec outbox.
- Dépendances : 05D au minimum, 05E pour les conflits d’import.
- GO : une installation neuve retrouve le compte sans restauration manuelle, et une base vide n’efface rien.
- APK : oui.

## 05J — Sauvegardes automatiques

- Objectif : copie locale avant opération destructive, copie cloud si le contenu a changé, rétention, quota, export manuel conservé.
- Dépendances : empreinte logique du lot 04. Peut suivre 05I. Ne bloque pas 05D.
- Production sur appareil, pas côté serveur.
- Risques : multiplication par appareil, plafond 32 Mio, quota 1 Go.
- GO : deux appareils ne créent pas deux copies du même contenu. NO-GO si une copie manuelle disparaît.
- APK : oui.

## 05K — Expérience

- Objectif : états lisibles, sans jargon, sans fenêtre intrusive.
- Dépendances : 05D pour un premier indicateur, 05J pour l’historique.
- Pas de refonte graphique.
- Messages distincts : enregistré ici, transmis au compte, sauvegarde historique, intervention nécessaire.
- APK : oui.

## 05L — Qualification

- Objectif : deux appareils, deux comptes, réseau instable, volumes, non-régression des lots 03 et 04.
- GO : matrice de `lot05-strategie-tests.md` tenue. NO-GO production tant que cette matrice n’est pas tenue.

## Désactivation et retour arrière

- Garder `cloudSyncDisabled` et le verrou SQLite Preview jusqu’au GO d’activation.
- Le nouveau flux a son propre interrupteur.
- Couper le flux conserve SQLite et l’outbox.
- Une migration de schéma doit rester lisible par la version précédente ou refuser proprement, sans ouvrir une base vide.
- Aucun retour arrière ne republie une base ancienne comme état courant.
- Aucun retour arrière ne réactive `CloudSyncEngine` sur le runtime SQLite.

## Expérience proposée, sans implémentation

États :

- À jour.
- Synchronisation en cours.
- Hors connexion. Les modifications restent sur cet appareil.
- Modifications en attente.
- Reconnexion nécessaire.
- Synchronisation impossible, avec nouvelle tentative.
- Dernière synchronisation réussie, avec l’heure.
- Historique des sauvegardes.
- Restaurer une ancienne version.
- Exporter mes données.

Une notification seulement si une intervention est nécessaire : reconnexion, conflit à choisir, stockage insuffisant. Le reste tient dans un indicateur discret.

## Questions à trancher avant 05B

1. Preview et Dev : espaces séparés, comme le lot 04, ou espace métier commun ?
2. Import explicite du travail invité, ou autre règle ?
3. Conflit d’annotation : conserver les deux versions par défaut ?
4. Statistiques et maîtrise dans le premier élargissement, ou après la bibliothèque ? Le plan actuel les place en 05G.
5. Sauvegardes automatiques en 05J, séparées du prototype ?
6. Rétention des tombstones : 180 jours conviennent-ils ?
7. Le plafond de 32 Mio des sauvegardes doit-il être revu avant les bibliothèques intensives ?

Recommandation : espaces Preview et Dev séparés ; import invité explicite ; deux versions d’annotation conservées ; sauvegardes automatiques en 05J ; tombstones 180 jours.

## Verdict d’implémentation

**NO-GO 05B** jusqu’à décision du propriétaire.
**NO-GO** migration, activation, APK et fusion.

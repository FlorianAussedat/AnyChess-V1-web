# AnyChess 0.1.0 — Lot 05C : rapport

## Livrables

- [Contrats distants](lot05c-contrats-distants.md) : architecture, anciens mécanismes, protocole, RPC.
- [Proposition Supabase](lot05c-supabase.md) : modèle, isolation, migrations.
- [Coûts et volumétrie](lot05c-couts-volumetrie.md).
- [Tests et validation](lot05c-tests-validation.md).

## Orientation Supabase

L’architecture privilégie l’intégrité, la sécurité, les performances et la maintenabilité avant les coûts. Le passage à une offre payante se fera sur le même projet, sans migration ni refonte. Aucun changement d’offre n’est engagé.

## Décisions à arbitrer

| # | Sujet | Proposition |
| --- | --- | --- |
| 1 | Encodage d’une partie | PGN ou SAN compact, FEN recalculées localement |
| 2 | Quota par espace | 256 Mio, soit plus de 100 000 parties compactes |
| 3 | Garde de suppression massive | 200 par jour, ou 20 et plus de la moitié de l’espace |
| 4 | Données locales inconnues du serveur après restauration ou longue absence | Les garder en conflit jusqu’au choix de l’utilisateur |
| 5 | Première publication | Automatique à l’activation, ou après confirmation |
| 6 | Comptes inactifs | Aucune purge aujourd’hui. Définir une politique avant l’ouverture publique |
| 7 | Environnement de validation | Supabase local d’abord, puis projet distant isolé |
| 8 | Second projet Supabase inutilisé | Le conserver ou le supprimer avant un passage à Pro |

## Risques et limites

- Le contrat n’a pas été exécuté sur Supabase.
- La séparation Preview et Dev repose sur `app_id`, déclaré par le client.
- Une réconciliation interrompue recommence au début. Sur 50 000 parties, cela peut coûter cher.
- `settleLocalOnly` traite toute la bibliothèque dans une seule transaction.
- Un conflit 05B bloque l’entité tant qu’aucune résolution n’existe.
- Le verrou par espace sérialise aussi les lectures d’un même compte.
- Les volumes viennent de parties synthétiques sans annotations.
- La charge de partie 05B ne contient pas les coups.
- Les identifiants locaux actuels combinent l’heure et un aléa court. Une collision entre appareils produirait un conflit.

## Prérequis du lot 05D

1. Validation de ce contrat et arbitrages 1 à 5.
2. Autorisation distincte pour un environnement isolé.
3. Charge de partie complète et canonique, avec un ordre de clés stable pour que les empreintes concordent.
4. Adaptateur `SyncLocalAdapter` réel pour dossiers, parties et annotations, qui n’écrit pas dans l’outbox.
5. Transport branché sur le client Supabase existant, avec le bail de session.
6. Interrupteur propre au nouveau flux, distinct de `cloudSyncDisabled`.
7. Résolution minimale d’un conflit, ou à défaut un indicateur visible.
8. Découpage des réconciliations volumineuses et reprise du snapshot.
9. Planification du compactage côté serveur.

## Verdict

**GO** pour la revue et la clôture du lot 05C. Le contrat couvre les exigences 05A, les 37 tests du protocole passent, la proposition SQL se comporte comme le simulateur et aucun accès inter-comptes n’a été trouvé.

**NO-GO** pour toute migration distante, activation de la synchronisation ou démarrage de 05D sans nouvelle décision. Les garanties liées à Supabase restent à démontrer sur un environnement isolé.

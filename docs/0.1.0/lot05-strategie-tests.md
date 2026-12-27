# AnyChess 0.1.0 — Lot 05A : stratégie de tests

Aucun test de synchronisation n’est exécuté dans le lot 05A. Cette stratégie prépare les sous-lots suivants.

## Preuve de concept

Avant toute généralisation :

- deux clients indépendants ;
- deux bases SQLite ;
- un dossier, une partie, une annotation ;
- un compte ;
- un second compte qui ne voit rien.

Le prototype échoue s’il s’appuie sur `CloudSyncEngine` ou sur `user_documents`.

## Volumes

| Volume | Ce qu’il faut mesurer |
| --- | --- |
| 100 parties | Durée d’une sync delta, nombre de requêtes |
| 1 000 parties | Première récupération paginée, mémoire |
| 5 000 parties | Reprise après interruption, taille d’outbox |
| 10 000 parties | Convergence, et constat séparé du plafond de sauvegarde 32 Mio |
| 50 000 parties | Mesure de taille, mémoire et transfert avant toute révision du plafond |
| Répertoire volumineux | Remplacement local contre publication par fichier |
| Nombreuses annotations | Conflit et taille de lot |
| Historique d’entraînement | Union sans double comptage |

Les mesures seront des mesures. Tant qu’elles n’existent pas, aucun chiffre de performance n’est un résultat.

Budgets cibles proposés, à confirmer sur Pixel :

- écriture locale d’une partie : pas de régression perceptible par rapport au SHA `843350dc` ;
- sync delta de 20 modifications : moins de 5 requêtes groupées ;
- première récupération de 1 000 parties : interface utilisable avant la fin, pages successives ;
- aucune sync ne charge le fichier SQLite entier.

## Scénarios

| Scénario | Attendu |
| --- | --- |
| Deux clients, deux bases | Convergence du dossier, de la partie et de l’annotation |
| Deux comptes | Aucune ligne croisée |
| Plusieurs appareils | Même état courant après pull |
| Réseau instable | Outbox conservée, reprise |
| Coupure pendant publication | Rejeu idempotent |
| Réponse distante perdue | Pas de doublon |
| Modification entre publication et accusé | La modification récente reste |
| Fermeture forcée | Reprise au dernier état durable |
| Session expirée | Un renouvellement, puis attente ou reconnexion |
| Hors ligne plusieurs semaines | Tombstone ou récupération d’état courant |
| Modifications concurrentes | Deux versions conservées |
| Stockage insuffisant | Donnée locale déjà écrite conservée, erreur visible |
| Réinstallation | Récupération de l’état courant, pas d’effacement distant |
| Restauration historique | Pas d’écrasement des autres appareils |
| Base vide | Aucune suppression publiée |
| Changement de compte | Réponse tardive ignorée |
| Preview et Dev | Séparation tant que le produit ne décide pas autrement |
| Horloges décalées | Aucun arbitrage par l’heure locale |

## Non-régression

- Hors ligne, création et modification restent possibles.
- Isolation des propriétaires déjà qualifiée.
- Sauvegarde et restauration du lot 04.
- Session, profil et avatar du lot 03.
- Aucun retour à AsyncStorage métier.
- Garde de schéma : une table inattendue reste refusée, sauf tables de sync admises par la nouvelle version.

## Critères mesurables

- Zéro perte silencieuse.
- Zéro opération appliquée deux fois.
- Zéro écrasement d’une modification concurrente.
- Zéro publication depuis une base vide qui effacerait le compte.
- Curseur inchangé si l’application locale n’a pas été validée.
- Outbox vidée seulement après accusé durable.
- Temps, requêtes et octets relevés pour 100, 1 000, 5 000 et 10 000 parties.

## Niveaux

1. Tests Node, deux bases, transport mémoire.
2. Tests du contrat distant sur un environnement isolé, seulement après autorisation.
3. Deux installations, puis deux appareils.
4. Recette Pixel. Une APK seulement après GO de compilation.

Les preuves distinguent Node, Metro simulé, bundle et appareil. Un test Node réussi n’est pas une recette Pixel.

# M6 — Croissance résiduelle et rétention

La collecte automatique des blocs et sa reprise au démarrage sont désactivées. Cette note ne les réactive pas.

## Ce qui reste borné

Les réécritures identiques ne créent pas de nouvel enregistrement. Un remplacement nominal d’un document partagé publie une nouvelle racine et laisse l’ancienne génération référencée tant que la collecte est coupée. Les copies internes de sauvegarde personnelle restent limitées à `staging`, `current` et `previous` par propriétaire.

## Ce qui continue de croître

- Création suivie de suppression d’un document : les blocs de la racine retirée ne sont plus collectés.
- Échec de publication de la racine après écriture des morceaux : les nouveaux blocs restent hors de tout ensemble référencé.
- Sauvegardes préventives distinctes : chaque version validée reste une racine unique. La cible de deux générations est informative. Une version unique ne doit pas être supprimée sur un critère d’âge.
- Journal de collecte éventuellement déjà présent : le démarrage ne le rejoue pas.

Une hausse de quota seule reporte la saturation. Elle ne rend pas les blocs orphelins récupérables.

## Stratégie durable, hors de ce candidat

1. Réserver la place avant une opération à fort volume, y compris l’index et les journaux natifs.
2. Enregistrer une préparation inachevée de façon récupérable, sans la confondre avec une génération validée.
3. Après une preuve de sûreté distincte, collecter par lots bornés, avec inventaire complet, racines lisibles, références résolues, barrière de publication et exclusion des lecteurs en cours.
4. Distinguer un bloc inaccessible d’un instantané unique. Définir par propriétaire et par opération les générations validées à conserver.
5. Mesurer sur les plafonds natifs 6 Mio et 32 Mio, en incluant index, WAL et journal. Aucune mesure Pixel n’est disponible ici.

Aucune purge de l’historique ne découle de cette note.
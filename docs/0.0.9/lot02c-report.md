# 02C · Décision de migration et limites

## Synthèse pour Florian

**Conserver le brouillon et l’ancien backend sur les installations distribuées.** Le laboratoire démontre la copie, la reprise et la bascule sur un fichier réel SQLite contenant exclusivement des données fictives. Aucune installation n’a été migrée. Ce résultat ne valide pas une activation Android.

Base de comparaison et parent Git du développement, tête vérifiée de #229 `c60d8005dce71dea24449b9ee1e5892ae25ac908`. L’intégration de #229 reste une dépendance. Les essais portent sur le commit exécutable `6ac005078940f5290ebdd6bcce70c2eb8ea36d54`. Le commit de documentation suivant ne change aucun exécutable. Le SHA complet de livraison est inscrit sur la PR.

## Ce qui est démontré

- La bibliothèque active v1 ou v2 reste intacte avec les écritures KV interdites. Les originaux, espaces stationnés et secours ne sont ni supprimés ni compactés. Une source absente, illisible, corrompue ou modifiée ne publie pas une bibliothèque vide.
- La génération de préparation est séparée de la génération visible. Le journal et les données avancent ensemble. La validation relit les enregistrements après fermeture physique, contrôle les projections, leurs relations, les digests et les contraintes SQLite.
- Les deux anciens moyens de publication directe ont été fermés. Les tests qui s’en servaient pour construire un état publié vérifient maintenant le refus puis installent leur état témoin par SQL de fixture. Le coordinateur est le seul chemin métier vers la bascule.
- Une époque durable invalide un dépôt ou une présentation différée après A → B → A. Le test de modification postérieure à la publication rend la source indisponible au redémarrage et relit la nouvelle valeur SQL.
- À 50 000 parties, la copie et le contrôle ont pris 22,46 s sur Node. La croissance SQLite atteint 179,33 Mo pour un texte JSON de 65,93 Mo. La représentation interrogeable et les enveloppes historiques expliquent une partie du coût. Ces mesures ne libèrent aucun quota.

## Risques et décisions

|Priorité|Point de vigilance|Condition de levée|
|---|---|---|
|Bloquante|Absence de preuve native et de gel de tous les écrivains réels|Revue indépendante et [recette Pixel](lot02c-pixel-checklist.md) sur environnement isolé. Automatisation Android reportée après la version 0.0.9.|
|Bloquante|Services incompatibles ou encore sur l’ancien store|Garder imports, sauvegarde, restauration, synchronisation et changement d’espace suspendus pour une bibliothèque publiée en laboratoire. Valider chaque adaptateur avant usage réel.|
|Élevée|Premier décodage JSON monolithique, verrou de validation long, volume des preuves|Essais natifs sur lectures limitées et disque contraint. Fixer les budgets après mesure. Étudier un parseur incrémental et la réduction des allers-retours.|
|Élevée|Source ambiguë, opération d’une autre époque ou copie divergente|Conserver les deux côtés et demander un arbitrage explicite. Aucune reprise aveugle ou attribution au dernier compte connecté.|
|Élevée|Échecs historiques de tests cloud, sauvegarde et sélection d’études|Conserver les résultats rouges et les reproductions dans la [recette](lot02c-recovery-tests.md). Ne pas confondre tests ciblés et suite globale.|

## Conditions d’un nettoyage ultérieur

Aucun nettoyage n’est fourni. Avant une éventuelle proposition séparée, exiger l’accord produit explicite, une période de conservation, une sauvegarde indépendante restaurée et comparée sur un autre support, la preuve de prise en compte de toutes les modifications postérieures, l’inventaire des espaces inactifs et des références partagées, puis un plan de reprise en cas d’interruption. L’ancienne clé seule ne permet plus de revenir en arrière après une édition SQL. Une purge de fragments sans preuve de non-référencement peut casser plusieurs archives.

Voir le [protocole de migration](lot02c-migration-protocol.md) pour les décisions transactionnelles. Le lot 03 n’a pas été engagé.

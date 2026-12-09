# Ouvertures 0.0.8 · Lot 12D

Branche créée à partir de `641df9fd8ef59781af9e1460fe9010d213dfafed`, tête distante vérifiée de la [PR brouillon #198](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/198). La branche d’intégration pointait vers `fd0f0fbdcc06ac56f80e2e18de9b19927e9d4257` au démarrage. La Preview de référence est vc22.

## Changements et écarts par rapport aux maquettes

| Maquette | Implémentation et écarts |
| --- | --- |
| 01 | Accès prioritaire à Mon entraînement avec compteur issu des échéances communes. Deux colonnes et une entrée horizontale pour les parties. Le résumé dossiers et fichiers du lot 12B est relégué après les entrées principales. Le compteur apparaît dès que la projection différée est prête. |
| 02–03 | Un lancement principal ouvre les deux cartes de mode dans la même page. La page conserve la portée du répertoire, le retravail, les suggestions d’apprentissage et les dates sur sept jours. L’explication des recommandations est dépliable. |
| 04 | Quatre tuiles de stratégie et deux cartes de lancement. Les cartes lancent directement l’exercice avec la stratégie choisie. Les dossiers actifs et la sélection manuelle restent accessibles. |
| 05–08, 18–19 | Résumé, Historique, Lignes et Difficultés. Les connaissances précèdent les performances et la progression par ouverture. « Mon activité » déplie le calendrier, la qualité et les tentatives. « Réussite par mode » distingue Jouer et Réciter avec l’effectif et un état sans données. Dans Lignes, un seul panneau regroupe la portée, l’état, le tri et la réinitialisation. Les filtres avancés par camp, favoris et tags restent accessibles. |
| 09–11 | Remplissage des nœuds dans les deux vues. Une branche mixte affiche ses proportions en fond segmenté. La sélection conserve la bordure dorée. Le zoom, les transpositions, les continuations et les actions du nœud restent accessibles. |
| 12–13 | Groupes par position initiale et suite principale commune. Le comparateur vérifie ces deux éléments, les variantes, les commentaires, les annotations et le camp. Un doublon « exact » exige en plus le même texte PGN à l’exception des fins de ligne et espaces de bord, ainsi que le même camp. Pour analyser un sous-ensemble de coups ou un commentaire, chaque fichier s’ouvre dans le lecteur PGN. Les cas partageant uniquement un préfixe restent hors de la détection de similarité. |
| 14 | Raccourci depuis les ouvertures et accès à la bibliothèque. Le composant d’import existant est partagé avec Mes parties. Fichier ou texte PGN, FEN, récupération publique Lichess et export manuel Chess.com utilisent les parcours du lot 08. |
| 15 | Catalogue raccordé à l’authentification AnyChess. Recherche, filtres et tri restent accessibles dans des rangées compactes. Le catalogue distingue connexion absente, session expirée, backend indisponible, réseau, serveur et résultats vides. Un compte connecté peut relancer le chargement. |
| 16–17, 20–21 | Palette V2 appliquée via le fournisseur Éclipse du lot 12B. Les parcours d’apprentissage, les fiches, la gestion PGN, l’assistance, la dictée et le lecteur gardent leurs commandes. |

## Données pédagogiques et migration

La source de vérité est le journal des tentatives et événements existants. La migration s’applique **à la lecture**. Elle ne nécessite aucune conversion destructive ni écriture de clé de stockage. Le programme, la révision intelligente en direct, les fiches statistiques et l’arbre consomment désormais la projection commune.

- La projection applique les règles SRS existantes dans l’ordre chronologique sur `fileId + pathId + contentRevision`. L’étiquette interne `review` de cette projection ne représente pas le mode d’une tentative. Les tentatives restent enregistrées avec leurs identifiants et leur mode réel.
- Un identifiant de session ou d’événement compte une fois, y compris si une tentative interrompue et sa version terminée se trouvent dans des lots mensuels distincts. La copie terminée fait foi. Les tombstones sont appliqués avant cette déduplication pour les lecteurs. L’export brut garde les enregistrements d’origine.
- Les tentatives anciennes avec preuves par coup alimentent le même calendrier sans attribution de modalité supplémentaire. La projection ne crédite pas un exercice multi-lignes comme parfait sur la seule base de compteurs agrégés : sans événements de ligne, la ligne est ignorée. Avec preuves par coup après `sessionSliceForLine`, un résultat parfait démontré est conservé (fiabilisation indépendante). Une tentative sans preuve de la révision du PGN reste attribuée à la révision historique zéro. Les données incohérentes entre plusieurs révisions sont laissées dans leur historique.
- Le sidecar binaire conserve son rôle de signe de familiarité en l’absence de preuves datées. Il peut distinguer une ligne déjà travaillée, mais ne produit ni crédit d’acquisition, ni date SRS artificielle. Les acquisitions justifiées par le journal sont conservées. Un changement de camp ou de mode ne modifie pas l’activation de révision.
- Aucune nouvelle donnée synchronisée ni migration SQL. Le cache du journal est invalidé sur les écritures cloud concernées et au changement de compte. La sauvegarde et la restauration conservent les documents et les identifiants. La projection peut être recalculée après restauration.
- Le compteur du hub se charge après la page et utilise les chemins PGN mis en cache, l’activation existante et les états partagés. Sa mise en cache tient compte du compte, de la révision de la bibliothèque, des écritures pertinentes et du prochain changement d’échéance. Le changement de sélection dans l’arbre ne reconstruit pas la forêt.

## Vérifications

- Suite dédiée `npm run test:openings-lot12d`. Les scénarios couvrent la permutation Jouer/Réciter, la convergence des copies, l’historique incomplet, les volumes, la comparaison de PGN, le renommage et la suppression ciblée avec relecture du stockage, les états de la communauté et la protection du changement de compte.
- Le typecheck mobile utilise les déclarations Expo Router régénérées depuis `app/`. Les déclarations générées restent locales.
- Les mesures de référence du test dédié (passe fiabilisation) sont d’environ 18 ms à 1 000 lignes et 40 ms à 5 000 pour la projection et deux plans dans Node. Ces chiffres excluent le rendu, la lecture SQLite et les opérations réseau.
- Les suites élargies couvrent les dossiers pédagogiques, l’activation, les indices, l’entraînement, les statistiques, l’arbre, l’analyse de parties, la sauvegarde et la restauration, la synchronisation et la communauté. Les six suites autrefois en échec sont vertes. Les détails et la passe de fiabilisation sont consignés dans le [résumé des tests](openings-0.0.8-lot12d-tests.md) et le [rapport de fiabilisation](openings-0.0.8-lot12d-fiabilisation.md).

## Captures et dépendances

Les captures sont des rendus **Chromium / React Native Web** avec données de démonstration. Les routes ou les composants de production sont utilisés. L’arbre et la comparaison sont montés dans un conteneur de vérification avec leurs données de démonstration. Les accès à la bibliothèque ou au catalogue qui nécessitent un service sont simulés. Les captures n’établissent pas une validation Android native.

- [Captures d’implémentation](openings-lot12d-captures/)
- [Checklist cumulative Android](openings-0.0.8-cumulative-android-recipe.md#lot-12d--à-vérifier-sur-pixel-8-pro)

Le catalogue dépend de la configuration Supabase et de la migration du lot 11. Son comportement a été testé avec des réponses contrôlées. La migration et une consultation du catalogue de production restent hors de cette livraison. La récupération Lichess et l’export Chess.com réclament un réseau disponible lors de la recette avec des comptes publics appropriés.

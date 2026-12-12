# Architecture proposée · décisions avant le lot 02

Document de conception uniquement. L’invariant central est de pouvoir retrouver les données de chaque propriétaire après toute interruption, même si la synchronisation est désactivée.

## Choix

|Option|Bénéfice|Limite et décision|
|---|---|---|
|Relever le plafond ou découper davantage|Peu de code, compatibilité immédiate|Le pool découpe déjà. JSON global, fenêtre de lecture, coexistence de versions et export monolithique subsistent. Insuffisant.|
|Ajouter une base pour chaque famille|Isolation et schémas indépendants|Multiplication des ouvertures, sauvegardes et décisions de commit. Écarter pour les parties.|
|Étendre la base Expo du corpus|Transactions locales, requêtes paginées, liens cohérents et remplacement progressif des projections|Retenir après neutralisation du reset historique et séparation explicite des propriétaires. Conserver temporairement les bases score déjà isolées et leur protocole de reprise.|
|Refondre simultanément stockage, score, web et protocole cloud|Modèle final uniforme|Trop de changements interdépendants pour attribuer une régression. Découpler les versions et maintenir les anciens lecteurs.|

**Frontières.** Une interface de dépôt par domaine derrière les services actuels. SQLite pour corpus, bibliothèque, historiques, tâches durables et contrôle de reprise. AsyncStorage pour petites préférences bornées et remplaçables. Stockage sécurisé natif à évaluer pour secrets, fichiers privés avec référence et digest pour gros objets binaires et archives. Sur web, prévoir un adaptateur durable transactionnel (IndexedDB à éprouver), ou annoncer explicitement la limitation avant toute promesse de conservation. Ne pas assimiler MemoryOpeningsSqlDatabase à un backend durable.

## Modèle et cohérence

- Ajouter dans la base existante une identité d’espace immuable (invité compris), une génération active par propriétaire et une version de schéma transactionnelle. Pour les anciennes lignes sans propriétaire, exiger la preuve de rattachement par espace et compte. En cas de doute isoler la source en lecture seule. Ne pas se fier à la dernière session seule.
- Tables proposées game_folders, games, game_sources, game_annotations et deleted_entities. Clés composées (espace, génération, ID), FK composites sur dossiers, sources et annotations. Index sur parent/ordre, dossier/date/ID et empreinte. Empreinte non unique tant que les collisions et éditions annotées ne sont pas résolues. Conserver texte original, variantes, FEN, coups, dates, tombstones et champs historiques inconnus. Séparer les grandes sources de la liste. Ne normaliser chaque coup que si les mesures le justifient.
- Ajouter un journal d’opérations avec identifiant stable, révision source, état, curseur et compteurs. Écrire les changements et la file de synchronisation dans la même transaction locale. Une seule file d’écriture par base, connexion de transaction explicite, lecture cohérente par version, pagination par curseur. Vérifier FK sur chaque connexion, reprise WAL, délais de verrou et espace libre. Tester WAL avant généralisation. Refuser les schémas futurs en écriture.
- Conserver les contrats de services. Produire les projections de synchronisation et de sauvegarde à partir d’une génération figée. À terme remplacer les copies PGN systématiques par des projections à la demande, avec cache borné et invalidation par révision. Tant que le contrat distant exige gameLibrary.v1 entier, mesurer sa taille et signaler la non-synchronisation si hors limite. Aucune réduction silencieuse. Préparer un protocole paginé négocié séparément.

## Migration future et reprise

|État durable dans SQLite|Travail et règle de reprise|
|---|---|
|Inventaire|Intercepter avant runStorageMigrations, chargement des stores, quarantaine, création de dossier système ou synchronisation. Distinguer absence, illisibilité et version 1. Recenser les deux moteurs, racines actives, propriétaires stationnés, secours et fragments, sans rien écrire dans AsyncStorage.|
|Préparation|Vérifier espace disque pour destination, journal et marge mesurée sur lots. Si disque plein, permettre diagnostic en mémoire et copie externe vérifiée si possible. Une saturation AsyncStorage seule doit permettre la création du journal SQLite. En cas de ligne illisible, ne pas marquer vide. Étudier un lecteur natif borné et strictement en lecture seule compatible avec la version Android, sinon suspendre et proposer récupération.|
|Copie|Figer les écritures de la famille et suspendre les échanges correspondants. Lire les blocs en ordre, décompresser progressivement, parser par enregistrement avec limites et prise en compte des caractères coupés. Génération cible invisible. Copier par lots transactionnels, curseur et digest du lot dans le même commit. ID d’opération dérivé du propriétaire, de la source figée et de la version cible. Rejouer sans créer de doublon.|
|Contrôle|Comparer compteurs, identifiants, liens, ordre, empreintes, texte original et digest canonique par famille. Contrôler FK et intégrité, fermer puis rouvrir. Relire la révision source et le propriétaire. En cas de variation, suspendre ou recommencer sur une nouvelle génération sans écraser la précédente. Aucun rejet silencieux de ligne invalide.|
|Publication|Dans une transaction, comparer génération attendue, basculer le pointeur et marquer la décision. Avant commit les lecteurs voient l’ancien état, après commit le nouveau. Le démarrage consulte ce marqueur SQL avant toute clé historique. Réouverture à froid et validation métier avant reprise des mutations.|
|Conservation|Ne plus écrire en double. Conserver source, manifeste et historique des nouvelles mutations. Retour arrière après nouvelles écritures uniquement avec rejeu vérifié ou copie isolée. Un ancien binaire ignorant le pointeur pourrait réécrire l’ancienne clé. Interdire ce chemin de retour comme procédure de récupération.|
|Nettoyage éventuel|Lot distinct après validation produit, preuve de restauration indépendante, vérification des espaces inactifs, racines de secours et références partagées et délai convenu. Aucun nettoyage automatique.|

Une migration progressive ne donne une visibilité atomique que via le pointeur. Pour le score séparé, garder un identifiant de décision commun et une phase de finalisation idempotente. Tant que les deux moteurs ne concordent pas, bloquer accès incohérents et publication cloud. Ne jamais supposer de transaction distribuée.

## Archives, écritures tardives et conflits

1. Figement court d’une révision par domaine et d’une borne du journal score. Les écritures suivantes vont dans la génération vivante avec un numéro supérieur. Lire la vue figée par pages, sans retenir une transaction WAL durant un transfert réseau.
2. Conserver lecteurs v1/v2 et tests d’archives historiques. Proposer un format ultérieur segmenté, manifeste versionné, propriétaire, borne, tailles compressées et brutes, compteurs et SHA-256 par segment et global. Compression en flux et limites de décompression cumulées. Au-delà des plafonds v2 refuser explicitement tant que ce lecteur n’existe pas. Aucun échantillonnage du score.
3. Destination temporaire puis fermeture, réouverture depuis la destination, validation incrémentale, recomptage et comparaison au manifeste source. Publier ensuite le statut vérifié et autoriser la rotation. Si partage externe sans accès en lecture, afficher « transmis, conservation non vérifiée ». Tester périodiquement une restauration isolée. L’intégrité ne garantit ni confidentialité ni origine.
4. Au retour, préparer une génération isolée. Vérifier version, propriétaire, structure, digests, relations et divergences depuis la borne. Garder une copie vérifiée du présent. Prévisualiser ajouts, suppressions et collisions. Rejouer les mutations postérieures compatibles avec leur ID, préserver les deux versions en conflit, soumettre toute substitution destructive à confirmation. Pour v1 sans borne, comparer les états et garder l’actuel accessible. Recontrôler la révision juste avant publication.
5. Suspendre la synchronisation jusqu’au choix explicite de conserver le local, reprendre le distant ou reporter. Révisions conditionnelles et génération monotone contre les appareils anciens. Accusés par page, répétition sans double score. Une panne du cloud ne doit empêcher ni export local ni consultation des données déjà validées.

## Diagnostic futur, même en saturation

Écran progressif utilisable sans session et sans lancer d’écriture ni migration. Premier écran avec état par moteur, date, espace disque disponible si connu, provenance et couverture. Délais par source, annulation, résultats partiels et mention « inconnu » au lieu de zéro. Aucune suppression.

- Physique local distinct du logique. Taille des fichiers DB, WAL, journaux et caches accessibles, pages libres internes séparées du disque libre. Mesure AsyncStorage par métadonnées natives si disponibles, sinon estimation bornée par petits lots. Ne jamais additionner racines logiques et blocs physiques. Ne pas ouvrir une base absente en mode création.
- Catégories par identifiant stable, libellés FR/EN et repli pour clé inconnue. Répertoires, parties, analyses persistées ou volatiles, exercices, historique, score, caches, archives, secours et staging. Volumes distants seulement sur requête autorisée, avec date et état hors ligne.
- Intégrité rapide, versions et phases de reprise, erreurs anonymisées, blocs non résolus. Analyse profonde facultative sur copie ou lecture cohérente, sans reconstruction globale. Aucun PGN, email, token ou identifiant de compte dans le rapport. Comparer compteurs avant/après pour signaler une mesure instable.

## Arbitrages Florian

Valider la durée de conservation des sources, le budget disque et les destinations de secours, le traitement de parties identiques avec commentaires différents, la conservation éventuelle des calculs moteur, le transfert des favoris locaux, la règle de fusion après restauration, le support web durable et la compatibilité souhaitée des gros fichiers avec les anciens clients. Décider séparément de la confidentialité des archives et de la récupération d’une clé de chiffrement.

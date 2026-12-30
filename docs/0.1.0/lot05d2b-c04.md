# 05D.2B — Qualifier le banc après C03

Base de la PR 274 examinée en C03, 02120a05e926760e656b783665b4d313eb20f912. Correctifs du banc C04, 5b8cda8c33cdf6e4cecda2a8f261fc79394dc1d4. Les essais ont utilisé une archive et un Git local temporaire pour le lanceur. Les identifiants Git des rapports locaux ne sont donc pas des références distantes. Comparaison des 19 fichiers modifiés avec le commit sur GitHub, contenu identique.

## Procédure

Conserver les variables et les contrôles SQL de la passation C03. Utiliser exclusivement le staging ovpjzkkqoecqrrvxpygf, une clé publiable et des comptes synthétiques dédiés. Les lettres A et B du code sont des rôles. Pour C04 ils ont été attribués respectivement à C et D, deux comptes nouveaux confirmés sur le staging, sans courriel. Les anciens comptes ne servent pas aux essais.

- Inventorier avant et après avec scripts/lot05d2b/inventory-installs.sql. Comparer les places libres aux bases réellement manquantes. Le contrôle distant reste manuel. Une nouvelle base coûte une installation. Le quota reste 20 par compte et variante. Ne pas démarrer si la capacité manque.
- Utiliser un répertoire privé durable pour ANYCHESS_STAGING_STATE_DIR, distinct pour chaque paire de comptes. Garder ensemble le registre et ses bases originales, au même chemin. Aucun secret ni base dans Git. Stocker les identifiants séparément dans un coffre. Une VM éphémère ne garantit aucune persistance.
- Besoin total à neuf pour le premier rôle, trois Preview et une Dev. Le second rôle demande quatre Preview et une Dev. Les créneaux Preview 2 des deux rôles sont réservés respectivement au conflit concurrent et à la restauration. Ils conservent les versions non résolues. Les essais de convergence et de performance utilisent des créneaux sans ces conflits.
- Lancer bash scripts/lot05d2b/remote-staging.sh all avec un identifiant de campagne inédit et les verrous C03. Le verrou de répertoire protège les exécutions concurrentes du lanceur. Après arrêt brutal, vérifier que le processus a bien cessé avant toute intervention sur le verrou .running. Ne jamais recopier un install_id dans une autre base.
- Au premier lancement, first-sync précède auth et transport. L’armement seul maintient une file vide. Vérifier le report, l’autorisation puis la réplication. Une campagne ultérieure avec les mêmes fichiers exerce la reprise. Le champ mode est informatif. Vérifier par SQL qu’un espace est vide avant de revendiquer un premier peuplement distant.
- Comparer les résultats terminaux, le code de sortie, les inventaires et les journaux. Les mesures games-10 et games-100 détaillent un seul scénario. Les lignes de contrôle local ou de mode sont exclues des succès distants. Une réponse observée via le relais ne mesure pas tous les échanges Auth et Storage.
- Cleanup ne crée et ne synchronise aucune base. Il lit le registre et les listes de sauvegardes des deux comptes Preview. Compléter par SQL pour les installations, les reçus, les entités et les objets. Aucune suppression ni nouvelle permission.

## Correctifs et limites

Le registre est publié par renommage, validé et comparé à l’identité SQLite avant synchronisation. Un registre endommagé ou la disparition d’une base enregistrée arrête la réutilisation. La perte simultanée de tout le répertoire reste indétectable localement.

Le premier passage a aussi révélé un contexte Dev appliqué aux mutations Preview, une assertion sur une erreur interne de transfert remplacée par le diagnostic applicatif, puis la confusion entre travail à envoyer et versions volontairement bloquées en conflit. La reprise de restauration vérifie les identifiants, empreintes et contenus conservés, le changement d’époque, l’invalidation du curseur et l’absence de renvoi. Les conflits ne sont pas résolus par le banc.

## Validation du 30 décembre 2026

Exécutions sur Node 24 et Supabase hébergé. Voir [les résultats par scénario](lot05d2b-c04-resultats.json). Le fichier synthétise les rapports sans identifiants d’utilisateur, chemins de stockage, clés ou jetons. Les valeurs exchanges attestent des réponses observées et ne constituent pas un décompte exhaustif des requêtes.

1. c04-all, révision de travail intermédiaire. Première publication avec consentement et deux installations sur un espace initialement vierge réussie. 13 scénarios terminaux réussis et 4 échecs, isolation, transfert interrompu, restauration et performance après restauration. Les deux derniers étaient liés aux trois opérations conservées en conflit après restauration.
2. c04b-all, correctifs finaux. 16 scénarios réussis. L’ouverture RPC précédant le test Storage a renvoyé unavailable avant le premier transfert. Sa cause exacte n’a pas été déterminée. Sept identités antérieures réutilisées et deux créneaux supplémentaires pour isoler les conflits.
3. c04c-all, même code que le second passage. Code de sortie 0, 17 scénarios terminaux réussis sur 14 groupes, aucun échec ni groupe manquant. Reprise des neuf mêmes identités, vérifiée par comparaison des registres avant et après. Les paliers de 10 et 100 parties ont pris respectivement 341 et 472 ms en publication, 162 et 322 ms en récupération. Bibliothèques déjà peuplées, sans extrapolation mobile.

Inventaire final en lecture seule avec scripts/lot05d2b/inventory-c04.sql. C conserve 3 installations Preview et 1 Dev. D conserve 4 Preview et 1 Dev. Quatre sauvegardes supplémentaires pour C et D au total. Les six objets du bucket correspondent aux six métadonnées par propriétaire, chemin et taille. Les compteurs d’installations, entités et reçus de A et B restent conformes à C03. Les conflits de renommage sont vérifiés côté SQLite. Les reçus SQL de C et D ne démontrent pas un conflit arbitré sur le serveur.

Contrôles locaux sur les sources de livraison, dépendances npm installées dans la VM. SQLite Preview 633/633, dont les 31 contrôles ciblés du banc, Metro 8/8, bibliothèque 286/287 puis succès du test restant avec les sources historiques c219d2971683f373ca16f7535417f8043eb84f5d. TypeScript application et tests, pipeline et autolinking Android réussis. Les premiers essais ont nécessité la remise en place des dépendances React Native et du projet TypeScript référencé. Le changement de gestionnaire de paquets pendant un essai a déplacé des dépendances. La suite Preview a été rejouée intégralement après réparation.

GO pour revue des corrections du prototype hébergé. Pas de qualification Android physique, de sauvegarde segmentée de plus de 32 Mio ni de palier supérieur à 100. Les données synthétiques restent en place. Les fichiers de la VM ne sont pas un archivage durable. Ne pas supposer leur disponibilité dans un nouvel environnement. Pas de migration, suppression distante, activation produit ou fusion.

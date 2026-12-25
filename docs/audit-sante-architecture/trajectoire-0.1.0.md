# AnyChess 0.1.0 — Nouvelle ligne de produit et feuille de route

Décisions du propriétaire, 23 décembre 2026. Ce document complète le [bilan de santé technique](README.md) sans modifier ses observations historiques. Pour les choix de périmètre et de livraison, il remplace la partie de la trajectoire A–E relative au maintien des anciennes installations. L'audit demeure une source de preuves, pas une autorisation de compilation ou de déploiement.

## 1. Objectif et décisions

AnyChess 0.1.0 repart du nouveau socle SQLite Essai, et non d'une migration progressive de la version historique. Les installations et comptes antérieurs ont servi aux tests ; le propriétaire accepte de recréer ses comptes et de perdre les données de test historiques. Aucune reprise, conversion ou migration des anciens comptes, corpus AsyncStorage, sauvegardes ou données personnelles historiques n'est exigée pour 0.1.0.

- Un seul produit, un code source et une ligne d'intégration active clairement identifiée.
- SQLite est l'autorité locale ; aucun repli vers le stockage AsyncStorage natif historique. Les adaptateurs de compatibilité utiles peuvent rester s'ils écrivent exclusivement dans le stockage session-bound SQLite et ne maintiennent pas une seconde source de vérité.
- Deux variantes actives à terme : **Dev** (client de développement pour les itérations JS/graphisme) et **Preview** (APK autonome pour la qualification réelle). Même fonctionnalités et contrats ; espaces de données et identités Android distincts. Les changements natifs nécessitent un client Dev compatible.
- Conserver toutes les fonctions métier, le graphisme historique et ses assets, ainsi que les moteurs Stockfish et Vosk. La refonte graphique sera un chantier séparé.
- Préserver les fonctionnalités de compte, confirmation par mail, récupération de mot de passe, profil, nom et avatar. Réutiliser la configuration et les services Supabase utiles après qualification ; aucune exigence de reprise des anciens comptes.
- Dès 0.1.0, les mises à jour futures doivent préserver les données de la nouvelle application, avec évolutions de schéma et sauvegardes vérifiées.
- Les anciens canaux, branches et outils expérimentaux ne doivent plus être des cibles de produit maintenues en parallèle. Conserver les sources et preuves historiques sous références d'archive avant de retirer les chemins devenus inutiles. Ne supprimer aucun fichier utilisateur, compte distant, branche ou service sans un plan séparé vérifié et autorisé. Ne pas confondre archive et fusion.
- Aucun changement Supabase production, APK, fusion ou activation cloud n'est autorisé par ce document.

## 2. Point de départ vérifié

| Référence | État au relevé |
|---|---|
| [PR #258](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/258), `4ea54c1ba0fb908cb5dc3703ac9e888f183a4d54` | Ouverte, non fusionnée. Refonte du lecteur : état logique et état durable distincts, file FIFO d'intentions immuables. Cursor annonce 163 tests Node et 7 Metro simulé réussis, 27 tests lecteur (ne pas ajouter ces derniers au total sans vérifier le recouvrement), typecheck applicatif réussi et bundle Android construit. |
| [PR #259](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/259), audit original `84d5b2be0ca970af75b06d7095f43a052359eb42` | Audit documentaire : 310 tests réussis sur 17 fichiers de l'intégration 0.0.9, un scénario bloqué sur cette intégration mais passant sur l'instantané SQLite Essai, deux anomalies de persistance (puzzles, activités) sur 0.0.9 à rejouer sur #258. |
| SQLite Essai vc7 | Référence invitée qualifiée selon les retours Pixel du propriétaire. |
| SQLite Essai vc8 | Aucune APK publiée sur le SHA #258 de référence ; contre-validation indépendante et qualification native à venir. |
| Authentification et cloud | Comptes locaux fictifs dans SQLite Essai ; authentification réelle, confirmation par mail, sauvegardes cloud et synchronisation non qualifiées sur ce produit. |

Ne pas reporter automatiquement un défaut d'une branche historique sur la nouvelle branche. Le rapport global ne remplace pas le contre-audit ciblé. Les trois réserves Expo et l'erreur TS2339 du typecheck incluant les tests sont documentées ; ne pas les masquer, qualifier leur incidence et les résoudre avant la diffusion 0.1.0.

## 3. Lots et conditions de passage

| Lot | Objet | Preuve de sortie |
|---|---|---|
| 01 — Fondations SQLite | Contre-valider #258. Vérifier les anomalies de puzzles et d'activités sur le SHA exact ; corriger celles qui subsistent. Qualifier les commandes, confirmation durable, frontières de session, sauvegarde, restauration, connexions, reprise après interruption et comportement sur stockage plein. | Verdict indépendant motivé sur un SHA figé, tests de non-régression et bundle ; après autorisation, APK vc8 signée vérifiée et recette Pixel sur comptes fictifs, installation vierge et mise à jour de la nouvelle lignée. |
| 02 — Consolidation | Établir la ligne d'intégration 0.1.0 ; cartographier les anciens chemins puis retirer ceux qui ne sont plus nécessaires. Préserver les règles métier, assets, preuves et outils utiles. | Inventaire de parité, une autorité d'écriture par domaine, aucune migration historique implicite, preuve de récupération des futures données 0.1.0. Plan d'archivage distinct. |
| 03 — Authentification | Raccorder les comptes réels à un propriétaire SQLite isolé ; qualifier création, mail de confirmation, connexion/déconnexion, réinitialisation du mot de passe, nom, avatar, suppression du compte. Préparer un environnement Supabase isolé et vérifier les contrats déjà présents. | Deux identités de test, tests de compte et d'isolation, contrôle des liens et mails de bout en bout sur appareil ; aucune donnée ou configuration de production modifiée. |
| 04 — Sauvegardes cloud | Contrat distant explicite, sauvegardes versionnées par propriétaire/espace/génération, intégrité et rétention, restauration sûre. | Sauvegarde et restauration sur deux appareils de test, refus des copies étrangères, erreurs réseau/espace et reprise sans perte de données. |
| 05 — Synchronisation | Révisions, conflits, suppressions, hors ligne, reprises, publication idempotente et coûts. | Deux clients indépendants puis deux appareils ; convergence après interruption et conflits, conservation de l'état local même sans réseau. |
| 06 — Parité et communauté | Qualifier tous les parcours historiques, répertoires partagés, score et records ; ne pas activer de fonction en l'absence de contrat serveur vérifié. | Matrice fonctionnelle complète, tests d'identité et d'intégrité, validation des contenus, règles d'autorisation et consentement à la publication. |
| 07 — Fiabilité et performances | Mesurer 1k/10k/50k parties avec corpus réalistes, p50/p95, mémoire, latence, WAL, espace temporaire ; ressources natives et dette prioritaire. | Budgets mesurés sur appareils représentatifs, tests de durée, corrections priorisées selon les preuves, pas de réécriture générale. |
| 08 — Dev et Preview | Deux variantes issues de la même base, politique de versions, signature, paquet et provenance. Dev peut être préparée plus tôt si indépendante des lots bloquants. | Dev recharge les changements JS ; Preview autonome et hors ligne ; espaces distincts, tests par variante et identité du paquet vérifiée. |
| 09 — Graphisme | Refonte progressive, préserver les cavaliers AnyChess, optimiser les parcours ; pas de changement simultané de règles métier et de stockage. | Parité des commandes et résultats, rendu et accessibilité, validation Dev puis Preview. |
| 10 — Qualification 0.1.0 | Qualification finale, feuille de diffusion et archivage historique. | Recette complète sur Android ; sauvegarde et reprise vérifiées, aucune promesse de service non qualifié, autorisation distincte de diffusion. |

## 4. Matrice de parité fonctionnelle à compléter

| Domaine | Parcours à préserver |
|---|---|
| Jeu et analyse | Partie classique, Stockfish, cadences, assistance, analyseur, navigation entre coups et variantes. |
| Voix | Dictée et reconnaissance FR/EN, fonctionnement hors ligne, arrêt/reprise, permissions. |
| Ouvertures | Import, édition, dossiers, arbre, étude, récitation, révision intelligente, maîtrise et progression. |
| Bibliothèque | Parties, dossiers, PGN/FEN, commentaires, annotations, import/export, analyse et reprise de lecture. |
| Pédagogie | Puzzles, finales théoriques, défense de nulle, mémorisation, visualisation, quiz, écoute, jeu à l'aveugle. |
| Résultats | Scores, statistiques, records, historique, sessions et règles de crédit. |
| Identité | Création de compte, confirmation mail, mot de passe, profil, avatar, préférences, déconnexion et suppression. |
| Données | Sauvegarde/restauration locale, sauvegarde cloud, synchronisation, séparation des propriétaires. |
| Communauté | Publication, consultation, téléchargement, retrait, signalement et protection des données privées. |
| Présentation | Écrans et graphisme historiques jusqu'au lot graphique, FR/EN, accessibilité. |

Cette liste fixe les capacités à conserver, pas leur statut de qualification actuel. Pour chaque parcours : référence du code, variant, SHA, résultat, test automatisé, recette appareil, limites. Les fonctionnalités cloud restent désactivées jusqu'à qualification.

## 5. Méthode et prochaine action

- Les contre-audits ciblent les défauts et les invariants du SHA livré ; les résultats doivent distinguer Node, résolution Metro simulée, Expo simulé, bundle Android et appareil réel.
- N'utiliser que des comptes fictifs et des données temporaires lors des validations ; pas de récupération historique ni de service de production.
- Avant une correction, déterminer si le défaut du rapport #259 existe sur #258. Corriger uniquement ce qui est démontré ou nécessaire aux invariants du lot en cours.
- Prochaine action : contre-validation de `4ea54c1ba0fb908cb5dc3703ac9e888f183a4d54`, incluant les anomalies activités/puzzles et la persistance du lecteur. Demander un GO/NO-GO séparé pour la compilation expérimentale ; le GO de compilation n'est pas un GO Pixel. Ne pas commencer le cloud ni la suppression d'anciens comptes ou branches.

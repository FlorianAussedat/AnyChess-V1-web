# Lot 13D · Synchronisation, sauvegardes et recette

Base vérifiée `ba3684236b9f96c192a450834b593a5260c76eb9`, après les fusions #220 et #221.

## Clôture · Fiabilisation + Preview vc30

Branche `cursor/lot13d-score-cloud-252d` · PR #222 · point de départ distant `ac241171477374698c534d759d676832d4b22698`.

### Anomalie corrigée

Réponse HTTP perdue après un remplacement A validé : l’intention durable (`keepLocalReplaceIntent`) conserve génération, digest et jeton de préparation. À la reprise, réconciliation sans second remplacement destructif ; hold conservé si le résultat reste ambigu. Test dédié dans `revisionScoreStore.test.ts`.

### Vérifications de cette passe

- TypeScript mobile OK
- Batterie ciblée (score, backups, Lot 10/11, Preview verify) : 131/131
- Captures web (non Pixel) : `docs/lot13d/captures/`
- Checklist Pixel : `docs/lot13d/pixel-checklist.md`
- Déploiement Supabase (non appliqué) : `docs/lot13d/supabase-deployment.md`
- Docker / staging hébergé : indisponible ici — recette SQL/Auth locale déjà documentée ci-dessous ; contrôles hébergés ouverts
- Preview : `com.anychess.preview` · **versionCode 30** (après vc29 `ba36842`)

### Hors scope confirmé

Pas de migration production · pas de lot 13E · pas de refonte stockage 0.0.9 · pas de restauration destructive sur données personnelles.

### Suivi audits post-fusion

Correctifs additionnels (après #222) : classification `PGRST202` → `schema_missing` pour les RPC score absents ; nettoyage de l’intention A après décision B ; reprise `reloading` v2 qui termine en avant (commit score) au lieu d’un rollback documents.

Risques résiduels documentés (non bloquants pour vc30) : copie de sécurité score encore write-only sans API de récupération utilisateur ; plafond take-remote = plafond pièce jointe sauvegarde ; allowlist score/SRS communauté côté client seulement ; rétention des anciennes générations score côté serveur.

## Cartographie du point de départ

Les documents privés transitent par `user_documents`, avec propriétaire Supabase et révision conditionnelle. Le coordinateur des lots 09–10 encadre les changements de compte, les sauvegardes et la reprise A/B/C. Les protections distantes ci-dessous sont des propriétés du code et des migrations préparées, à confirmer sur une instance autorisée.

| Données | Backend local et propriétaire | Format, fusion et suppression | Sauvegarde et tests | Risque |
|---|---|---|---|---|
| Dossiers, index PGN et corps | SQLite corpus, espace actif du compte | JSON index et shards par `fileId`. Union par identité, tombstones, variante de récupération pour conflits de contenu | Inclus. Lots 09/10, corpus SQLite, shards | Une page distante manquante doit rester une erreur |
| Variantes, annotations, commentaires PGN | SQLite corpus, même propriétaire que le PGN | Dans le corps PGN. Le comportement de conflit et les révisions de contenu suivent le fichier | Inclus avec le corps. Imports, lots 10/11 | Un changement de texte peut laisser un corps alternatif qui doit rester consultable |
| Fiches et enrichissements | SQLite corpus, compte | Documents sidecar. Fiches fusionnées par bloc, variante de conflit si nécessaire. Enrichissements fusionnés selon le document et ses tombstones | Inclus. Lots 09/10, fiches | Vérifier la cohérence fiche/dossier après restauration |
| Activations manuelles | SQLite corpus, compte | Sidecar par identité de ligne, fusion horodatée et tombstones | Inclus. Lot 03, lots 09/10 | Un téléchargement communautaire doit laisser les lignes désactivées |
| Historique pédagogique | SQLite corpus, compte | Meta et batches mensuels ou shardés. Union par identifiants, filtres et tombstones existants | Inclus. Lots 09/10 et suites openingStats | Dépendance entre meta et lots pendant transfert |
| Maîtrise et échéances | SQLite corpus pour la maîtrise persistée, compte | Ledger de maîtrise fusionné par tentative. Échéances et états adaptatifs reconstruits à partir des tentatives et de la révision du contenu | Sauvegarde des sources. Suites SRS et lots 09/10 | L’ordre et la révision de contenu influencent la reconstruction |
| Journal du score | SQLite séparée par propriétaire et journal invité séparé | Événements par tentative/séquence. Projections dérivées et récupérables | Local sur la base de départ. Suites score SQLite | Un remplacement de génération sans coordination peut réintroduire un journal ancien |
| Provenance et compteur en attente | Stockage KV du compte | Documents syncables, union des entrées, retries idempotents avec sécurité version | Inclus. Lot 11 | Un import valide suivi d’une interruption demande la reprise du compteur |
| Publications, téléchargements, signalements | Tables Supabase communautaires, auteur/lecteur/déclarant | Payload pédagogique allowlisté, digest canonique, version CAS. RPC de comptage et signalement, retrait côté catalogue | Copies PGN privées incluses si téléchargées. Catalogue hors sauvegarde privée. Lot 11 | Vérifier RLS, autorisations RPC et absence de lecture des signalements par l’auteur |
| Préférences et profil | AsyncStorage dans l’espace actif. Réglages téléphone séparés | Documents compte fusionnés par règles métier. Réglages téléphone locaux, dont Wi-Fi uniquement | Réglages de compte inclus. Tests préférences, wifi et isolation | Un refus AsyncStorage peut arrêter la synchronisation des documents |
| Bibliothèque personnelle et traductions | AsyncStorage, espace actif du compte | Documents métier existants, fusion dédiée et suppressions existantes | Inclus. Tests quotas, bibliothèque, lots 09/10 | Capacité AsyncStorage hors corpus. Migration générale 0.0.9 séparée |
| Auth, sessions d’exercice, caches et journaux techniques | SQLite ou AsyncStorage selon la fonctionnalité, durée locale | Jetons et sessions locales, caches calculables, staging de restauration et import réservé à la reprise | Exclus. Tests isolation/recovery | Une opération asynchrone doit garder son propriétaire d’origine |

## Premier incrément disponible

- Validation structurelle des événements vc29 et fusion SQLite par pages de 250. Écriture du journal puis projection selon le contrat de continuité #221.
- Déduplication exacte, y compris si JSONB a réordonné les clés. Une identité divergente conserve les deux variantes dans une table de diagnostic et est écartée du calcul quelle que soit l’arrivée. La métadonnée est invalidée dans la transaction de collision, puis la reconstruction répare les projections.
- Le bonus acquis portant la même échéance SRS exacte est attribué une seule fois par ligne et révision. Les événements vc29 où seule la valeur booléenne est connue gardent leur comportement. Leur échéance historique ne peut pas être déduite sans risque. Le +10 continue de suivre l’ordre déterministe et le délai de 18 heures.
- Le codec reconnaît une enveloppe portable version 2 avec un journal vérifié par SHA-256 et lié au propriétaire. La version 1 reste le format exporté. Le parcours de restauration refuse explicitement la version 2 tant que le journal de récupération ne traite pas le score.

## Transport préparé et branchements restant à réaliser

Le transport préparé utilise une table privée par événement et génération, deux RPC paginées et le client Supabase existant. L’identifiant d’ingestion est attribué sous sérialisation par propriétaire. Le curseur de réception avance dans la transaction SQLite qui écrit les événements. L’acquittement d’envoi avance après la réponse de succès. Le transport reste indépendant de la boucle de synchronisation de production. La sérialisation d’ingestion est nécessaire pour qu’un curseur ne saute pas une transaction validée en retard. Des lots de documents immuables réduiraient les requêtes mais compliqueraient la collision inter-lots, la visibilité des pages et la génération de workspace. Une projection distante serait incapable de reconstruire les bonus.

La génération de workspace doit être vérifiée côté serveur pour chaque envoi. La décision A doit publier le remplacement des documents et le nouveau journal sous le même contrat atomique. La décision B doit préparer deux images locales et passer par le journal de récupération du lot 09. La décision C maintient le hold. Un appareil ancien ne doit pas réémettre sa file sous une génération plus récente. La branche ne branche pas encore ces opérations.

Pour `.anychess`, distinguer l’absence de pièce jointe dans un fichier historique, une pièce jointe vide valide et un fichier invalide. Une restauration ancienne conserve le score. Une archive avec un score doit annoncer les données visées dans l’aperçu et préparer la copie de sécurité du score dans SQLite avant application. La phase durable du journal doit rendre la restauration et le rollback rejouables dans les deux backends. L’inventaire et l’avertissement utilisateur restent ceux du format actuel jusqu’au branchement.

## Recette et contrôles

- Baseline `ba368423` : contrôle TypeScript et six fichiers de tests ciblés des lots 09, 10, 11 et score, y compris le benchmark score existant.
- Incrément : contrôle TypeScript et 14 fichiers de tests ciblés. Les scénarios Node/SQLite couvrent notamment l’ordre d’arrivée, le bonus réconcilié, les doublons, la collision, l’échéance, l’échec d’écriture pendant un transfert et le digest. MemoryCloud et MemoryCommunityRemote restent des simulations.
- PostgreSQL 15 local : les cinq migrations historiques et la migration additive score s’appliquent dans un conteneur sans réseau. Le script `scripts/lot13d-postgres-check.sh` vérifie la déduplication JSONB, le refus d’une génération incorrecte, l’isolation des documents, sauvegardes et scores et l’interdiction des mutations directes du score et du compteur. Les identités SQL sont injectées par un substitut de `auth.uid()`.
- Pile CLI complète : `public.ecr.aws` a renvoyé Forbidden. Avec le miroir Docker Hub, l’extraction de l’image PostgreSQL Supabase a échoué faute d’espace disque.
- Recette HTTP locale allégée : PostgreSQL 15.20, Supabase Auth v2.187.0 et PostgREST v14.5, conteneurs jetables et ports loopback. Deux comptes fictifs A et B et deux sessions de A. L’API a confirmé le transport et la déduplication des événements, le refus inter-comptes, l’isolation des documents et sauvegardes, le rejet d’un envoi d’ancienne génération après remplacement, le refus de mutation directe du score et du compteur, la publication, le digest relu, le compteur idempotent, le signalement privé et le retrait. Le test CAS via HTTP a expiré. L’appel SQL direct a confirmé le rejet de la version périmée avec `40001`. Aucun staging ni environnement Android natif n’a été utilisé.
- Le script `scripts/lot13d-supabase-smoke.mjs` reproduit les requêtes HTTP sur loopback. La pile allégée initialise `auth.uid()` à partir des claims JWT de PostgREST. Elle ne couvre pas Kong, les réglages d’un projet hébergé ni l’application mobile.
- Ordre de préparation à vérifier sur un environnement dédié : schéma `user_documents`, migration des révisions, sauvegardes privées, génération, remplacement atomique, communauté. Ajouter ensuite `supabase/migrations-prepared/20261211215014_opening_score_events.sql`. Vérifier la recette Auth/PostgREST, les générations et les décisions A/B/C avant activation.
- Le SQL communauté prévoit les signalements privés et le compteur RPC-only. Pour la recette, vérifier la lecture du catalogue, le CAS auteur, le refus d’écriture directe, la confidentialité du déclarant et le retrait sans action sur les copies téléchargées.

## Mesures locales

Mesures exploratoires sous Node et SQLite en mémoire via l’adaptateur Expo simulé. Elles couvrent la projection et le chargement du modèle du hub.

| Épisodes | Événements | Reconstruction | Append ciblé | Lecture du modèle hub |
|---:|---:|---:|---:|---:|
| 1 000 | 2 000 | 119 ms | 2,2 ms | 16 ms |
| 10 000 | 20 000 | 1 419 ms | 0,9 ms | 89 ms |
| 100 000 | 200 000 | 6 182 ms | 1,5 ms | 1 147 ms |

La convergence du calcul traite les dates hors ligne comme des observations. Des horloges différentes peuvent déplacer l’ordre des présentations. Une date manipulée hors ligne ne peut pas être reconstruite à partir des seuls événements vc29. L’ajustement d’un bonus après fusion est une nouvelle projection du même épisode.

Les temps réseau, la mémoire en situation Android, la restauration volumineuse et les captures restent à mesurer.

## Checklist Android et future migration

- [ ] Deux clients du même compte avec score hors ligne, concurrence et convergence.
- [ ] Reprise Wi-Fi, session expirée, fermeture forcée et refus AsyncStorage.
- [ ] Ancienne sauvegarde, nouveau format, corruption, autre propriétaire et interruption à chaque phase.
- [ ] Publication complexe, variantes, FEN, commentaires, téléchargement partiel, provenance et compteur.
- [ ] Confirmer SQLite native, affichage des états et captures sur Pixel.
- [ ] Avant production, valider les migrations et la recette RLS sur une instance autorisée, avec comptes fictifs et mesures sur 10 000 et 100 000 événements.

## Passe 2 · Parcours raccordés

La passe 2 reprend la branche de la PR #222. Les sections précédentes décrivent le premier incrément et sa recette historique.

| Parcours | Branchements | Vérification |
|---|---|---|
| Synchronisation du score | `CloudSyncEngine` enchaîne documents puis événements avec le coordinateur, le compte d’origine, la génération et les règles Wi-Fi. Les écritures locales du score réveillent le moteur. Les lignes de résultat restent des projections SQLite. | Point d’entrée applicatif avec MemoryCloud, transport SQLite et HTTP local séparé. Échec score après succès documents, absence de faux état synchronisé, reprise, refus Wi-Fi et hold. |
| A · Conserver local | La préparation du journal se fait par pages. Un RPC unique remplace les documents et publie le journal dans la même transaction et sous une génération strictement supérieure. Les anciens RPC de remplacement sont utilisables avant la présence d’un journal distant. Après cela ils renvoient HTTP 409. | Décision applicative via coordinateur. HTTP local avec deux sessions, stage incomplet, génération ancienne, RPC historiques et concurrence entre publication et envoi. |
| B · Restaurer distant | Prépare les documents et la pièce jointe du journal avant de changer l’espace local. Le journal de restauration Lot 09 pilote l’application différée dans SQLite et la vérification, avec une copie locale du score précédent. Les événements déjà présents sur le serveur sont marqués comme reçus pour cette génération. | Décision applicative avec une substitution de serveur. Le transfert distant et le contrôle de génération sont vérifiés via HTTP local. |
| C · Reporter | Le hold persistant conserve la priorité sur la synchronisation planifiée ou manuelle. Les actions explicites A/B respectent aussi la politique réseau. | Décision applicative et synchronisation bloquée avec le coordinateur réel. |
| Export fichier | L’écran Sauvegardes produit un `.anychess` v2 avec instantané confirmé, propriétaire, digest et inventaire. Toute erreur ou limite dépassée fait échouer l’export entier. | Test de création v1/v2 et export gzip mesuré. |
| Restauration fichier | La v1 conserve le score. La v2 vide remplace le journal par un journal vide. La v2 valide annonce le remplacement. Les v2 corrompues et celles d’un autre compte sont refusées. | Répétition, score négatif et panne entre la décision durable sur les documents et la transaction score, puis reprise au démarrage. |
| Sauvegardes privées | La création manuelle et automatique sur Supabase prend le format v2. Le digest sémantique prend en compte les documents et le journal validé. Le fichier historique est distinct de la génération courante. | Tests applicatifs avec MemoryCloud, déduplication, inventaire, digest refusé en cas d’altération et restauration. Tests Auth/PostgREST avec fichiers v2 synthétiques. |
| Communauté | Les parcours Lot 11 et l’allowlist de publication sont réutilisés. Un conflit CAS est converti en `PT409` côté serveur. | Tests applicatifs Lot 11 et parcours app via Auth/PostgREST local. Validation native de bout en bout à réaliser sur Pixel. |
| Mes données et Sauvegardes | Libellés FR/EN. La confirmation distingue la v1 et la v2, et l’inventaire indique le nombre d’événements du score. Le statut global inclut le score lorsqu’il est pris en charge. | Couverture des traductions et de la coordination. Captures Pixel à réaliser. |

### Transport et récupération

Les écritures distantes partent en pages de 250 événements au plus, avec plafond d’octets. La réception est ordonnée par curseur d’ingestion. Chaque page est précédée et suivie d’un contrôle du compte et du contexte réseau. La passe applicative est bornée à 2 048 pages, avec poursuite par le planificateur si nécessaire. L’envoi est acquitté après la réponse serveur et la réception après la transaction SQLite. Un journal téléchargé ne repart pas en upload. Les collisions divergentes sont conservées dans la quarantaine SQLite et exclues de la projection. Elles bloquent un état synchronisé et un export portable tant qu’elles sont présentes. Les événements vc29 sans échéance exacte gardent leur comportement historique.

Le remplacement A sérialise son commit avec les écritures de score pour ce propriétaire. Le serveur revérifie la génération et le nombre d’événements préparés. Une reprise avec le même journal et la même génération réutilise le jeton de préparation à partir de son digest. Les préparations expirées sont nettoyées à la prochaine préparation. Un changement de journal peut faire apparaître une seconde préparation dans le quota du compte jusqu’à ce nettoyage. Le journal de l’ancienne génération reste en base et les RPC courantes ne le publient pas. La restauration autonome de cette archive serveur par l’utilisateur reste hors du parcours livré. Les anciens clients compatibles documents peuvent continuer à lire et fusionner les documents, tandis que leur remplacement sans score est refusé dès qu’un journal existe. Une réponse HTTP perdue après validation du remplacement peut laisser le hold en place. La relecture de la génération est alors nécessaire avant toute nouvelle décision.

Le parcours local ne partage pas une transaction SQLite avec les documents. Avant le point de commit Lot 09, le score courant est intact et le rollback restaure les documents. Après ce point, la récupération termine la transaction score de manière idempotente. Cette transaction conserve la copie précédente, les conflits, les curseurs et la liaison de génération, remplace les événements et invalide la projection. La reconstruction peut être rejouée. Les événements personnels restent dans SQLite, y compris l’image de sécurité. Le journal Lot 09 garde l’identifiant de préparation. Après une restauration v2 depuis fichier ou sauvegarde historique, la génération du score requiert la décision A ou B. Le parcours B lie directement le score à la génération distante vérifiée.

L’export vérifie que les documents sont stables autour de la lecture du score. Il refuse les événements non confirmés ainsi qu’un journal dépassant 100 000 événements ou 48 MiB, avec validation supplémentaire des limites du format fichier et gzip. Le benchmark de 100 000 événements atteint le plafond de nombre. Il utilise des événements compacts et ne certifie pas le plafond d’octets sur Android et les passerelles hébergées. Le format actuel matérialise le journal puis l’enveloppe en mémoire. Un export ou transfert en flux constituerait une évolution du format si la recette Pixel révèle une pression mémoire excessive.

### Recette et mesures

- SQL local sur PostgreSQL 15 avec rôles injectés par le script. Recette HTTP distincte avec GoTrue v2.187.0 et PostgREST v14.5 en loopback et comptes fictifs. Kong, une instance Supabase hébergée et Android natif restent à vérifier.
- Le timeout CAS a été isolé au code SQL `40001` utilisé par l’ancien RPC pour une version périmée. Il signalait une erreur de sérialisation et déclenchait les retries de PostgREST. Le conflit métier est maintenant renvoyé immédiatement avec HTTP 409. Aucun changement du délai HTTP du test.
- Le scénario HTTP A1/A2/B vérifie le refus de lecture et d’envoi inter-comptes, le refus du remplacement d’un autre propriétaire, les mutations directes interdites, le retrait communautaire, le digest, le compteur idempotent et les signalements privés. La session A2 et l’écriture concurrente vérifient qu’un journal d’avant la génération publiée reste hors de la nouvelle génération.
- La recette utilise aussi `SupabaseCommunityRemote` et les parcours applicatifs de publication et d’import contre PostgREST. Elle publie deux PGN, dont un FEN, avec variantes, annotations et fiche. Elle vérifie le catalogue, les imports partiel et complet, la provenance, le compteur idempotent, l’édition du titre sans changement de version, la version du contenu modifié, la confidentialité du signalement et le retrait avec conservation de la copie locale.
- Reproduction avec `bash scripts/lot13d-postgres-check.sh`, `bash scripts/lot13d-auth-rest-local.sh` et `LOT13D_BENCH=1 bash scripts/lot13d-auth-rest-local.sh`. La pile est jetable. Elle n’utilise aucun compte ni secret de production.

| Événements | Envoi + réception A | Réception B | JSON envoyé | JSON reçu A+B | Incrément A+B | Pic RSS Node |
|---:|---:|---:|---:|---:|---:|---:|
| 1 000 | 0,34 s | 0,28 s | 227 036 o | 453 721 o | 14 ms | 163 MiB |
| 10 000 | 2,05 s | 2,72 s | 2 301 240 o | 4 598 654 o | 27 ms | 221 MiB |
| 100 000 | 22,25 s | 52,90 s | 23 383 180 o | 46 728 495 o | 60 ms | 720 MiB |

Ces mesures comprennent le transport applicatif, les RPC HTTP et la fusion/projection via l’adaptateur SQLite Node en mémoire. L’incrément ajoute un seul événement, avec 323 octets envoyés et 554 reçus sur le plus grand cas. Le pic RSS comprend le générateur et plusieurs bases du banc chargées dans le même processus. Les tailles représentent le JSON applicatif compact. Les en-têtes et l’éventuelle compression de transport ne sont pas comptés.

| Événements | Taille du journal brut | Fichier v2 gzip | Construction, validation et encodage | Écriture HTTP, téléchargement, validation et suppression |
|---:|---:|---:|---:|---:|
| 1 000 | 226 829 o | 13 323 o | 0,42 s | 0,27 s |
| 10 000 | 2 297 829 o | 161 779 o | 1,75 s | 1,25 s |
| 100 000 | 23 347 729 o | 1 638 179 o | 7,20 s | 2,35 s |

La recette privée a relu et validé les trois fichiers v2 sur PostgREST. Le deuxième passage a été exécuté en parallèle de la suite mobile. Sur 100 000 événements, il a mesuré 112,74 s côté A et 217,07 s côté B, pour un pic RSS Node de 509 MiB. Le résultat dépend fortement de la contention CPU. Un refus HTTP 413 affiche le dépassement de taille et ne produit aucun fichier v1 de remplacement.

### Non-régression

- TypeScript mobile et 148 assertions ciblées réussies, dont le score et la reprise, Lot 09/10/11, SQLite, isolation, Wi-Fi, Dev/Preview et FR/EN. Les 12 scénarios SQLite du score couvrent le journal négatif, la v2 vide, le propriétaire différent, le changement de compte pendant une réception, le refus de sauvegarde volumineuse et le rollback/rejeu.
- Suite mobile de comparaison sur vc29 `ba368423` et sur le premier raccordement `381a455`, avec le même lanceur Node, six workers et timeout de 25 s. vc29 a donné 283 fichiers réussis et 23 en échec sur 306. Le premier raccordement a donné 280 réussis et 26 en échec. Les deux écarts Cloud ont été corrigés et rejoués avec succès (`pixelRemote` 10/10 et `previewCompatibility` 6/6). L’assertion du hub `openingsHubLoadPerf` échoue également sur vc29 en exécution directe. La relance après correction a donné 285 fichiers réussis et 21 en échec sur 306. Les 21 fichiers en échec figurent tous dans les 23 de la baseline. Les deux résultats variables sous charge concernent le banc d’historique visuel et `openingTreePr08`. Les correctifs de reprise et de diagnostic postérieurs à cette relance sont couverts par les tests ciblés.

### Checklist Pixel et migration

- [ ] Sur deux appareils du même compte, vérifier les statuts FR et EN, le score négatif et la convergence des bonus 18 h et échéance exacte. Forcer une coupure Wi-Fi, la fermeture de l’application et une session expirée pendant les pages.
- [ ] Confirmer SQLite Expo native avec AsyncStorage hors corpus saturé. Contrôler la réactivité de la page Mes données et le pic mémoire lors d’un journal volumineux.
- [ ] Capturer Mes données en attente et synchronisé, l’inventaire v2 et les confirmations v1, v2 et autre propriétaire. Vérifier les safe areas.
- [ ] Exercer A/B/C pendant un changement de réseau, un transfert concurrent et une reconnexion vc29. Exporter la copie de sécurité requise avant une décision destructive de test.
- [ ] Publier puis télécharger intégralement et partiellement un PGN complexe incluant FEN, variantes, NAG et annotations. Vérifier la provenance, l’absence de données privées et le retrait sans modification des copies locales.
- [ ] Sur une instance autorisée, mesurer les limites réelles de la passerelle pour le transfert, le remplacement A et les sauvegardes gzip. Appliquer `20261211222759_opening_score_workspace_replace.sql` après la migration score et les migrations Lot 10/11, puis rejouer la recette HTTP avec les rôles de ce déploiement.

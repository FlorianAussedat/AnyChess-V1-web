# Lot 13D · Préparation du déploiement Supabase

**Décision proposée à Florian · NO GO production.** La procédure peut être répétée sur une instance jetable. Le GO requiert une sauvegarde de production vérifiée et restaurable, la correction des droits SQL excédentaires, puis une recette de la passerelle sur un environnement hébergé autorisé. Cette passe a utilisé les catalogues en lecture seule et des comptes fictifs en local.

Référence applicative vc30 `9ee178cb2eef3069c3692650988bf7215ace9035`, vérifiée sur `major-update/0.0.8`. Le projet audité est le projet AnyChess indiqué pour cette opération.

## État vérifié du serveur

| Contrôle | Résultat de l’audit en lecture seule |
|---|---|
| Projet | Actif, PostgreSQL 17.11. La gestion Supabase indique 17.11.0.003. |
| Schéma public | Une table ordinaire `user_documents`, aucune vue ni fonction publique. |
| Colonnes | `user_id uuid NOT NULL`, `doc_key text NOT NULL`, `payload jsonb` nullable, `updated_at timestamptz NOT NULL DEFAULT now()`, `deleted_at timestamptz` nullable, `revision bigint NOT NULL DEFAULT 1`. |
| Intégrité | Clé primaire et index B-tree unique `(user_id, doc_key)`. FK vers `auth.users(id)`, avec cascade à la suppression. Deux triggers internes de la FK sur la table, aucun trigger métier. |
| Documents | 27 lignes, 3 propriétaires distincts et aucune révision < 1. L’audit a renvoyé des agrégats, sans identifiants ni payloads. |
| RLS | Activée sans FORCE. Une politique ALL avec `USING` et `WITH CHECK` sur `auth.uid() = user_id`. Le privilège de lecture effectif de `anon` est absent. |
| Privilèges | Table détenue par `postgres`. ACL par défaut larges pour les objets créés dans `public`, y compris pour les fonctions et les séquences. Les droits effectifs du rôle applicatif sur la table existante dépassent le contrat CRUD. Aucun droit CREATE sur `public` pour ce rôle. |
| Dépendances | `auth.uid()`, `auth.users` et `pg_catalog.sha256(bytea)` présents. Les nouvelles tables et RPC des lots 10, 11 et 13D sont absentes. |
| Historique distant | Une seule entrée, `20261023014445 anychess_private_avatar_bucket_owner_access`. La colonne `revision` satisfait le contrat 0.0.7 malgré l’absence de cette migration dans l’historique. |
| Préproduction hébergée | Aucune branche retournée par l’API de gestion. Aucun staging distinct autorisé pour cette passe. |

Les révisions sont gérées par le protocole client, sans trigger serveur imposant le CAS à un client historique. Les ACL et la RLS s’évaluent séparément. Les migrations préparées retirent les droits hérités avant d’accorder explicitement les droits requis et limitent l’exécution des RPC aux rôles nécessaires. Le catalogue communautaire est une vue `security_invoker`. Les wrappers de remplacement et de publication passent par les contrôles du propriétaire et les implémentations internes. Les créations et révocations associées se font dans la même transaction.

Vérifier dans le Dashboard que la Data API est active et que `public` figure parmi les schémas exposés. Vérifier ensuite l’indexation des signatures de RPC dans le cache PostgREST. Les ACL SQL sont nécessaires même si les tables ne sont pas exposées. La configuration de la passerelle et le forfait de sauvegarde n’ont pas été confirmés par l’audit de catalogues. [Data API Supabase](https://supabase.com/docs/guides/api/securing-your-api)

Le contrôle peut être répété avec un service PostgreSQL en lecture seule. Conserver la sortie dans le dossier d’intervention privé. Vérifier le registre des migrations séparément via le Dashboard ou la commande `supabase migration list --linked` après confirmation du projet lié.

```bash
psql -X 'service=anychess_audit_readonly' -v ON_ERROR_STOP=1 -f scripts/lot13d-production-preflight.sql
```

## Sauvegarde préalable et répétition

1. Confirmer l’accès administrateur, le forfait, la rétention et le dernier point de restauration dans **Database > Backups**. Si la sauvegarde gérée ou le PITR est disponible, consigner le point effectivement récupérable et son horodatage UTC.
2. Avec un accès PostgreSQL autorisé et un client PostgreSQL 17 ou supérieur compatible, obtenir une sauvegarde logique cohérente en lecture seule. Inclure les schémas applicatifs, les données et dépendances Auth nécessaires pour conserver les relations de propriétaire. Prendre en compte les schémas et extensions managés lors de la restauration. La sauvegarde de base ne contient pas les fichiers des buckets Storage. Si le plan de reprise couvre les avatars privés, prévoir séparément les objets et la réconciliation de leur inventaire. Documenter aussi les paramètres et fonctions Edge concernés sans exporter leurs secrets.
3. Stocker le dump chiffré dans un espace de sauvegarde privé approuvé, avec accès restreint et rétention définie. Utiliser un service PostgreSQL configuré hors dépôt ou un gestionnaire de secrets. Garder l’URL d’accès et le mot de passe hors des commandes visibles, historiques et journaux.
4. Contrôler la somme SHA-256, le catalogue du dump et l’état de restauration dans une destination isolée et approuvée. Vérifier agrégats, propriétaires non orphelins, révisions, FK et ACL. Isoler les identités, les e-mails sortants, les intégrations et les jetons de la destination. Les tests d’application se font ensuite avec des comptes fictifs. Un fichier de la production ne rejoint ni le dépôt ni les runners publics.
5. Conserver la preuve du test de reprise et un point de restauration juste avant la première action DDL. Arrêter si le point n’est pas vérifiable, si les privilèges requis manquent ou si aucune destination de restauration appropriée n’est disponible.

Exemple de voie logique à adapter au plan autorisé, avec `backup_dir` dans un volume chiffré. Les schémas supplémentaires managés doivent suivre la procédure Supabase adaptée à la destination.

```bash
umask 077
pg_dump 'service=anychess_backup_readonly' --format=custom \
  --schema=public --schema=auth --file="$backup_dir/anychess-before.dump"
sha256sum "$backup_dir/anychess-before.dump" > "$backup_dir/anychess-before.sha256"
sha256sum -c "$backup_dir/anychess-before.sha256"
pg_restore --list "$backup_dir/anychess-before.dump" > "$backup_dir/anychess-before.list"
```

Pour une destination jetable vierge avec les rôles, extensions et dépendances préparés, répéter `pg_restore --exit-on-error --single-transaction --dbname='service=anychess_restore_isolated' …`. Pour une cible Supabase préinitialisée, suivre la restauration de plateforme et traiter explicitement les schémas gérés déjà présents. En local, le script PostgreSQL fait un dump et en restaure une copie de données fictives. Cette preuve ne couvre pas la restauration d’une sauvegarde gérée. [Sauvegardes Supabase](https://supabase.com/docs/guides/platform/backups) · [Restauration hébergée](https://supabase.com/docs/guides/platform/migrating-within-supabase/dashboard-restore)

## Ordre et contrôles par étape

Pour une future fenêtre approuvée, figer le SHA des scripts, leur SHA-256 et la référence du projet dans la fiche d’intervention privée. Comparer le catalogue réel juste avant d’agir. Relever des compteurs et un rapprochement des révisions sans afficher le contenu privé. Les scripts s’exécutent avec `ON_ERROR_STOP`, et les migrations utilisent des transactions avec délais de verrou et de requête. Ne pas activer les nouveaux parcours clients pendant la fenêtre intermédiaire. En particulier, l’étape communauté précède le wrapper CAS final.

| Étape | Avant | Après |
|---|---|---|
| 0a · `0.0.7-user-documents-revision.sql` | Vérifier type, défaut, non-nullité, révisions positives et PK. | **Satisfaite sur la cible, à sauter.** Sur une copie jetable, l’appliquer pour vérifier qu’elle conserve une révision existante. |
| 0b · `scripts/lot13d-user-documents-acl.sql` | Contrôler les droits effectifs et l’absence de dépendance client à autre chose que CRUD. | RLS et données conservées, `authenticated` limité à CRUD, accès `anon` absent. |
| 1 · `0.0.8-user-private-backups.sql` | Absence de table ou procédure de convergence séparée si installation partielle. FK Auth disponible. | RLS propriétaire, ACL CRUD, index propriétaire/date, digest unique par propriétaire, lecture inter-comptes refusée sur instance de test. |
| 2 · `0.0.8-publish-workspace-generation.sql` | Contrat `user_documents` et signature RPC libre. | Signature, rôle autorisé et progression stricte de génération. |
| 3 · `0.0.8-replace-user-workspace-atomic.sql` | Le marqueur de génération et le contrat documentaire sont vérifiés. | Transaction sur l’inventaire documentaire, vérification de l’ancienne génération et absence de révision réinitialisée par le déploiement. |
| 4 · `0.0.8-community-repertoires.sql` | Rôles, FK Auth et noms libres. | Trois tables RLS, vue invoker, trigger, RPC, droits clients minimaux et signalements privés. Attendre l’étape 6 avant le test CAS HTTP. |
| 5 · `20261211215014_opening_score_events.sql` | Signature des dépendances Auth, marqueur génération et `sha256`. | Table RLS de lecture propriétaire, séquence interne, RPC append/pull, pagination et acquittement. |
| 6 · `20261211222759_opening_score_workspace_replace.sql` | Les signatures de l’étape 2, 3, 4 et 5 sont présentes, table de préparation et noms `_impl` libres. | Préparation sans accès direct, remplacement documents+score atomique, refus d’ancienne génération, wrappers historiques, CAS HTTP 409 et implémentations internes non accessibles aux clients. |

Commande à utiliser **uniquement après GO**, par fichier et après chaque vérification intermédiaire, depuis le SHA approuvé.

```bash
psql -X 'service=anychess_deployment_authorized' -v ON_ERROR_STOP=1 -f "$reviewed_sql_file"
```

Ne pas concaténer les fichiers ni relancer un fichier aveuglément après perte de connexion. Consigner l’empreinte, le résultat et l’horodatage des fichiers réellement exécutés dans le dossier d’intervention. Une exécution `psql` n’ajoute pas d’entrée au registre Supabase. Conserver cette distinction dans la traçabilité, sans marquer la migration 0.0.7 comme appliquée ni réécrire l’historique pour l’aligner. Recharger le cache PostgREST après la dernière transaction si nécessaire, via le mécanisme Supabase documenté, puis vérifier les signatures exposées.

## Arrêt et récupération

- Arrêter au premier échec SQL, verrou expiré, différence inexpliquée de droits ou de schéma, résultat HTTP incohérent, perte de visibilité de données ou écart des invariants. Confirmer si la transaction a été validée par relecture du catalogue. Les écritures utilisateurs peuvent faire évoluer les compteurs indépendamment du DDL.
- Avant le commit, laisser la transaction échouer et confirmer l’état précédent. Après un commit partiel du lot, garder les données et les objets validés, isoler le parcours concerné et préparer une correction en avant ou un retrait ciblé revu. Ne jamais supprimer une table où une écriture utilisateur peut déjà avoir abouti.
- Restaurer la sauvegarde dans une destination isolée pour comparer l’état précédent avec l’état courant. Pour toute reprise de données rendue nécessaire, préserver une image récente de l’état courant et les écritures postérieures au point de sauvegarde. Réconcilier par propriétaire, clé, révision, tombstone, génération et identité d’événement. Revoir chaque conflit avant réimportation. Sans moyen fiable de retrouver les écritures intermédiaires, maintenir l’arrêt et escalader au responsable du projet. Une restauration globale du snapshot sur l’instance en service risquerait d’effacer ces écritures.
- Après perte d’une réponse au remplacement A, vérifier la génération et la preuve serveur du remplacement avant toute nouvelle action. Le client vc30 réconcilie le commit, garde le hold si la preuve manque et évite une seconde publication destructive.

## Compatibilité et recette finale

- **vc29 et clients documents-only** · Synchronisation documentaire habituelle. Score vc29 local. Les anciens RPC de remplacement sont refusés avec 409 lorsqu’un journal existe. Un client historique peut conserver des capacités d’écriture documentaire sans CAS serveur strict. Recenser les builds réellement utilisés, notamment ceux qui précèdent les révisions conditionnelles.
- **vc30** · Les RPC score, générations, sauvegardes privées v2 et communauté nécessitent le schéma complet. Un export fichier v2 hors ligne dépend de SQLite locale. Vérifier les erreurs explicites et le hold lorsque le serveur manque ou refuse une capacité.
- **Suppression de compte** · La fonction Edge `delete-account` est déclarée active avec vérification JWT sur le projet. Vérifier sur comptes fictifs la suppression Auth, les cascades et les objets Storage. Tester la fonction Edge déployée avec sa configuration réelle uniquement en préproduction autorisée. Tenir compte des JWT déjà émis et de leur expiration.

### Contrôles et preuves

- [ ] Confirmer la sauvegarde de production et la restauration isolée. Mesurer la rétention, le RPO et le délai de reprise.
- [ ] Vérifier le schéma exposé par la passerelle autorisée, le cache des RPC, les rôles et l’absence de traces sensibles dans les journaux.
- [ ] Rejouer avec A, A2 et B le contrôle d’isolation, l’ancienne génération, les décisions A/B/C, le remplacement atomique et la perte de réponse après commit. Vérifier les documents installés chez un client vc29 réel et le journal SQLite chez vc30.
- [ ] Vérifier digest, restauration et limites HTTP effectives des sauvegardes v2, gros lots, timeouts et pagination. Répéter communauté, CAS 409, comptage, signalements et suppression de compte.
- [ ] Recueillir les preuves, revoir la récupération et soumettre le GO explicite à Florian avant toute écriture hébergée.

Recette reproductible sur conteneurs jetables, en utilisant exclusivement des fixtures.

```bash
LOT13D_POSTGRES_IMAGE=postgres:17-alpine bash scripts/lot13d-postgres-check.sh
LOT13D_POSTGRES_IMAGE=postgres:17-alpine bash scripts/lot13d-auth-rest-local.sh
```

### Résultats de cette passe

| Niveau | Résultat |
|---|---|
| PostgreSQL isolé | Séquence complète sur 15.20 et 17.12. Schéma public synthétique avec ACL d’hébergement reproduites. Une fixture à révision 17 est restée identique après les migrations. Dump logique et restauration dans une seconde base jetable. Contrôles de RLS, ACL, séquence interne, compteurs et cascade Auth sur documents, sauvegardes, score, staging et communauté. |
| Auth et PostgREST locaux sur PostgreSQL 17 | GoTrue v2.187.0 et PostgREST v14.5. Sessions A/A2/B fictives, refus inter-comptes, déduplication, remplacement concurrent et refus de génération obsolète. Publication et imports réels via les modules applicatifs, CAS HTTP 409, compteur idempotent et identité du déclarant invisible à l’auteur. |
| Modules applicatifs de vc30 | Quatre fichiers Node réussis. Décisions A/B/C, sauvegarde v2, reprise journalisée, réponse HTTP perdue simulée avec contrôle d’absence de second remplacement, cycle de compte et contrat Edge testé avec doubles. |

La répétition locale étaye la compatibilité PostgreSQL 15 → 17. Elle ne valide pas la configuration des services managés de la cible. Avec `LOT13D_BENCH=1` sur PostgreSQL 17, les journaux synthétiques de 1 000, 10 000 et 100 000 événements ont convergé. À 100 000 événements, le transfert initial a pris environ 26 s côté A et 59 s côté B. La passe suivante a transféré un événement. Le fichier v2 gzip de 1 638 179 octets a été écrit, téléchargé, validé puis supprimé par HTTP local. Cette mesure ne définit pas la capacité maximale de la passerelle hébergée.

La recette avec GoTrue et PostgREST local ne couvre pas Kong, les paramètres hébergés, le client Android ni la fonction Edge active. Les limites de la passerelle doivent être mesurées dans un environnement non-production autorisé.

## Recette hébergée · état des accès lors de la première tentative

La cible réservée aux fixtures est `ennjmfxmjqkxqmjazqqy` (Singapour selon la fiche d’intervention). La production à Mumbai reste en lecture seule. La PR #224 a été reprise depuis `fdcfefc0d0aca5870938e32b4a8ef984863ee335`, avec vc30 `9ee178cb2eef3069c3692650988bf7215ace9035` comme référence applicative.

Le connecteur Supabase a refusé la lecture des métadonnées et la requête de catalogues sur la référence staging. L’inventaire des projets accessibles ne contient pas cette référence. Région effective, état initial, absence de données réelles et droits d’intervention restent donc à vérifier. Aucun compte, document, objet SQL ou réglage hébergé n’a été créé ni modifié lors de cette passe.

| Contrôle demandé | Preuve disponible | Statut hébergé |
|---|---|---|
| État initial, conservation des documents et des révisions, RLS, révocation effective de TRUNCATE | Fixtures et ACL d’hébergement reproduites sous PostgreSQL 15.20 et 17.12 | Bloqué par l’accès |
| Deux clients, ancienne génération, A/B/C, remplacement atomique et réponse perdue | PostgreSQL/Auth/PostgREST locaux et test applicatif vc30 de la perte de réponse | À rejouer via la passerelle, dont la réconciliation applicative après commit |
| 1 000, 10 000 et 100 000 événements, incrément, v2 et intégrité | Banc local PG17, à 100 000 événements environ 26 s côté A et 59 s côté B, un événement transféré en incrément, fichier gzip de 1 638 179 octets validé | Mesures HTTP, tailles limites et timeouts inconnus |
| Publication, CAS 409, compteurs et signalements privés | Recette HTTP locale sur PG17 | À rejouer |
| Sauvegarde réelle et restauration isolée | Procédure ci-dessous et restauration de fixtures locale | Validation de la sauvegarde réelle en attente |

### Reprise autorisée sur staging

1. Donner au compte connecté au connecteur Supabase un accès à **ce projet de staging** depuis son organisation, puis reconnecter le connecteur si nécessaire. Vérifier l’identifiant, l’état, la région, les tables et le nombre de comptes par lecture seule. Si le projet contient des données réelles ou un schéma inattendu, arrêter avant toute écriture.
2. Préparer un état historique synthétique avec `supabase/user_documents.sql` et des ACL reproduisant le contrat audité. Utiliser uniquement des identifiants fictifs et des révisions connues. Relever le nombre de documents et un contrôle d’égalité des fixtures. Revalider la référence du projet avant chaque migration, création de compte ou modification de réglage.
3. Appliquer la correction ACL et les migrations selon le tableau précédent. Vérifier les privilèges effectifs, les documents et les révisions entre les étapes. Configurer les inscriptions de fixture uniquement sur staging. La recette nécessite des sessions synthétiques utilisables immédiatement, donc prévoir une confirmation de test ou un réglage temporaire limité au staging. Contrôler la disponibilité de l’API avant les mesures. Réintégrer les réglages initiaux après la recette.
4. Utiliser une clé cliente de staging injectée dans l’environnement d’exécution via le gestionnaire de secrets. Le script vérifie l’origine à chaque requête et refuse les redirections ainsi que les substitutions d’endpoint en mode hébergé. Le code d’opt-in, une origine non concordante et une substitution Auth ont fait l’objet de tests de refus hors réseau. Les comptes fictifs créés par la recette doivent être inventoriés puis retirés par l’opérateur de staging après vérification de leur provenance.

```bash
LOT13D_HOSTED_STAGING=ennjmfxmjqkxqmjazqqy LOT13D_BENCH=1 \
  node --experimental-strip-types --import ./artifacts/mobile/scripts/register-tsx-loader.mjs \
  scripts/lot13d-supabase-smoke.mjs
```

Ce lancement attend `LOT13D_SUPABASE_ANON_KEY` depuis l’environnement privé. Le script couvre la passerelle REST/Auth, les deux sessions et la communauté. Compléter par la recette applicative A/B/C et restauration sur des clients vc30, puis mesurer les seuils avec des fixtures de taille croissante. Consigner séparément les délais client, refus HTTP, limites serveur et contraintes régionales. Le plafond de 15 s du banc pour une requête n’est pas une mesure du timeout maximal de la passerelle.

### Accès PostgreSQL et sauvegarde de production

Une connexion PostgreSQL est nécessaire pour `pg_dump` si l’export géré adéquat et vérifiable n’est pas disponible. Florian peut récupérer le **point de connexion** dans le Dashboard Supabase, onglet **Connect**, en vérifiant la référence du projet. Utiliser une connexion directe avec TLS vérifié ou le mode session du pooler si la connexion directe est inaccessible, après vérification du périmètre du rôle. Configurer un service PostgreSQL nommé séparément pour staging, production en lecture seule et restauration isolée. Injecter le mot de passe via un gestionnaire de secrets ou un fichier `PGPASSFILE` privé en mode `0600`, et conserver les certificats hors dépôt. Lancer le dump depuis une machine autorisée et chiffrée. Ne jamais coller le DSN complet ou le mot de passe dans une discussion, une commande journalisée ou un commit.

La première validation réelle consiste à vérifier le périmètre et le point de restauration, puis à vérifier le digest et restaurer dans une destination isolée autorisée remplissant les conditions de la procédure de sauvegarde ci-dessus. Les données réelles ne doivent pas être restaurées dans le staging de recette. En cas d’incident, préserver et rapprocher les écritures intervenues après le point de sauvegarde.

## Recette hébergée · reprise depuis `398f751`

L’accès de gestion a été rétabli. Avant intervention, les métadonnées confirmaient le projet staging à Singapour (`ap-southeast-1`), actif sous PostgreSQL 17.12, avec zéro utilisateur, zéro table publique et un historique de migrations vide. La référence du projet a été relue avant chaque opération d’écriture. La production a été exclue des opérations de cette reprise.

Neuf entrées sont maintenant enregistrées sur staging. Elles couvrent le schéma historique avec un compte et un document fictifs à révision 17, le durcissement ACL, puis les sept migrations revues dans l’ordre du tableau. Ce staging a rejoué la migration 0.0.7 pour vérifier l’absence de modification de la ligne préexistante, même si la cible production satisfait déjà ce contrat.

| Vérification sur staging | Résultat |
|---|---|
| Conservation et permissions | Document historique identique, y compris révision 17, payload fictif, date et absence de tombstone. `TRUNCATE` absent des droits effectifs d’`authenticated`. RLS vérifiée sur les tables publiques concernées et aucun EXECUTE anonyme sur les fonctions publiques. |
| Isolation SQL avec deux identités fictives | Lecture propriétaire, documents et sauvegarde privée isolés, refus du RPC inter-comptes et des mutations directes. Le doublon du journal est ignoré. |
| Remplacement et générations | Un lot incomplet échoue sans publication partielle. Le score et les documents sont publiés ensemble. Une génération obsolète et le remplacement historique sans score sont refusés après publication. |
| Communauté | Publication et catalogue visibles, compteur idempotent, identité du déclarant masquée à l’auteur, retrait et SQLSTATE `PT409` confirmés. |
| État après les vérifications | Un compte fictif, un document fictif à révision 17, zéro événement et zéro publication. Les contrôles métier et le banc ont été exécutés dans des transactions annulées. |

| Journal synthétique | Insertion via les RPC SQL | Lecture SQL | Pages | Un événement incrémental |
|---:|---:|---:|---:|---:|
| 1 000 | 88,7 ms | 10,8 ms | 4 | 1,1 ms |
| 10 000 | 802,3 ms | 70,2 ms | 40 | 0,6 ms |
| 100 000 | 8 508,7 ms | 812,2 ms | 400 | 0,8 ms |

Mesures internes à PostgreSQL 17.12 avec un chronomètre côté serveur et un seul propriétaire fictif. Elles ne sont pas directement comparables aux mesures de transfert local avec PostgREST et reconstruction SQLite. Le banc local sous PG17 inclut ces couches et donnait environ 26 s côté A et 59 s côté B pour 100 000 événements. Les suites sous PG15 et PG17 avaient validé les mêmes invariants SQL avec des fixtures.

### Blocage restant sur la passerelle

Deux constats d’accès distincts :

| Environnement | Observation |
|---|---|
| Proxy Cloud Codex (passe précédente) | Refus **CONNECT** 403 vers `ennjmfxmjqkxqmjazqqy.supabase.co` avant d’atteindre Supabase. |
| Cursor Cloud (cette passe) | Egress non restreint. `GET /auth/v1/health` et `/rest/v1/` joignent réellement Supabase staging (**HTTP 401** sans clé valide — réponse JSON Supabase, pas un blocage proxy). |
| Connecteur Supabase MCP Cursor | Authentification OAuth refusée (`Unrecognized client_id`). **Ne pas réessayer.** Aucune écriture via MCP. |

Sans clé cliente staging injectée dans l’environnement d’agent, la recette HTTP hébergée n’a pas été exécutée depuis Cursor. Les contrôles SQL staging déjà validés (neuf migrations, RLS, banc SQL interne) restent la référence schéma ; ils **ne mesurent pas** Kong / Auth / PostgREST hébergés.

### Contournement · GitHub Actions (staging only)

Workflow manuel sur la PR #224 (brouillon) — **pas besoin de fusionner** pour le premier run : sélectionner la branche de la PR dans Actions.

- Fichier : `.github/workflows/supabase-staging-recipe.yml`
- Guide téléphone : `docs/lot13d/supabase-staging-gha-phone.md`
- Secret unique : `LOT13D_STAGING_ANON_KEY` (anon/publishable **staging** uniquement)
- Garde-fous : confirmation `ennjmfxmjqkxqmjazqqy`, refus production `zqfxnzwtptepulmgpxhb`, checkout SHA immuable doublé, `permissions: contents: read`, pas d’APK, pas de `service_role`, artifact redacted
- Script : `LOT13D_HOSTED_STAGING=ennjmfxmjqkxqmjazqqy` + `scripts/lot13d-supabase-smoke.mjs` (refuse toute autre origine)

Après un run réussi : supprimer les utilisateurs `lot13d-…@example.test`, restaurer les réglages Auth temporaires du staging, annexer les métriques bench au présent rapport.

Les sessions Auth, tailles/timeouts passerelle, CAS HTTP 409, sauvegardes v2, parcours applicatifs A/B/C et perte de réponse après commit restent **à confirmer** par ce workflow (ou un poste autorisé avec la même clé staging).

Premier run GHA `48956658300` : garde-fous, clé anon, Auth 200 et REST OK ; échec smoke sur `DELETE /rest/v1/opening_score_events` non filtré (**HTTP 400 / `21000`**, `pg_safeupdate` hébergé) au lieu du refus SQL attendu. Correctif smoke : DELETE/PATCH **filtrés** sur un événement fictif connu (compte propriétaire et compte tiers), assertion de refus d’autorisation (`401`/`403` avec **`42501` obligatoire**), comparaison intégrale du journal (events + cursor + more) après chaque tentative. Le DELETE filtré de sauvegarde privée du banc reste inchangé. Aucune migration ni changement d’ACL serveur.

### Sauvegarde réelle de production · état

Le plan de sauvegarde reste prêt à répéter, sans dump réel ni restauration effectués. Pour la voie logique, Florian doit sélectionner la connexion de lecture seule du projet production depuis **Connect**, la mettre derrière un service libpq distinct (`service=anychess_backup_readonly`) avec `sslmode=verify-full` et le certificat d’autorité approprié, puis fournir l’identifiant d’accès via un coffre local ou `PGPASSFILE` privé. Un pooler en mode session est utilisable si le réseau ne permet pas de joindre la connexion directe. Vérifier le périmètre de lecture avant le dump et utiliser un client PG17 compatible. La restauration de preuve se fait en destination isolée séparée, avec e-mails sortants et intégrations neutralisés. Le staging Singapour reste réservé aux fixtures. Consigner SHA-256, horodatage, agrégats comparés et issue du test sans publier le fichier, les secrets ni les données utilisateur. Pour une récupération, rapprocher les écritures postérieures au point de sauvegarde avant toute correction de la base en service.

**Manipulations encore à faire par Florian (sauvegarde réelle)**

1. Dashboard production `zqfxnzwtptepulmgpxhb` → **Database > Backups** : noter forfait, rétention, dernier point PITR/snapshot et RPO.
2. **Connect** → URI lecture seule (ou rôle dédié) → service libpq local `anychess_backup_readonly` + `sslmode=verify-full`.
3. `pg_dump` custom format hors dépôt, `sha256sum`, restauration sur machine isolée (pas le staging Singapour, pas GitHub, pas un runner de recette).
4. Comparer agrégats / FK / révisions sans exporter payloads utilisateur.
5. Conserver la preuve hors chat ; la sauvegarde n’est **pas** validée tant que la restauration isolée n’a pas réussi.

**Décision maintenue · NO GO production.** Schéma et contrôles SQL staging OK. GO conditionné par (1) la recette HTTP réelle via GHA/poste autorisé et (2) la preuve de restauration de la sauvegarde production.

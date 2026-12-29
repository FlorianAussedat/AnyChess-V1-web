# Lot 05D.2B — Qualification Supabase distante isolée

## Références Git

| Élément | Valeur |
| --- | --- |
| Branche officielle | `major-update/0.1.0` |
| SHA d'intégration attendu | `fc362d3bd4348324424886e12762ee599de9cee4` |
| Checkpoint | `checkpoint/0.1.0-lot05d2a` → `fc362d3bd4348324424886e12762ee599de9cee4` |
| PR précédente | #273, fusionnée le 28 décembre 2026 à 20:16 (heure de Melbourne) |
| Branche du lot | `cursor/lot05d2b-qualification-supabase-acb7` |
| Base de la PR | `major-update/0.1.0` |

Les références ont été vérifiées après `git fetch origin major-update/0.1.0`. La pointe distante, le tag annoté du checkpoint et l'ancêtre attendu coïncident.

`REMOTE_SYNC_ENABLED` reste `false`. Aucune compilation APK, aucune fusion, aucun checkpoint nouveau.

## Identification du staging

| Élément | Valeur déclarée | Constat dans cet environnement |
| --- | --- | --- |
| Nom | `anychess-sync-staging` | Non confirmé par l'API de gestion |
| Organisation | `AnyChess-Staging` | Invisible pour le MCP Supabase de Cursor |
| Project Ref | `ovpjzkkqoecqrrvxpygf` | URL publique joignable |
| URL | `https://ovpjzkkqoecqrrvxpygf.supabase.co` | `GET /auth/v1/health` sans clé : HTTP 401, `No API key found in request` |
| Région | `ap-southeast-2` | Non relue via l'API |
| PostgreSQL | 17 | Non relu via l'API |
| Forfait | Free | Aucun changement de forfait demandé |

Projets interdits, jamais interrogés dans ce lot : `zqfxnzwtptepulmgpxhb` et `ennjmfxmjqkxqmjazqqy`.

## Accès réellement disponibles

| Capacité | État |
| --- | --- |
| GitHub (dépôt, PR #273, poussée de branche) | Disponible |
| MCP Supabase Cursor | Organisations visibles : `Anychess` seulement. `get_project(ovpjzkkqoecqrrvxpygf)` : permission refusée |
| Jeton `SUPABASE_ACCESS_TOKEN` de l'environnement | Présent, refusé par l'API de gestion (HTTP 401). Non utilisé ensuite |
| Clé publiable, clé de service, mot de passe base | Absents. Aucune clé n'a été demandée dans la conversation |
| Migrations SQL distantes | Impossible ici |
| Tests HTTP Auth / RPC / Storage distants | Impossible ici : pas de clé publiable de staging |
| Docker / pile Supabase locale | Docker absent de cette VM |
| Sortie réseau | Non restreinte. L'URL de staging répond |

Le projet de staging n'a donc pas été inventorié en SQL, ni migré, ni exercé. Aucune simulation n'est présentée comme une qualification distante.

## Inventaire initial

Non réalisé. Sans accès au projet, l'état « vierge » décrit à la création n'a pas été confirmé. Le script `scripts/lot05d2b/apply-staging.sh` refuse d'écrire si `anychess_sync` existe déjà ou si des tables `public` inattendues sont présentes. En cas d'écart, Codex doit s'arrêter et analyser avant toute modification. Aucune donnée existante ne doit être supprimée pour faciliter une migration.

Sonde publique seulement : l'hôte de staging répond et exige une clé d'API. Cela confirme l'existence du projet, pas son contenu.

## Migrations préparées

Les quatre propositions validées restent la source du contrat. Elles n'ont pas été réécrites.

Ordre d'installation :

1. `docs/0.1.0/lot05c-supabase/anychess_sync_v1.sql`
2. `docs/0.1.0/lot05d1-supabase/anychess_sync_payload_v2.sql`
3. `docs/0.1.0/lot05d2a-supabase/anychess_sync_hardening.sql`
4. `docs/0.1.0/lot05d2a-bis-supabase/anychess_sync_protocol_v2.sql`
5. `docs/0.1.0/lot05d2b-supabase/sqlite_cloud_backups_staging.sql` — table, RLS et bucket privé de sauvegarde, pour le staging seulement

Compatibilité examinée sur le texte SQL, pas sur le projet hébergé :

- PostgreSQL 17 : fonctions, RLS, `jsonb`, `octet_length`, rôles `nologin`.
- Droits explicites : le staging a l'attribution automatique désactivée. Les `GRANT` des quatre fichiers restent nécessaires. `hardening` retire `service_role` des façades.
- RLS : tables privées de `anychess_sync` et `sqlite_cloud_backups`.
- Isolation : `auth.uid()`, `expectedUserId`, `app_id` `preview`/`dev`.
- RPC : six façades 05C plus `anychess_sync_v1_content`.
- Charge minimale 2, protocole 2, budget de page 64 Kio à 1 Mio.
- Acquittements, suppressions, conflits et versions épinglées : inchangés.
- Suspension : `anychess_sync_protocol_v2_disable.sql` puis, si besoin, `anychess_sync_v1_disable.sql`.
- Retour arrière : `anychess_sync_protocol_v2_rollback.sql`, puis `anychess_sync_v1_rollback.sql` seulement si aucune entité n'existe.

Le plafond `byte_size <= 32 Mio` porte sur l'objet stocké : fichier compact, ou manifeste segmenté. Les segments de 4 Mio restent sous ce plafond. `inventory.snapshotBytes` peut dépasser 32 Mio.

**Migrations réellement appliquées : aucune.**

## Configuration des services

Produit :

- Auth et sauvegardes cloud continuent de résoudre l'URL publique déjà configurée.
- La synchronisation distante produit reste fermée.
- Aucune variable EAS, aucun `eas.json`, aucun repli vers le projet principal.

Banc 05D.2B :

- Transport local inchangé : `harness: true` et origine `127.0.0.1` ou `[::1]`.
- Staging : `harness: true`, `staging: { kind: 'staging-qualification', projectRef: 'ovpjzkkqoecqrrvxpygf' }`, URL exacte `https://ovpjzkkqoecqrrvxpygf.supabase.co`, et `ANYCHESS_REMOTE_SYNC_STAGING=1`.
- Les refs `zqfxnzwtptepulmgpxhb` et `ennjmfxmjqkxqmjazqqy` sont refusées même avec ce verrou.
- Une compilation distribuée n'embarque pas `ANYCHESS_REMOTE_SYNC_STAGING`. Sans cette variable, l'origine staging est refusée.
- Suite distante : `pnpm run test:remote-staging`, hors de `test:sqlite-preview`. Sans le verrou, le script s'arrête.

## Architecture du transport distant

Le moteur reste `runSyncCycle` + `createRpcSyncTransport` + `createSupabaseSyncTransport`. Aucun second moteur.

`resolveSyncOrigin` accepte d'abord la boucle locale. Sinon, elle n'accepte l'origine staging que si les quatre conditions ci-dessus sont réunies. Les clés `service_role` et `sb_secret_` restent refusées. Preview et Dev restent les seules applications.

## Corrections N1, N2 et N3

### N1 — HTTP 413 ambigu sous 64 Kio

Cause : après le plancher contractuel de 64 Kio, un HTTP 413 ne réduisait plus le nombre de lignes, parce que `responseTooLarge` excluait le 413 ambigu.

Correction : une fois le budget de page au plancher, un 413 ou un `response_too_large` réduit `pageRows`. Si une seule entité dépasse encore la capacité du chemin, le cycle s'arrête par `response_too_large`. Les opérations locales restent en place. Après levée de la limite, la récupération reprend.

Exécuté localement, serveur HTTP de test :

| Limite de réponse | pull | snapshot | content différé |
| --- | --- | --- | --- |
| 20 000 octets | progression | progression | progression |
| 32 Kio | progression | progression | progression |
| 64 Kio | progression | progression | progression |
| 128 Kio | progression | progression | progression |
| 1 Mio | progression | progression | progression |

Cas irrécupérable simulé : une entité dont la page unitaire dépasse 20 000 octets. Diagnostic explicite, bibliothèque active inchangée, reprise après disparition de la limite.

Le test A02 « stops when the smallest page is refused » accepte désormais plus de six tentatives, bornées par `MAX_READ_ATTEMPTS`, parce que la réduction des lignes s'ajoute à celle du budget.

### N2 — Contenus Unicode et mémoire

Cause : le groupe d'application mesurait `payload.length` pour un contenu en ligne, et `bytes` UTF-8 pour un contenu différé. Un mélange Unicode, des échappements JSON et la chaîne UTF-16 pouvaient dépasser 1 Mio.

Correction : `contentMemoryBytes` additionne les octets UTF-8, la forme JSON échappée et la chaîne UTF-16. `wireGroupBytes` estime un contenu différé avant lecture. Après réassemblage, le groupe est redécoupé selon la taille réelle. Un contenu isolé plus grand que le budget est appliqué seul.

Exécuté localement : charges mixtes `" \ é 😀`, groupes recalculés sous 1 Mio.

### N3 — Temporaires de manifeste

`publishSealed` et le journal cloud retirent le temporaire si la cible publiée existe déjà. À la reprise, un temporaire sans journal ni obligation est supprimé. Un journal publié reste autoritaire. Si la base active est absente et qu'aucun journal cloud n'est publié, le temporaire est conservé : la récupération 04 bis s'en sert encore comme signal d'ambiguïté.

## Résultats des tests

SHA applicatif des validations : `e0335498294c21ac4e610562b1abf766e07cf0ca`. Les suites distantes n'ont pas été lancées contre Supabase.

| Environnement | Suite | Résultat |
| --- | --- | --- |
| Node local | `sqlitePreviewLot05d2bQualification.test.ts` | 21 / 21 |
| Node local | 05D.1, 05C, 05B hardening, 05D.2A transport, 05D.2A bis protocole | 220 / 220 après correction du test A02 |
| SQLite Preview | `test:sqlite-preview` | 623 / 623 |
| Metro | tests Metro de SQLite Preview | 8 / 8 |
| SQLite bibliothèque | `test:game-library-sqlite` | 287 / 287 |
| Node | auth, lecteur, sauvegardes 04 / 04 bis / 05D.2A bis | 118 / 118 |
| Statique | `typecheck` application et tests | Réussi |
| Statique | pipeline, autolinking | Réussi |
| Statique | `androidVariants.test.mjs` | 8 / 8 dans `test:sqlite-preview` |
| Supabase local Docker | `test:local-supabase` | Non exécuté : Docker absent |
| Staging distant | sync, Auth, Storage, quotas | Non exécuté : accès projet absent |
| Android physique | — | Hors périmètre, aucune compilation |

Les 623 tests Preview incluent les 21 nouveaux cas. `test:remote-staging` refuse de démarrer sans `ANYCHESS_REMOTE_SYNC_STAGING=1`.

## Qualification multi-appareils, isolation, Storage, incidents, performances

| Domaine | Distant | Local / simulé | Reste à vérifier |
| --- | --- | --- | --- |
| Convergence de trois installations | Non | Déjà couvert en 05D.2A local ; non rejoué ici faute de Docker | Staging réel, comparaison métier serveur et clients |
| Isolation des comptes et Preview/Dev | Non | Verrou d'origine et refus des projets interdits | Parcours Auth hébergés, suppression de compte synthétique |
| Storage réel | Non | SQL de bucket préparé ; sauvegardes segmentées déjà testées sur stockage simulé | Envoi, manifeste, corruption, restauration |
| HTTP 413, 429, 5xx, Retry-After | Non | 413 simulé localement aux cinq limites | Passerelle hébergée, sans saturation volontaire |
| Volumes 100 à 10 000 parties | Non | Non remesuré sur cette VM | Mesures distantes depuis un client en Australie si possible |
| Grande sauvegarde ~257 s | Non | Non remesuré | Décomposition validation / SQLite / hash / compression / réseau |

Localisation de cette VM : Ashburn, Virginie, États-Unis (AWS). Toute mesure future depuis cette VM ne représentera pas le Pixel en Australie, le staging étant à Sydney.

## Quotas et coûts

Aucun quota distant n'a été lu. Aucune campagne volumineuse n'a été lancée. Aucun abonnement, aucune dépense.

Les projections 05D.2A bis restent la référence tant que les mesures Sydney → client ne sont pas faites. Hypothèses inchangées : 100 / 500 / 1 000 / 10 000 actifs ; profils léger, référence, intensif, grand ; rétention 180 jours ; comptes dormants ; deux sauvegardes. Le forfait gratuit ne doit pas être rempli volontairement. Le propriétaire accepte un passage payant lorsque l'usage le justifiera ; ce lot n'enclenche aucun paiement.

Budget expérimental proposé pour Codex, une fois l'accès obtenu : d'abord inventaire et migrations, puis 100 et 1 000 parties, puis 2 000, puis 5 000. 10 000 seulement si la base, le stockage et l'egress restent loin des plafonds Free. Arrêt avant tout dépassement prévisible. Nettoyage limité aux objets synthétiques de la campagne, après copie des mesures.

## Grande sauvegarde

Le coût de 257 s sous charge n'a pas été rejoué. Les contrôles métier restent actifs. Une optimisation structurelle (validateur de coups dédié, cache d'historiques déjà acceptés, fil séparé) reste une proposition de lot distinct, avant qualification physique.

## Anomalies

| Id | Gravité | État |
| --- | --- | --- |
| Accès staging Cursor | Bloquant pour la qualification distante | Ouvert |
| N1 | P2 | Corrigé et testé localement |
| N2 | P2 | Corrigé et testé localement |
| N3 | P3 | Corrigé et testé localement |
| Docker local | Empêche le rejeu 05D.2A ici | Contournement : suites Node |

## Risques résiduels

- Le schéma distant n'est pas installé.
- Storage réel, Auth hébergé et quotas Free restent inconnus.
- Les mesures Node ne qualifient pas Android.
- Un chemin dont la limite de réponse est inférieure à une entité unitaire reste un arrêt explicite.
- `app_id` sépare Preview et Dev ; ce n'est pas une frontière contre le titulaire du compte.

## Suspension et retour arrière

Sur le staging, une fois le schéma installé :

1. Suspension sans perte : `docs/0.1.0/lot05d2a-bis-supabase/anychess_sync_protocol_v2_disable.sql`. Les clients reçoivent `service_disabled` et gardent leur outbox. Réouverture : `update anychess_sync.service set suspended = false`.
2. Coupure des RPC : `docs/0.1.0/lot05c-supabase/anychess_sync_v1_disable.sql` et révocation de `anychess_sync_v1_content`.
3. Retour arrière du protocole 2, puis de 05C, seulement si aucune entité n'existe.
4. Le bucket et `sqlite_cloud_backups` ne se suppriment que s'ils ne contiennent que des objets synthétiques de campagne.

## Obligations pour Codex

Accès requis, hors conversation : MCP ou CLI sur l'organisation `AnyChess-Staging`, projet `ovpjzkkqoecqrrvxpygf` uniquement.

1. Vérifier ref, région, PostgreSQL 17, absence de tables applicatives, RLS automatique, absence de buckets.
2. Exécuter `scripts/lot05d2b/inventory.sql`. En cas d'écart, s'arrêter.
3. Exécuter `scripts/lot05d2b/apply-staging.sh` avec `ANYCHESS_STAGING_PROJECT_REF=ovpjzkkqoecqrrvxpygf` et une URL de base fournie par l'environnement, jamais collée dans Git.
4. Exécuter `scripts/lot05d2b/verify.sql` et comparer au contrat local.
5. Créer uniquement des comptes synthétiques, sans e-mail vers des adresses réelles. Préférer l'API d'administration Auth pour éviter l'envoi de courriel.
6. Fournir au banc la clé publiable de staging, jamais la clé de service, via l'environnement.
7. Lancer `ANYCHESS_REMOTE_SYNC_STAGING=1` et la campagne progressive des sections 8 à 14 de la mission.
8. Ne pas réveiller `ennjmfxmjqkxqmjazqqy`. Ne rien lire ni écrire sur `zqfxnzwtptepulmgpxhb`.

## Contre-audit indépendant

1. Rejouer les tests N1, N2, N3 et les suites 05B à 05D.2A bis.
2. Vérifier que le produit refuse toujours l'origine staging sans le double verrou.
3. Vérifier qu'aucune suite ordinaire n'appelle `*.it.ts` distant.
4. Si Codex a migré le staging, relire `verify.sql` et refaire l'inventaire.
5. Distinguer simulation locale et exécution distante.

## Qualification physique Android restante

Recette consolidée de fin de lot 05, inchangée : mise à jour depuis vc5, migration SQLite, sauvegardes anciennes et segmentées, interruptions, journaux, mémoire Hermes, lecteur pendant sync, grandes bibliothèques, isolation, conflits. Aucune APK dans ce lot.

## Deuxième passe — banc distant

Codex a installé le schéma : migration `20261229123214`, nom `anychess_lot05d2b_staging_sync_v2_backups`. Cette passe ne rejoue pas les cinq scripts et n'appelle pas `apply-staging.sh`. La vérification d'un staging existant est `scripts/lot05d2b/verify-existing.sql`.

Le MCP Cursor ne voit toujours pas `AnyChess-Staging`. Aucune clé publiable ni aucun compte synthétique n'était injecté. **Tests distants réellement exécutés : 0.**

Le banc livré compte 16 scénarios `*.it.ts` : environnement, auth, transport, première synchronisation, différentiel, convergence, isolation, concurrence, incidents, conflits, Storage, restauration, performances, nettoyage, plus le garde de configuration. Le lanceur accepte un groupe ou `all` et écrit `summary.json`. Passation : [`lot05d2b-passation-codex.md`](lot05d2b-passation-codex.md).

Sans clé publiable, le lanceur marque les scénarios `blocked` et sort avec le code 3. Ce n'est pas une qualification distante réussie.

Les droits Storage installés restent SELECT et INSERT. La proposition [`differential-storage-cleanup.sql`](lot05d2b-supabase/differential-storage-cleanup.sql) n'est pas appliquée.

SHA applicatif de cette passe : `da1149510b03795dd73f015398b952761a5f1590`. Validations locales : `test:sqlite-preview` 626 / 626, Metro 8 / 8, bibliothèque SQLite 287 / 287, typecheck, pipeline et autolinking Android. Client de cette VM : Ashburn, Virginie, États-Unis.

## Verdicts

1. **Complétude du banc distant : GO pour le code et le lanceur.** Les scénarios existent. Leur exécution distante reste à faire.
2. **Première synchronisation réelle : NO-GO.** Non exécutée : clé publiable et comptes absents.
3. **Convergence multi-installations : NO-GO.** Non exécutée à distance.
4. **Isolation fonctionnelle : NO-GO.** Non exécutée à distance.
5. **Sauvegardes Storage réelles : NO-GO.** Non exécutées.
6. **Restauration : NO-GO.** Non exécutée à distance.
7. **Résistance aux interruptions : NO-GO distant.** Injections client prêtes, non exercées contre le staging.
8. **Performances distantes : NO-GO.** Aucune mesure.
9. **Passage en contre-audit indépendant : GO pour le banc, les refus du lanceur et la non-régression locale.** Le lot n'est pas terminé.
10. **Activation produit : NO-GO.** `REMOTE_SYNC_ENABLED=false`.

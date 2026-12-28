# Lot 05D.2A bis — Fiabilisation structurelle après contre-audit

Ce rapport décrit le traitement des 14 constats du contre-audit indépendant de la PR #273. Le lot n'est pas clôturé. La synchronisation produit reste désactivée (`REMOTE_SYNC_ENABLED = false`) et aucun projet Supabase distant n'a été contacté.

## Références

| Élément | Valeur |
| --- | --- |
| Branche | `cursor/lot05d2a-local-supabase-32cd` |
| Base | `major-update/0.1.0` |
| Checkpoint | `checkpoint/0.1.0-lot05d1` → `e2dfca1b7082c0e0d0f30346be16ada6fd41e497` |
| SHA audité | `967a52e36e9613900c80ce720635cec40fe8e8e2` |

Modifications applicatives :

| Commit | Contenu |
| --- | --- |
| `d3b8eff91e89efdb364b53a44588909cacb7f970` | Lecture et copie par tranches des sauvegardes, sauvegarde cloud segmentée |
| `1cf17e12ca9545cfbc3ff744879e9a08c472bb81` | Protocole 2, conflits, reprise, réconciliation progressive, maintenance, états, transport, SQL préparatoire, lanceur |
| `94fa60a0c9d360d8b735cf86170734758d329bda` | Tests permanents et benchmarks |
| `20e320f9d7dbe1ffe58a0a9d5a7ddf71e9a6c738` | Compactage de la copie native, réutilisation des contrôles d'historique, projection de coûts |

Le commit suivant contient ce rapport, les mesures brutes de [`lot05d2a-bis-mesures/`](lot05d2a-bis-mesures/) et l'hypothèse de compression retenue dans `scripts/lot05d2a/cost-projection.mjs`. Les mesures ont été prises sur `20e320f9` ou sur `94fa60a0`, qui ne diffèrent que par le code de sauvegarde.

## 1. Matrice des constats

| Id | Gravité | Statut final |
| --- | --- | --- |
| A01 | P1 | Corrigé |
| A02 | P1 | Corrigé |
| A03 | P1 | Corrigé |
| A04 | P1 | Corrigé |
| A05 | P1 | Corrigé, coût de validation à froid à qualifier |
| A06 | P2 | Corrigé |
| A07 | P2 | Projections actualisées |
| A08 | P2 | Corrigé |
| A09 | P2 | Corrigé |
| A10 | P3 | Corrigé |
| A11 | P2 | Corrigé, démarrage à froid complet non rejoué |
| A12 | P2 | Corrigé |
| A13 | P2 | Corrigé |
| A14 | P3 | Corrigé |

Les tests cités se trouvent dans `artifacts/mobile/lib/sqlitePreview/__tests__/`. `Bis*` abrège `sqlitePreviewLot05d2aBis*.test.ts`.

### A01 — Réponses volumineuses (P1)

- **Cause racine.** `push` et `lookup` renvoyaient la version distante complète de chaque conflit, puis `pull` la renvoyait une seconde fois. Aucun budget d'octets ne bornait ces réponses.
- **Avant.** 50 conflits de 1 Mio : réponse `lookup` de 104,9 Mo, 209,7 Mo reçus, pic RSS 456 Mio.
- **Correction.** `push` et `lookup` ne renvoient que des preuves et des références immuables (`VersionRef` : révision, empreinte, séquence, longueur). Le contenu est lu par la nouvelle RPC `content`, en tranches base64 bornées. `pull`, `snapshot` et `content` respectent un budget sérialisé de 1 Mio, échappements et enveloppe compris. Une entité trop grande pour la page est marquée `deferred`. Le client déclare les empreintes qu'il détient déjà (`known`) et réutilise tout contenu local identique. Les tranches partielles sont conservées dans SQLite pour reprendre à l'octet suivant. Le transport lit le flux progressivement et l'interrompt au-delà du budget.
- **Après.** Plus grosse réponse 1,04 Mo, `lookup` 21 Ko, 70,0 Mo reçus, pic RSS 284 Mio. Les 50 versions originales sont retrouvées.
- **Tests.** `BisProtocol` (A01), rejoué sur Supabase local par `localSupabase/replay05d2aBis.it.ts` ; `localSupabase/reliability.it.ts` ; `localSupabase/transport.it.ts` ; `BisTransport` (A14) ; `syncPayloadV2Sql.probe.ts`.
- **Risques résiduels.** Le base64 ajoute un tiers au volume des contenus différés. Plus de requêtes sur un réseau à forte latence. Le flux natif repose sur `expo/fetch`, non exécuté sur Android.

### A02 — Reprise après HTTP 413 (P1)

- **Cause racine.** Seul `push` subdivisait un lot refusé. Un `lookup` refusé était répété à l'identique.
- **Avant.** Après une réponse perdue, un 413 persistant sur `lookup` bloquait chaque cycle.
- **Correction.** `sync/remote/limits.ts` mémorise durablement la taille apprise pour `push`, `lookup`, les pages et `content`. Chaque refus divise la taille par deux. Elle remonte lentement après huit succès et est réessayée au double après un jour. `lookup` n'envoie plus que les références des opérations. Une opération seule refusée est d'abord recherchée par son reçu : si le serveur l'a appliquée, elle est réglée ; sinon elle est isolée en `payload_too_large` et les suivantes continuent. Si un `lookup` unitaire est refusé, le cycle s'arrête et l'opération garde son identité.
- **Après.** Les opérations sont réglées une fois, sans republication.
- **Tests.** `BisProtocol` (A02, 8 cas), rejoué sur Supabase local ; `localSupabase/reliability.it.ts`.
- **Risques résiduels.** Une passerelle qui refuserait toute requête de 64 Kio arrête la synchronisation avec `response_too_large`.

### A03 — Conservation des versions originales (P1)

- **Cause racine.** Le reçu de conflit renvoyait l'état distant courant au moment de la lecture.
- **Avant.** Une modification distante ultérieure remplaçait la version opposée d'un conflit récupéré tardivement.
- **Correction.** Le serveur épingle la version qui a provoqué le conflit (`anychess_sync.versions`) et ne copie son contenu qu'au remplacement, une fois par empreinte (`anychess_sync.blobs`). Côté client, `remote_conflict:` lie la version locale et la version distante originales. `remote_current:` suit séparément l'état distant actuel et signale `absent` quand le tombstone a été compacté. Le descripteur est enregistré avant la lecture du contenu et l'opération reste non réglée jusque-là. `listConflictRecords` revérifie révision et empreinte.
- **Conservation.** Côté serveur, un reçu de conflit non réglé n'expire jamais. Une fois réglé, il suit la rétention de 180 jours. Côté client, les versions restent jusqu'à la résolution du conflit (05E) et traversent les restaurations.
- **Tests.** `BisProtocol` (A03, 6 cas), rejoué sur Supabase local ; `localSupabase/reliability.it.ts`.
- **Risques résiduels.** Les versions épinglées d'une installation définitivement perdue restent sur le serveur et ne comptent pas dans le quota. Une politique d'abandon côté serveur reste à décider.

### A04 — Transactions SQLite bornées et reprenables (P1)

- **Cause racine.** La finalisation de la réconciliation parcourait toute la bibliothèque dans une seule transaction, et chaque page reçue était appliquée d'un bloc.
- **Avant.** 10,8 s de transaction maximale à 10 000 parties, 11,1 s d'attente pour une écriture concurrente.
- **Correction.** La réconciliation avance par phases persistées (`snapshot`, `catchup`, `settle`, `scan`, `vanish`, `orphans`, `finalize`). Chaque tranche valide ses décisions avec sa position de reprise, relit le consentement et l'état courant de chaque entité. Les opérations apparues pendant le parcours sont réexaminées. La progression est liée au compte, à l'application, à l'installation, à l'époque de restauration, à l'espace serveur et à la génération. Les pages reçues sont appliquées par tranches adaptatives ; le curseur n'avance qu'avec la dernière.
- **Après.** Transaction maximale de 50 ms au plus sur toutes les tailles, attente concurrente de 61 ms au plus.
- **Tests.** `BisProgress` (12 cas, dont six arrêts brutaux de processus).
- **Risques résiduels.** La récupération est environ 30 % plus lente de 1 000 à 5 000 parties. Le budget de 20 ms doit être mesuré sur Android.

### A05 — Compatibilité durable des sauvegardes (P1)

- **Cause racine.** Les charges acquittées doublaient presque la base émettrice et la sauvegarde cloud refusait tout fichier de plus de 32 Mio après l'avoir chargé en mémoire.
- **Avant.** 2 000 parties : 44,0 Mo après publication, sauvegarde cloud refusée.
- **Correction.** Archivage des charges acquittées, copie compactée, lecture et écriture par tranches au-delà de 32 Mio, et sauvegarde cloud segmentée et compressée au-delà de cette taille. La déduplication logique tient compte de l'état de synchronisation non résolu et de l'espace distant rattaché.
- **Après.** 2 000 parties : 26,5 Mo. 10 000 parties : 131,8 Mo, stockés en segments vérifiés. Sauvegarde et restauration réussies à 1 000, 2 000, 5 000 et 10 000 parties.
- **Tests.** `BisBackup` (4 cas), `backupVolume.bench.ts`, suites 04 et 05B existantes.
- **Risques résiduels.** La première validation d'une grande bibliothèque rejoue chaque partie (141 s à 10 000 sous Node). Le SHA-256 incrémental Android est en JavaScript. Le stockage Supabase Storage réel n'a pas été exercé.

### A06 — Conservation et purge (P2)

- **Cause racine.** La purge existait sans être appelée et les charges acquittées étaient conservées.
- **Avant.** 80,6 Mo de charges acquittées à 10 000 parties.
- **Correction.** La charge d'une opération acquittée est remplacée par un marqueur dès l'acquittement. Identité, empreinte, révisions et preuve restent au moins 180 jours. `runSyncMaintenance` s'exécute au plus une fois par jour après un cycle réussi, par tranches bornées et reprenables. Elle ne supprime jamais une opération non réglée, un conflit, ni l'acquittement d'une entité encore non résolue. Côté serveur, `compact_slice` traite un nombre borné d'espaces.
- **Après.** 300 Ko de marqueurs à 10 000 parties.
- **Tests.** `BisState` (A06, 6 cas dont 24 mois simulés), `maintenanceVolume.bench.ts`, `localSupabase/reliability.it.ts`.
- **Risques résiduels.** Le fichier SQLite vivant ne rétrécit pas sans `VACUUM`. La planification serveur reste à installer.

### A07 — Capacité et coûts (P2)

- **Cause racine.** L'estimation de 90 utilisateurs confondait comptes actifs et comptes résidents.
- **Correction.** Projections recalculées sur quatre profils et quatre volumes, avec les tarifs officiels relevés le 27 décembre 2026 (section 7).
- **Risques résiduels.** Données synthétiques et hypothèses d'usage non observées.

### A08 — État métier de synchronisation (P2)

- **Cause racine.** `verification: 'complete'` pouvait coexister avec des dépendances ou des opérations non publiées.
- **Correction.** `readSyncStatus` dérive dix états des données persistées. `synced` exige l'absence d'opération ouverte, de conflit, de dépendance, d'erreur, de réconciliation en cours et un consentement réglé. `verification` reste un contrôle technique.
- **Publication abandonnée.** Une dépendance attend indéfiniment. Seule une action explicite (`abandonDependency`) la déclare abandonnée : l'état passe à `intervention`, la version en attente et le dernier contenu cohérent sont conservés. Si la contrepartie arrive plus tard, la publication se termine normalement.
- **Tests.** `BisState` (A08).
- **Risques résiduels.** La reprise manuelle d'une publication abandonnée relève de 05E.

### A09 — Mémoire et rescans (P2)

- **Cause racine.** Relecture de toutes les têtes d'outbox à chaque lot, chargement complet des opérations tentées et des dépendances.
- **Correction.** `OutboxIndex` indexe les têtes une fois par cycle sans garder les charges. `lookup` est construit au fil de l'eau. Les dépendances sont indexées dans SQLite et seules celles liées à la page sont chargées. Le contrôle d'état est réutilisé tant que le curseur et l'empreinte serveur sont inchangés.
- **Après.** Pic de tas à 10 000 parties : 162 → 66 Mio en publication, 113 → 43 Mio en récupération. Tas retenu stable autour de 17 Mio.
- **Tests.** `BisState` (A09).
- **Risques résiduels.** L'index des têtes reste proportionnel au nombre d'opérations ouvertes. Le RSS Node inclut l'import initial et SQLite.

### A10 — Alignement des versions (P3)

- **Cause racine.** Le simulateur et le client admettaient la version 1 opaque alors que le SQL final n'accepte que la version 2.
- **Correction.** `REMOTE_ENTITY_KINDS` n'accepte que la version 2. Le profil historique `LEGACY_05C_ENTITY_KINDS` est choisi explicitement par les tests 05C. `syncPayloadV2Sql.probe.ts` charge les quatre fichiers SQL et vérifie le retrait de `service_role`.
- **Tests.** `BisState` (A10), `localSupabase/reliability.it.ts`, `syncPayloadV2Sql.probe.ts`.
- **Risques résiduels.** Aucune donnée v1 n'existe en production. Une migration de données v1 ne serait pas automatique.

### A11 — Reproductibilité Docker (P2)

- **Cause racine.** Le lanceur supposait un environnement déjà prêt et ne vérifiait ni les images ni le disque.
- **Correction.** Commande `doctor`, contrôle du contexte Docker local, du disque et des dépendances, images épinglées par empreinte (`scripts/lot05d2a/images.lock`) avec repli entre registres, sonde du réseau entre conteneurs, verrou exclusif, nettoyage après un `up` échoué et suppression limitée aux ressources du banc.
- **Tests.** `BisState` (A11), `sqlitePreviewLot05d2aTransport.test.ts`.
- **Risques résiduels.** Le démarrage a été rejoué avec les images officielles intactes déjà en cache. Un démarrage à froid complet n'a pas été refait.

### A12 — Classification des erreurs (P2)

- **Cause racine.** Le renouvellement de session renvoyait un booléen et des causes métier étaient déduites de codes génériques.
- **Correction.** `SupabaseCloudAuth.renewSession()` renvoie une issue typée. `SyncTransportError.reason` distingue les causes. Seuls les codes explicites `anychess_sync:<code>` désignent une cause métier. Nouveaux codes `account_deleted`, `service_disabled`, `forbidden`, `response_too_large`.
- **Tests.** `BisTransport` (A12), `localSupabase/reliability.it.ts`, `localSupabase/contract.it.ts`, `localSupabase/transport.it.ts`.
- **Risques résiduels.** Un 403 générique reste classé `forbidden`.

### A13 — Retry-After (P2)

- **Cause racine.** Le délai conseillé plafonnait la valeur demandée par le serveur.
- **Correction.** `syncRetryDelayMs` retient le maximum du délai serveur et du délai local, avec une dispersion uniquement vers le haut (10 % au plus). Secondes et dates HTTP sont acceptées, les valeurs invalides ignorées. L'échéance est persistée et un cycle lancé avant elle ne contacte pas le serveur.
- **Tests.** `BisTransport` (A13), `localSupabase/reliability.it.ts`.
- **Risques résiduels.** Un changement d'horloge de l'appareil décale l'échéance.

### A14 — Télémétrie et mesures (P3)

- **Cause racine.** Les octets d'une réponse interrompue étaient ignorés et une exception du collecteur pouvait perturber l'échange.
- **Correction.** Chaque échange rapporte octets envoyés, reçus, traités, issue (`complete`, `partial`, `failed`, `too_large`, `decode_error`) et temps de décodage. La session mesure validation, attente et durée des transactions, et contenu réutilisé. Les collecteurs sont isolés.
- **Tests.** `BisTransport` (A14), `BisState` (A09).
- **Risques résiduels.** Ces volumes sont des corps applicatifs décompressés. La facturation réelle dépend de la compression, des en-têtes, de TLS et des autres services.

## 2. Décisions architecturales

- **Protocole 2.** Les références remplacent les contenus dans les résultats. Le protocole 1 est refusé (`unsupported_protocol`).
- **Budget de 1 Mio.** Une réponse de 1 Mio occupe quelques mégaoctets une fois décodée en chaîne UTF-16 et en objets. C'est compatible avec un appareil Android modeste tout en gardant environ 100 parties par page. Le client peut descendre jusqu'à 64 Kio.
- **Résultats limités à 256 Kio.** 50 références tiennent largement dans cette enveloppe.
- **Contenu en base64.** La taille est prévisible quel que soit le contenu, et une tranche peut couper un caractère UTF-8.
- **État technique dans `sync_meta`.** Le schéma SQLite 2 est inchangé. Les nouveaux enregistrements utilisent des clés préfixées définies dans `sync/technical.ts`.
- **Session découpée.** `session.ts` ordonne les étapes. Les responsabilités sont dans `store`, `applier`, `receipts`, `content`, `conflicts`, `dependencies`, `outboxIndex`, `progress`, `reconcile`, `limits`, `status` et `metrics`.

## 3. Protocole et SQL préparatoire

| Élément | Valeur |
| --- | --- |
| Protocole | 2 |
| Charge utile | 2 (format canonique de bibliothèque) |
| RPC | Les six existantes et `anychess_sync_v1_content` |
| `push` / `lookup` | 256 Kio de réponse |
| `pull` / `snapshot` / `content` | 64 Kio à 1 Mio, `maxBytes` |
| Requête `push` | 50 opérations, 2 Mio de charges, 3 Mio sérialisés |

Fichiers locaux non appliqués dans `docs/0.1.0/lot05d2a-bis-supabase/` :

- `anychess_sync_protocol_v2.sql` : tables `service`, `versions`, `blobs` avec RLS, fonctions de taille, `content`, `lookup` par référence, pages bornées, `account_deleted`, `compact` et `compact_slice`.
- `anychess_sync_protocol_v2_disable.sql` : suspension explicite du service.
- `anychess_sync_protocol_v2_rollback.sql` : retrait de la façade `content` avant le retour arrière 05C.

Ordre d'installation : `lot05c-supabase/anychess_sync_v1.sql`, `lot05d1-supabase/anychess_sync_payload_v2.sql`, `lot05d2a-supabase/anychess_sync_hardening.sql`, `lot05d2a-bis-supabase/anychess_sync_protocol_v2.sql`.

## 4. Transactions progressives

Une tranche s'arrête à 64 lignes, 512 Kio ou 20 ms. Entre deux tranches, la main est rendue aux opérations locales. Les tranches d'application des pages s'ajustent à la durée observée.

Le compromis est un débit un peu plus faible sur les bibliothèques moyennes en échange d'une attente bornée pour l'interface. À 10 000 parties, la suppression des rescans compense ce coût. Aucun délai d'attente SQLite n'a été augmenté.

## 5. Sauvegardes

### Données conservées

La sauvegarde reste une copie SQLite complète. Elle contient les données métier, les identifiants, les révisions, les opérations en attente ou incertaines, les conflits et leurs versions, les tombstones, les preuves d'acquittement, la continuité distante et les dépendances. Les progressions interrompues sont abandonnées à la restauration et reconstruites.

Données redondantes ou reconstructibles : charges acquittées (archivées), tranches de contenu sans conflit associé, progression de réconciliation, limites apprises, dernier état.

### Options comparées

| Option | Appréciation |
| --- | --- |
| Sauvegarde logique dédiée | Nouveau format et nouvelle validation ; écarte les garanties 04 bis et 05B |
| Copie SQLite compactée | Retenue : supprime les pages libres |
| Exclusion de données reconstructibles | Limitée aux charges acquittées, pour ne rien perdre d'utile |
| Compression sans perte | Retenue par segment, seulement si elle réduit la taille |
| Sauvegarde segmentée | Retenue au-delà de 32 Mio |
| Relèvement du plafond | Écarté seul : ne borne ni mémoire ni transfert |

### Format segmenté

Jusqu'à 32 Mio, le format historique est inchangé. Au-delà, l'objet principal est un manifeste JSON `anychess-sqlite-segments` version 1. Les segments de 4 Mio sont des objets immuables nommés par leur empreinte sous `{uid}/{app}/segments/`. Chaque segment est vérifié après envoi et à la lecture, puis l'empreinte du fichier reconstitué est contrôlée. Un envoi interrompu réutilise les segments déjà présents. Le manifeste n'est publié qu'après tous les segments. Aucune migration serveur n'est nécessaire.

`inventory.syncDigest` distingue deux copies au contenu métier identique mais à l'état de synchronisation différent. Sans cela, une sauvegarde prise après la première synchronisation pouvait être confondue avec une sauvegarde antérieure dépourvue de continuité distante.

Sur Android, la copie produite par la sauvegarde en ligne est compactée si plus de 10 % de ses pages sont libres. Les contrôles d'historique déjà réussis dans le même processus sont réutilisés pour des entrées strictement identiques.

### Mesures

`backupVolume.bench.ts`, simulateur et stockage de substitution sur disque. Pour les sauvegardes segmentées : taille du fichier → taille stockée.

| État | 1 000 | 2 000 | 5 000 | 10 000 |
| --- | --- | --- | --- | --- |
| Avant synchronisation | 12,3 Mo · 13,9 s | 24,3 Mo · 26,9 s | 60,5 Mo → 9,0 Mo · 71,4 s | 120,7 Mo → 18,0 Mo · 141,3 s |
| Après première publication | 13,4 Mo · 481 ms | 26,5 Mo · 1,1 s | 66,0 Mo → 10,2 Mo · 8,8 s | 131,8 Mo → 20,3 Mo · 17,6 s |
| Après modifications répétées | 13,5 Mo · 498 ms | 26,7 Mo · 1,2 s | 66,5 Mo → 10,3 Mo · 8,7 s | 132,7 Mo → 20,5 Mo · 17,5 s |
| Opération `in_flight` | 13,5 Mo · 580 ms | 26,8 Mo · 1,0 s | 66,5 Mo → 10,3 Mo · 8,8 s | 132,8 Mo → 20,5 Mo · 17,5 s |
| Opération `retry` | 13,5 Mo · 521 ms | 26,8 Mo · 1,0 s | 66,5 Mo → 10,3 Mo · 8,7 s | 132,8 Mo → 20,5 Mo · 17,4 s |
| Opération `pending` | 13,5 Mo · 503 ms | 26,8 Mo · 955 ms | 66,5 Mo → 10,3 Mo · 8,7 s | 132,8 Mo → 20,5 Mo · 17,6 s |
| Conflit non résolu | 13,5 Mo · 559 ms | 26,8 Mo · 1,1 s | 66,5 Mo → 10,3 Mo · 8,7 s | 132,8 Mo → 20,6 Mo · 18,6 s |
| Après interruption | 13,5 Mo · 503 ms | 26,8 Mo · 1,1 s | 66,5 Mo → 10,3 Mo · 8,8 s | 132,8 Mo → 20,6 Mo · 19,1 s |
| Restauration cloud | 1,3 s | 2,7 s | 6,6 s | 17,9 s |
| Restauration locale | 1,2 s | 2,9 s | 6,2 s | 18,3 s |
| RSS maximal du processus (Mio) | 328 | 477 | 634 | 985 |

La première ligne inclut la validation à froid de chaque partie. Les suivantes profitent de la réutilisation des contrôles. Les quatre volumes ont été exécutés en parallèle. Le RSS inclut le simulateur serveur et deux bibliothèques. Après chaque restauration, la synchronisation reprend en mode `restore` sans nouvelle publication.

## 6. Performances

`localSupabase/compare.bench.ts` exécuté sur le SHA audité puis sur le code corrigé, même machine, Supabase local. Chaque cellule : avant → après.

| Mesure | 100 | 1 000 | 2 000 | 5 000 | 10 000 |
| --- | --- | --- | --- | --- | --- |
| Publication | 699 ms → 707 ms | 5,5 s → 5,8 s | 11,1 s → 11,7 s | 30,3 s → 30,5 s | 76,6 s → 63,1 s |
| Récupération | 275 ms → 377 ms | 2,2 s → 3,0 s | 4,5 s → 5,9 s | 11,2 s → 14,9 s | 37,6 s → 28,6 s |
| Cycle sans modification | 10 ms → 12 ms | 26 ms → 18 ms | 30 ms → 25 ms | 56 ms → 42 ms | 122 ms → 73 ms |
| Transaction max. publication | 106 ms → 30 ms | 882 ms → 31 ms | 1,8 s → 29 ms | 4,9 s → 38 ms | 10,8 s → 38 ms |
| Transaction max. récupération | 164 ms → 31 ms | 277 ms → 31 ms | 484 ms → 50 ms | 1,1 s → 36 ms | 3,6 s → 32 ms |
| Attente d'écriture concurrente publication | 72 ms → 19 ms | 905 ms → 30 ms | 1,8 s → 33 ms | 5,1 s → 44 ms | 11,1 s → 61 ms |
| Attente d'écriture concurrente récupération | 127 ms → 16 ms | 252 ms → 20 ms | 510 ms → 30 ms | 1,3 s → 27 ms | 3,9 s → 23 ms |
| Pic de tas publication (Mio) | 34 → 34 | 69 → 46 | 85 → 58 | 83 → 84 | 162 → 66 |
| Pic de tas récupération (Mio) | 33 → 34 | 41 → 40 | 58 → 42 | 83 → 41 | 113 → 43 |
| Pic RSS publication (Mio) | 198 → 194 | 240 → 227 | 265 → 274 | 536 → 508 | 801 → 801 |
| Tas retenu après 5 cycles (Mio) | 19,9 → 20,3 | 15,8 → 20,7 | 15,8 → 16,4 | 16,4 → 17,1 | 16,7 → 17,3 |
| Plus grosse réponse | 890,8 Ko → 890,8 Ko | 1,8 Mo → 1,0 Mo | 1,8 Mo → 1,0 Mo | 1,8 Mo → 1,0 Mo | 1,8 Mo → 1,0 Mo |
| Reprise après envoi perdu | 369,7 Ko → 195,0 Ko | 1,4 Mo → 926,7 Ko | 2,3 Mo → 1,8 Mo | 5,0 Mo → 4,6 Mo | 9,6 Mo → 9,2 Mo |
| Reprise après lecture perdue | 184,2 Ko → 184,2 Ko | 888,7 Ko → 888,7 Ko | 1,8 Mo → 1,8 Mo | 4,5 Mo → 4,5 Mo | 8,9 Mo → 8,9 Mo |
| Requêtes publication | 10 → 10 | 32 → 32 | 57 → 57 | 132 → 132 | 257 → 257 |
| Requêtes récupération | 5 → 5 | 11 → 14 | 17 → 24 | 36 → 54 | 67 → 104 |
| SQLite émetteur | 2,4 Mo → 2,4 Mo | 22,4 Mo → 22,1 Mo | 44,5 Mo → 44,1 Mo | 110,9 Mo → 110,2 Mo | 221,6 Mo → 220,3 Mo |
| SQLite récepteur | 1,4 Mo → 1,5 Mo | 12,6 Mo → 12,7 Mo | 25,0 Mo → 25,2 Mo | 62,2 Mo → 62,8 Mo | 124,2 Mo → 125,4 Mo |
| Sauvegarde émetteur | 2,4 Mo → 1,5 Mo | 22,1 Mo → 13,4 Mo | 44,0 Mo → 26,5 Mo | 109,6 Mo → 65,8 Mo | 219,0 Mo → 131,4 Mo |
| Charges acquittées | 802,0 Ko → 3,2 Ko | 8,1 Mo → 30,2 Ko | 16,1 Mo → 60,2 Ko | 40,3 Mo → 150,2 Ko | 80,6 Mo → 300,2 Ko |
| PostgreSQL total | 860,2 Ko → 942,1 Ko | 4,9 Mo → 5,0 Mo | 9,4 Mo → 9,4 Mo | 22,7 Mo → 22,8 Mo | 44,9 Mo → 45,0 Mo |
| dont index | 229,4 Ko → 286,7 Ko | 679,9 Ko → 745,5 Ko | 1,2 Mo → 1,2 Mo | 2,6 Mo → 2,6 Mo | 5,0 Mo → 5,0 Mo |
| Conflits stockés (50) | 799,9 Ko → 799,9 Ko | 799,9 Ko → 799,9 Ko | 799,9 Ko → 799,9 Ko | 799,9 Ko → 799,9 Ko | 799,9 Ko → 799,9 Ko |
| Réseau des conflits | 439,5 Ko → 439,5 Ko | 439,6 Ko → 439,6 Ko | 439,6 Ko → 439,6 Ko | 439,6 Ko → 439,6 Ko | 439,6 Ko → 439,6 Ko |

L'attente concurrente est le retard maximal d'une écriture locale demandée toutes les 50 ms sur la connexion partagée. La reprise après envoi perdu inclut l'envoi des opérations restantes. La mesure de référence à 10 000 parties a été prise pendant d'autres tests ; le rapport 05D.2A indiquait 68,6 s et 19,8 s.

### 50 conflits volumineux

| Mesure | Avant | Après |
| --- | --- | --- |
| Requête initiale | 21 526 o | 21 526 o |
| Réponse `lookup` | 104,9 Mo | 21,0 Ko |
| Plus grosse réponse | 104,9 Mo | 1,04 Mo |
| Total reçu | 209,7 Mo | 70,0 Mo |
| Requêtes | 52 | 70 |
| Durée de reprise | 6,5 s | 5,2 s |
| Pic RSS | 456 Mio | 284 Mio |
| Pic de tas | 190 Mio | 102 Mio |

### Maintenance

| Parties | État | Fichier | Pages libres | Copie compactée | Charges acquittées |
| --- | --- | --- | --- | --- | --- |
| 1 000 | Avant | 22,4 Mo | 8 Ko | 22,1 Mo | 8,1 Mo |
| 1 000 | Après archivage | 22,4 Mo | 6,2 Mo | 13,3 Mo | 30 Ko |
| 1 000 | Après expiration | 22,4 Mo | 9,8 Mo | 12,5 Mo | 0 |
| 10 000 | Avant | 221,8 Mo | 8 Ko | 219,3 Mo | 80,6 Mo |
| 10 000 | Après archivage | 221,8 Mo | 61,4 Mo | 131,2 Mo | 300 Ko |
| 10 000 | Après expiration | 221,8 Mo | 97,7 Mo | 123,0 Mo | 0 |

Tranche de maintenance la plus longue : 37 ms. L'espace libéré est réutilisé par SQLite mais n'est rendu au système qu'après compactage.

### Benchmarks historiques

| Parties | Publication Supabase local | Récupération | Transaction max. | Publication simulateur | Récupération simulateur |
| --- | --- | --- | --- | --- | --- |
| 100 | 696 ms | 361 ms | 31 ms | 335 ms | 290 ms |
| 1 000 | 5,9 s | 3,1 s | 33 ms | 2,7 s | 2,6 s |
| 2 000 | 11,8 s | 6,0 s | 35 ms | 5,7 s | 5,5 s |
| 5 000 | 37,4 s | 15,0 s | 34 ms | 15,8 s | 14,2 s |
| 10 000 | 63,8 s | 28,7 s | 44 ms | 34,8 s | 31,4 s |

## 7. Capacité et coûts

**Mesures.** 4 044 o PostgreSQL par partie index compris, 11,2 % d'index, 348 o par reçu, 8 926 o transférés par partie, 13 141 o de sauvegarde compactée par partie.

**Hypothèses.** Inscrits = 2 × actifs ; comptes résidents = 1,25 × actifs, donc 0,25 compte dormant par actif. Six mois de reçus. Marge de 25 % sur la base. Deux sauvegardes conservées par compte résident. Compression des sauvegardes segmentées estimée à un tiers, plus prudente que la mesure synthétique.

| Profil | Parties | Contenu | Appareils | Écritures/mois | Récupérations complètes/mois | Conflits |
| --- | --- | --- | --- | --- | --- | --- |
| Léger | 100 | 1 | 2 | 35 | 0,1 | 1 % |
| Référence | 1 040 | 1 | 2 | 82 | 0,1 | 1 % |
| Intensif | 5 000 | 1,7 | 3 | 280 | 0,2 | 3 % |
| Grand | 10 000 | 1 | 2 | 530 | 0,1 | 1 % |

**Tarifs** relevés sur supabase.com/pricing le 27 décembre 2026 : Pro 25 USD/mois, 8 Go de disque puis 0,125 USD/Go, 250 Go d'egress puis 0,09 USD/Go, 100 Go de fichiers puis 0,0213 USD/Go, crédit compute de 10 USD. Compute : Micro 10, Small 15, Medium 60, Large 110, XL 210, 2XL 410 USD. Le palier de compute est une hypothèse fondée sur la taille de la base et doit être confirmé par un test de charge.

| Profil | Actifs | Base Go | dont index | dont reçus | dont conflits | Egress Go/mois | Sauvegardes Go | Compute | USD/mois | Plancher USD |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Léger | 100 | 0,085 | 0,010 | 0,009 | 0,001 | 0,046 | 0,33 | Micro | 25 | 25 |
| Léger | 500 | 0,38 | 0,042 | 0,046 | 0,006 | 0,23 | 1,64 | Micro | 25 | 25 |
| Léger | 1 000 | 0,75 | 0,084 | 0,091 | 0,011 | 0,46 | 3,29 | Micro | 25 | 25 |
| Léger | 10 000 | 7,36 | 0,82 | 0,91 | 0,11 | 4,55 | 32,9 | Small | 30 | 25 |
| Référence | 100 | 0,69 | 0,078 | 0,021 | 0,003 | 0,17 | 3,42 | Micro | 25 | 25 |
| Référence | 500 | 3,42 | 0,38 | 0,11 | 0,013 | 0,87 | 17,1 | Small | 30 | 25 |
| Référence | 1 000 | 6,82 | 0,76 | 0,21 | 0,026 | 1,74 | 34,2 | Small | 30 | 25 |
| Référence | 10 000 | 68,1 | 7,63 | 2,14 | 0,26 | 17,4 | 341,7 | Large | 138 | 38 |
| Intensif | 100 | 5,50 | 0,62 | 0,073 | 0,045 | 2,40 | 9,31 | Small | 30 | 25 |
| Intensif | 500 | 27,5 | 3,08 | 0,36 | 0,22 | 12,0 | 46,5 | Medium | 77 | 27 |
| Intensif | 1 000 | 54,9 | 6,15 | 0,73 | 0,45 | 24,0 | 93,1 | Large | 131 | 31 |
| Intensif | 10 000 | 548,9 | 61,5 | 7,31 | 4,46 | 240,0 | 930,8 | 2XL | 510 | 110 |
| Grand | 100 | 6,49 | 0,73 | 0,14 | 0,017 | 1,39 | 10,9 | Small | 30 | 25 |
| Grand | 500 | 32,4 | 3,63 | 0,69 | 0,084 | 6,97 | 54,8 | Large | 128 | 28 |
| Grand | 1 000 | 64,8 | 7,25 | 1,38 | 0,17 | 13,9 | 109,5 | Large | 132 | 32 |
| Grand | 10 000 | 647,4 | 72,5 | 13,8 | 1,69 | 139,4 | 1 095,0 | 2XL | 526 | 126 |

Le plancher ne compte que Pro et les dépassements. Le forfait gratuit (500 Mo de base, 1 Go de fichiers) ne couvre que le profil léger à 100 actifs. Les sauvegardes de moins de 32 Mio ne sont pas compressées, ce qui explique le volume du profil de référence. Calcul : `scripts/lot05d2a/cost-projection.mjs`.

## 8. Validation

| Environnement | Suite | Résultat |
| --- | --- | --- |
| Supabase local | Intégration complète : 102 tests 05D.2A, 7 nouveaux, 19 rejoués de `BisProtocol` | 128 / 128 |
| Supabase local | `restore.it.ts` rejoué après le dernier commit applicatif | 12 / 12 |
| PostgreSQL embarqué (PGlite 0.6.4) | `syncSqlParity.probe.ts` | 59 étapes identiques |
| PostgreSQL embarqué (PGlite 0.6.4) | `syncPayloadV2Sql.probe.ts` | 38 cas identiques et parité du protocole 2 |
| Simulateur et SQLite Node | 05B | 81 / 81 |
| Simulateur et SQLite Node | 05C | 83 / 83 |
| Simulateur et SQLite Node | 05D.1 | 47 / 47 |
| Simulateur et SQLite Node | 05D.2A hors ligne | 5 / 5 |
| Simulateur et SQLite Node | 05D.2A bis | 67 / 67 |
| SQLite Node | `test:sqlite-preview`, sauvegardes locales et cloud comprises | 542 / 542 |
| Metro | Tests Metro de SQLite Preview | 8 / 8 |
| SQLite Node | `test:game-library-sqlite` | 287 / 287 |
| Node | Authentification, lecteur, annotations, bibliothèque, fichiers, stockage | 449 / 449 |
| Statique | `typecheck` application et tests | Réussi |
| Statique | `check:android-pipeline`, `check:android-autolinking` | Réussis |
| Statique | Variantes Android | 21 / 21 |

### Tests existants modifiés

| Test | Modification | Justification |
| --- | --- | --- |
| Littéraux `protocol` | 1 → 2, et le cas non supporté utilise 1 | Nouveau protocole |
| 05C | Profil `LEGACY_05C_ENTITY_KINDS` explicite | Le contrat final refuse la version 1 |
| 05C renvoi | Vérifie l'opération réellement renvoyée | La charge acquittée est archivée |
| 05C Retry-After | 60 000 → 300 000 ms | Correction A13 |
| 05C RPC | Recherche aussi dans le SQL du protocole 2 | Nouvelle RPC |
| 05D.1, benchmark, rejeu | Ajout de `content` aux enveloppes | Nouvelle RPC |
| Transport 05D.2A | `account_deleted` explicite, 23503 générique → `invalid_request` | Correction A12 |
| `contract.it.ts` | `account_deleted`, `service_disabled`, retour arrière du protocole 2, cas de parité ajoutés | Corrections A01, A12 |
| `isolation.it.ts` | Opération capturée avant acquittement, `content` et nouvelles tables contrôlées | Archivage des acquittements |
| `transport.it.ts` | Sept RPC, `forbidden`, charge archivée, contenu différé, page d'une entité de 700 Ko | Protocole 2 |
| `syncSqlParity.probe.ts`, `syncPayloadV2Sql.probe.ts` | Chargement du SQL du protocole 2 et contrôles ajoutés | Alignement A10 |

### Non exécuté

- Supabase distant et Supabase Storage réel : hors périmètre ; Storage est désactivé sur la pile locale.
- Android, Hermes, expo-sqlite : aucune compilation autorisée.
- Démarrage Docker à froid avec cache d'images vide.
- Réseau réel, limitation de débit hébergée, charge multi-comptes.

## 9. Reproduction

```sh
scripts/lot05d2a/local-supabase.sh doctor
scripts/lot05d2a/local-supabase.sh test
scripts/lot05d2a/local-supabase.sh up
cd artifacts/mobile
export ANYCHESS_LOCAL_SUPABASE_ENV=/tmp/anychess-lot05d2a/stack.json
N="node --expose-gc --experimental-strip-types --import ./scripts/register-tsx-loader.mjs"
$N lib/sqlitePreview/__tests__/localSupabase/largeConflicts.bench.ts
$N lib/sqlitePreview/__tests__/localSupabase/compare.bench.ts 1000
$N lib/sqlitePreview/__tests__/backupVolume.bench.ts 1000
$N lib/sqlitePreview/__tests__/maintenanceVolume.bench.ts 1000
cd ../.. && scripts/lot05d2a/local-supabase.sh down
```

Images : `postgres:17.12.0.012`, `gotrue:v2.200.0`, `postgrest:v16.8`, `kong:2.8.1`, empreintes dans `scripts/lot05d2a/images.lock`. Prévoir 8 Gio libres sans cache, 2 Gio avec, et trois fois plus avec le pilote `vfs`.

Adaptation propre à cette machine : une politique `iptables-legacy` FORWARD DROP bloquait les ponts Docker. Une seule règle limitée au trafic interne du pont du banc a été ajoutée à la main : `iptables-legacy -I DOCKER-USER -i br-anychess -o br-anychess -j ACCEPT`. Le lanceur ne modifie jamais le pare-feu.

## 10. Qualification Android

1. Mesurer la durée des tranches et l'attente des écritures avec expo-sqlite.
2. Vérifier la lecture en flux avec `expo/fetch` et la mémoire d'une réponse de 1 Mio.
3. Mesurer le SHA-256 incrémental JavaScript sous Hermes sur une grande sauvegarde ; prévoir un module natif s'il est trop lent.
4. Vérifier `FileHandle` pour la lecture et l'ajout par tranches.
5. Mesurer la compression pako et la validation à froid des sauvegardes.
6. Vérifier le compactage de la copie native.

## 11. Points pour le prochain contre-audit

1. Rejouer `scripts/lot05d2a/local-supabase.sh test` et `largeConflicts.bench.ts`.
2. Examiner la cohérence des budgets entre client, simulateur et SQL.
3. Examiner la reprise des pages appliquées par tranches et des phases de réconciliation.
4. Examiner la conservation des versions de conflit et leur passage par la restauration.
5. Examiner le format segmenté, sa compatibilité avec les anciennes sauvegardes et `syncDigest`.
6. Examiner l'archivage des acquittements et la maintenance.
7. Évaluer le coût de la validation à froid des grandes sauvegardes.

## 12. Verdicts

1. **Fiabilisation 05D.2A bis : réalisée, en attente de contre-audit.** Les 14 constats sont traités.
2. **Récupération des acquittements et conflits : GO.** Réponses bornées, versions originales conservées.
3. **Transactions progressives : GO sous Node.** À confirmer sur Android.
4. **Compatibilité des sauvegardes : GO sous Node, avec réserve.** Fonctionnelle jusqu'à 10 000 parties ; le coût de validation à froid et le hachage Android restent à qualifier.
5. **Maîtrise de la mémoire et des volumes : GO sous Node.**
6. **Passage en contre-audit indépendant : GO.**
7. **Fusion future de la PR #273 : en attente** du contre-audit et de l'autorisation explicite.
8. **Démarrage futur du lot 05D.2B : en attente** de la clôture de 05D.2A et d'une autorisation explicite.
9. **Activation produit : NO-GO.** Il manque la qualification distante et Android, la résolution des conflits (05E) et la recette consolidée.

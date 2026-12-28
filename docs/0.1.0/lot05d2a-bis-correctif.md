# Lot 05D.2A bis — Passe corrective après le deuxième contre-audit

## Références

| Élément | Valeur |
| --- | --- |
| Branche | `cursor/lot05d2a-local-supabase-32cd` (PR #273, brouillon) |
| Base | `major-update/0.1.0` |
| SHA audité | `de1a21e16ab5400570ae39dd2ea388b37308511e` |
| Checkpoint | `checkpoint/0.1.0-lot05d1` = `e2dfca1b7082c0e0d0f30346be16ada6fd41e497` |
| SHA applicatif validé | `3dc6e3b4ff68cb7279c0de03d45e22963bb39b23` |

Le rapport du deuxième contre-audit et ses annexes n'étaient pas joints. Les corrections s'appuient sur la description détaillée de la mission, dont la fin a été tronquée à 20 000 caractères après « Les seules modifications Git distantes ». La règle de la passe précédente a été conservée : commits sur cette branche et mise à jour de la description de la PR.

Commits : `b72b69ef` B01, `7fb462eb` B02, `d2671956` B10, `6b80b705` tests mémoire, `df9c8be7` P2, `3dc6e3b4` lecture bornée des tables. Les mesures brutes sont dans `docs/0.1.0/lot05d2a-bis-correctif-mesures/`.

## B01 — Pagination des références connues

**Cause.** Dans `anychess_sync.pull` et `anychess_sync.snapshot`, la branche `held` ajoutait la référence sans contrôler le budget.

**Correction.** Les deux fonctions choisissent d'abord la représentation effective, puis appliquent le même contrôle de capacité à toutes les formes. Une page pleine s'arrête avant l'élément suivant. Le premier élément est différé s'il est trop grand en ligne. Si même sa référence ne tient pas, le serveur renvoie `response_too_large`. La taille réelle du JSONB produit est aussi comparée au budget. Le simulateur suit exactement ces règles. Le client vérifie en plus que l'en-tête réel de chaque entité et l'enveloppe tiennent dans leurs réserves. Si une page dépasse malgré tout le contrat, elle reste refusée et le client réduit le nombre de lignes demandé.

| 200 références connues, budget 64 Kio | Avant | Après |
| --- | --- | --- |
| PostgreSQL pull | 200 lignes, contrat 109 056 octets, refus `page_bytes` | 117 lignes, contrat 65 491, acceptée |
| PostgreSQL snapshot | 200 lignes, contrat 109 056, refus `page_bytes` | 117 lignes, contrat 65 498, acceptée |
| Simulateur | 117 lignes, acceptée | Identique |

Tests : `sqlitePreviewLot05d2aBisPaging.test.ts`, rejoué sur Supabase local par `localSupabase/replay05d2aBisCorrective.it.ts`, qui interroge aussi PostgreSQL directement.

## B02 — HTTP 413 sur le corps de requête

**Cause.** Le tableau `items` de `content` était construit une fois et seul le budget de réponse diminuait. Les indications `known` étaient toujours envoyées en entier.

**Correction.** Chaque limite est apprise et persistée séparément :

| Limite | Clé | Plancher |
| --- | --- | --- |
| Octets de requête | `contentRequest`, `pageRequest` | au moins une référence |
| Octets de réponse | `content`, `page` | 64 Kio |
| Nombre de références | `contentItems`, `lookup`, `push` | 1 |
| Fragment de contenu | `fragment` (champ facultatif `fragmentBytes`) | 1 Kio |
| Lignes par page | `pageRows` | 1 |
| Indications `known` | `known` | 0 |

La requête est reconstruite à chaque tentative à partir des limites courantes. Un HTTP 413 ambigu réduit à la fois le corps de requête et le budget de réponse. Un dépassement de réponse identifié ne réduit que la réponse, puis le fragment ou le nombre de lignes. Chaque tentative diminue strictement un paramètre utilisé, et une lecture accepte au plus 24 tentatives. Les offsets et fragments déjà reçus sont conservés.

Si une référence de conflit isolée ne peut pas être demandée, son descripteur reste stocké, les autres conflits et les opérations indépendantes continuent, et le cycle se termine par `response_too_large`. L'opération concernée n'est pas republiée. Une page dont un contenu isolé ne peut pas être lu s'arrête avec la même erreur, le curseur restant en place.

| 24 conflits, requêtes `content` > 2 100 octets refusées | Avant | Après |
| --- | --- | --- |
| Requêtes | 4 041 → 4 039 octets, 24 références | 4 041 octets / 24 réf. → 1 960 octets / 11 réf. |
| Cycles | 3 échecs `response_too_large` | 3 réussites |
| Versions conservées | 0 | 48 |
| Envois métier | 1 | 1 |

Tests : `sqlitePreviewLot05d2aBisRequestSize.test.ts`, avec un vrai serveur HTTP local qui refuse selon les octets reçus. Rejoué sur Supabase local.

## B10 — Journal de rapprochement

### Choix

| Option | Avantages | Limites |
| --- | --- | --- |
| A. SQLite auxiliaire | Index natif | Seconde connexion, fichiers WAL, intégrité globale du fichier, `openDatabase` refuse de créer un fichier |
| **B. Blocs immuables et manifeste** | Vérification par bloc, réutilise `BackupFs` et la publication scellée existante, aucun échappement imbriqué | Index d'identifiants à maintenir |
| C. Copie complète de la base source | Simple | Double l'espace disque de toute la bibliothèque |

L'option B est retenue.

### Format

- `sync-reconcile.journal.json` devient un manifeste version 2, scellé comme avant. Il contient l'identité, l'empreinte source, l'en-tête de l'état et, par section, le nombre de lignes et les pages d'index.
- `sync-reconcile.blocks/<id>/` contient les blocs. Un bloc est un en-tête JSON d'une ligne suivi des charges brutes. Il vise 1 Mio de caractères et 500 lignes ; une charge plus grande occupe seule son bloc.
- Chaque bloc porte l'identifiant du journal, sa section et son rang. Sa longueur et son SHA-256 figurent dans une page d'index, elle-même vérifiée par le manifeste.
- Un index trié des `op_id` permet de savoir si une opération restaurée existe localement.
- Le marqueur d'obligation `${activeDb}.sync-required` garde son format.

### Déroulement

1. Capture : les tables sont lues par pages dimensionnées d'après la longueur des lignes. Chaque bloc est écrit, synchronisé et relu. L'empreinte source est calculée en flux pendant la même lecture. Le manifeste puis l'obligation sont publiés ensuite. En cas d'échec avant publication, les blocs sont supprimés.
2. Reprise : identité du journal, de l'obligation et de la base. Si le fichier actif est identique octet pour octet à la source, sans WAL ni journal SQLite, la base n'a pas été permutée et le journal est abandonné sans lire les blocs. Sinon l'empreinte est recalculée en flux.
3. Rapprochement : tous les blocs sont vérifiés avant la première écriture. Les phases (conflits, métadonnées, opérations restaurées, fusion, compteurs, tombstones, rétention, vérification) avancent par tranches d'environ 2 Mio, 1 000 lignes ou 100 ms. La progression `restore_progress` est validée dans la même transaction que les lignes qu'elle décrit.
4. Fin : la présence de chaque opération et de chaque version de conflit est vérifiée, puis l'identité, l'époque, le compteur et le périmètre. Le marqueur `restore_reconciled` remplace la progression dans la dernière transaction. Le journal, l'obligation et enfin les blocs sont supprimés.

Les blocs ne sont libérés que lorsque ni journal ni obligation n'existent. L'API en mémoire `captureSyncStateBeforeRestore` / `reconcileSyncStateAfterRestore` utilise le même moteur dans une seule transaction et reste réservée aux tests.

### Journaux historiques

Un journal version 1 est lu en flux, élément par élément. Son empreinte d'origine est recalculée en flux à l'identique. S'il faut rapprocher, il est converti en blocs et remplacé atomiquement par un manifeste de même identifiant. Une interruption de la conversion laisse l'ancien journal en place et la conversion recommence.

### Mesures

Conflits créés par le moteur sur des dossiers d'environ 1 Mio de barres obliques inverses. Chaque phase tourne dans un processus Node distinct. Le processus occupe déjà environ 160 à 175 Mio de RSS avant la mesure. Le plafond `--max-old-space-size` ne limite que le tas V8 ; le RSS inclut aussi la mémoire externe, SQLite et le code.

| Conflits | Base | Journal avant → après | RSS capture avant → après | RSS reprise avant → après | Tas reprise avant → après |
| --- | --- | --- | --- | --- | --- |
| 0 | 0,2 Mo | 1,8 → 2,8 Ko | 178 → 173 Mio | 171 → 172 Mio | 23 → 26 Mio |
| 10 | 12,1 Mo | 20,8 → 10,4 Mo | 316 → 220 Mio | 271 → 216 Mio | 62 → 42 Mio |
| 25 | 27,7 Mo | 52,1 → 26,1 Mo | 575 → 217 Mio | 425 → 229 Mio | 121 → 49 Mio |
| 50 | 53,9 Mo | 104,2 → 52,2 Mo | 948 → 245 Mio | 673 → 241 Mio | 221 → 62 Mio |
| 100 | 106,2 Mo | — → 104,4 Mo | — → 255 Mio | — → 230 Mio | — → 61 Mio |

| Conflits | Capture | Reprise | Transaction max avant → après | Mémoire externe reprise | Tas 256 | Tas 128 |
| --- | --- | --- | --- | --- | --- | --- |
| 0 | 18 ms | 23 ms | 3 → 5 ms | 13 Mio | réussi | réussi |
| 10 | 201 ms | 190 ms | 35 → 23 ms | 33 Mio | réussi | réussi |
| 25 | 454 ms | 483 ms | 84 → 30 ms | 32 Mio | réussi | réussi |
| 50 | 814 ms | 861 ms | 148 → 30 ms | 32 Mio | réussi | réussi (échec avant) |
| 100 | 1 643 ms | 1 770 ms | — → 38 ms | 33 Mio | réussi | réussi |

Sous un plafond de 128 Mio, la capture de 100 conflits culmine à 41 Mio de tas et la reprise à 42 Mio. L'espace temporaire est le journal plus environ 500 octets d'obligation. Ces mesures Node ne qualifient pas Android.

Tests : `sqlitePreviewLot05d2aBisJournal.test.ts` (30) et `sqlitePreviewLot05d2aBisJournalMemory.test.ts` (1). Dix morts de processus sont couvertes, chacune suivie de deux redémarrages.

## P2 traités

| Constat | Correction |
| --- | --- |
| B03 | Un marqueur `remote_resume` est écrit avant la première page et retiré après la dernière. `SyncStatus.resumePending` l'expose et l'état devient `incomplete`. Une erreur non liée au transport est aussi enregistrée. |
| B04 | L'échéance `remote_retry_at` la plus tardive entre l'appareil et la sauvegarde est conservée. |
| B05 | Les contenus différés et détenus d'une page sont résolus et appliqués par groupes d'au plus 1 Mio. Le curseur n'avance qu'avec le dernier groupe. |
| B07 | Quand le stockage signale explicitement un objet absent, l'objet identique ou le segment manquant est renvoyé puis vérifié. Une copie logiquement identique qui ne peut pas être reconstruite est ignorée et une nouvelle sauvegarde est créée. |
| B08 | Les copies de quarantaine et candidates sont supprimées si leur préparation échoue avant la publication du journal. Au démarrage, les copies orphelines ne sont retirées qu'après le règlement de tous les journaux et si la base active existe. |
| B13 | Les tests de délai utilisent une horloge contrôlée et vérifient les échéances exactes, l'absence d'appel avant l'échéance et la reprise à l'échéance. |

Tests : `sqlitePreviewLot05d2aBisCorrective.test.ts` (13).

## Limites restantes et échéances

| Sujet | Limite | Échéance recommandée |
| --- | --- | --- |
| B06 | La durée des tranches reste un objectif. Une ligne volumineuse ou une écriture lente peut la dépasser. | Qualification Android |
| B07 | Un objet immuable corrompu ne peut pas être remplacé sur place ; l'erreur d'intégrité est conservée. Un échec de téléchargement ambigu reste une erreur. | Avant l'activation distante |
| B09 | Les projections de coûts ne couvrent pas toute la rétention ni les relectures de vérification. | Avant le choix d'une offre |
| B10 | La conversion d'un journal historique garde en mémoire les seuls `op_id` pour construire l'index. | Accepté pour les journaux hérités |
| B11 | Reproductibilité Docker : images épinglées, mais le réseau de pont dépend de l'hôte. | Intégration continue dédiée |
| B12 | La première validation d'une grande sauvegarde est coûteuse. | Avant diffusion si Android est trop lent |

**B12, stratégie proposée.** Aucune validation n'a été désactivée. Pour une prochaine étape : remplacer le rejeu échiquéen par un validateur de coups spécialisé qui ne construit pas d'objets intermédiaires, vérifié contre l'implémentation actuelle sur un corpus de référence ; persister localement, par empreinte de contenu et version du validateur, les historiques déjà acceptés ; exécuter la validation dans un fil séparé avec progression visible et reprise.

## Validation

Toutes les suites ci-dessous ont été exécutées sur `3dc6e3b4ff68cb7279c0de03d45e22963bb39b23`.

| Environnement | Suite | Résultat |
| --- | --- | --- |
| Supabase local réel | 128 tests existants + 17 nouveaux | 145 / 145 |
| PostgreSQL local direct | Contrôle B01 inclus dans la suite ci-dessus | Réussi |
| PostgreSQL embarqué (PGlite 0.6.4) | `syncSqlParity.probe.ts` | 59 étapes identiques |
| PostgreSQL embarqué (PGlite 0.6.4) | `syncPayloadV2Sql.probe.ts` | 38 cas |
| Simulateur et SQLite Node | 05B, 05C, 05D.1, 05D.2A, 05D.2A bis | 81, 83, 47, 5, 67 réussis |
| Simulateur, HTTP local et SQLite Node | Nouveaux tests | 60 / 60 |
| SQLite Node, stockage simulé | `test:sqlite-preview` | 602 / 602 |
| Metro | Tests Metro | 8 / 8 |
| SQLite Node | `test:game-library-sqlite` | 287 / 287 |
| Node | Authentification, lecteur, annotations, bibliothèque, fichiers, stockage | 449 / 449 |
| Statique | `typecheck` application et tests, pipeline et autolinking Android | Réussis |
| Statique | Variantes Android | 21 / 21 |

Les gains précédents sont conservés : réponse maximale de 1 044 161 octets et 69 956 034 octets reçus pour 50 conflits volumineux ; volumes réseau et stockage des acquittements identiques sur 1 000 parties. Le pic de tas de ce scénario passe de 102 à 53 Mio.

Tests existants modifiés : les deux tests de délai (B13) sont renforcés. `replayBackend.ts` route aussi les requêtes de la variante Dev. `syncVolume.bench.ts` compte désormais les blocs du journal.

Non exécuté : Supabase distant, Supabase Storage réel (désactivé sur la pile locale), Android.

Le commit qui ajoute ce rapport et les mesures ne modifie que `docs/0.1.0/lot05d2a-bis-correctif.md` et `docs/0.1.0/lot05d2a-bis-correctif-mesures/`.

## Reproduction

```sh
cd artifacts/mobile
N="node --no-warnings --experimental-strip-types --import ./scripts/register-tsx-loader.mjs"
$N lib/sqlitePreview/__tests__/lot05d2aBisCorrective.probe.ts
$N lib/sqlitePreview/__tests__/restoreJournal.bench.ts 50
```

Avec `ANYCHESS_LOCAL_SUPABASE_ENV` défini par `scripts/lot05d2a/local-supabase.sh up`, la sonde B01/B02 s'exécute sur Supabase local.

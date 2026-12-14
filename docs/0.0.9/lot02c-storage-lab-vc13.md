# Storage Lab vc13 — optimisation SQLite du lot 02C

## Décision de livraison

**Qualification synthétique Pixel clôturée le 14 décembre 2026.** La migration reste désactivée dans AnyChess. Aucun build vc14 prévu. Les PR #231 (Lab) et #230 (moteur) restent en brouillon.

[Livraison vc13](https://github.com/FlorianAussedat/AnyChess-V1-web/releases/tag/storage-lab-vc13) · `com.anychess.storagelab` · arm64-v8a · Git embarqué `63b5d48da85a02a9dc64b29d0a3474af10ac76f5`. Le commit fda93fd contient le code, le suivant ajoute la documentation. Le compte rendu de compilation indique une signature identique à vc12 et un SHA-256 APK `02b198ef4de733e24e09a4a93477ba57e1ed9d3dc3626b7378a228a17b3f42b5`. Les exports confirment le SHA Git. La signature et le fichier APK n’ont pas été revérifiés ici.

## Résultats Pixel

[Extrait des cinq exports consolidés](lot02c-storage-lab-vc13-pixel.json), PerfProbe activé. Une mesure de migration par volume, distincte de la durée de la matrice complète. Les anciennes lignes 100 et 10 000 du premier export venaient de vc11. Seuls les deux volumes validés sous vc12 servent de référence Android.

| Parties | vc12 (ms) | vc13 (ms) | Validation vc13 (ms) | PSS maximale observée vc13 (Kio) | Interprétation |
|---:|---:|---:|---:|---:|---|
| 1 000 | 49 716 | 15 095 | 6 095 | 183 313 | −69,6 %, cible haute dépassée de 95 ms |
| 5 000 | 288 384 | 79 607 | 33 205 | 183 313 | −72,4 %, cible de 60 s dépassée |
| 10 000 | — | 291 541 | 191 351 | 260 291 | verrouillage signalé, essai non répété |
| 50 000 | — | 784 339 | 331 623 | 784 444 | essai de charge synthétique |

Les quatre matrices comptent dix scénarios automatiques réussis, intégrité SQLite OK, zéro violation FK, relecture après réouverture réussie. Les paires de digests source et cible concordent avec la référence Node vc12 jusqu’à 10 000 et avec un rejeu Node vc13 au même SHA à 50 000. À ce dernier palier, la base atteint 179 470 336 octets. Aucun plafond de capacité utilisateur ne découle de ces fixtures.

**Interruption physique distincte, 202 parties invité.** Après commit en phase de copie, curseur 100, deux dossiers, un en-tête et 97 parties. Après arrêt forcé rapporté par Florian et relance, même opération au curseur 100. Publication de la génération 1 sans doublon, 202 parties, autant de sources et d’annotations, deux dossiers et deux suppressions. Reprise à 03:00:31 UTC, contrôle indépendant à 03:01:09 UTC, 14 assertions réussies. Le JSON final ne signale aucun contrôle Lab restant. Les PID externes ne sont pas documentés. Le bandeau historique « armed=false » contredisait le diagnostic avant reprise. Distinguer preuve passée, attente active et reprise possible lors du prochain travail sur le diagnostic.

**Limites.** L’écart entre durée et PerfProbe atteint 86,50 s à 10 000 avec 366 échantillons mémoire manqués, contre 0,60 s et zéro à 50 000. Le verrouillage est une explication plausible. La PSS identique à 1 000 et 5 000 ne démontre aucun gain mémoire. À 50 000, environ 766 Mio observés justifient une étude ultérieure. Le test de charge ne remplace ni une copie depuis un AsyncStorage natif saturé ni la validation de parties longues et fortement annotées. Voir les [conditions de passage](roadmap.md#décisions-de-passage).

À 5 000 sur vc12, validation 147 963 ms, lectures 85 684 ms, écritures 67 544 ms, SHA-256 66 946 ms, canonicalisation 19 417 ms. Ces temps inclusifs se chevauchent. Ne pas les additionner. Les mesures 100 et 10 000 ci-dessous sont de nouvelles exécutions Node.

## Audit et changements

1. **Lecture.** Chaque archive, dossier, partie, source, annotation et suppression provoquait un aller-retour unitaire de validation. Le lecteur demande les clés exactes par table, espace et génération, avec `IN (VALUES ...)` paramétré, clé composée pour les annotations. Sur SQLite Node 3.53.3, `EXPLAIN QUERY PLAN` sur 32 clés de meta, games, sources et annotations donne `SEARCH ... USING INDEX` avec espace, génération et clé complète. Contrôler le plan sur l'appareil si la validation reste lente. Limite SQL de N + 1, au maximum 33 lignes. Comptage agrégé des violations FK dans le Lab.
2. **Écriture.** Une insertion multi-valeurs par table et sous-groupe. Ordre parents puis enfants, sans remplacement ni gestion silencieuse des conflits. Au maximum 32 × 24 = 768 paramètres. Le tampon commun vise 256 Kio de valeurs attendues. Une ligne plus grande est traitée seule, avec la limite historique de 8 Mio par enregistrement source. Cette cible ne borne ni l'expansion des objets JS ni les octets d'une ligne SQLite corrompue. Un document source complet reste en mémoire. Pas de nouveau commit de sous-groupe. Le lot durable reste à 100 enregistrements ou au seuil historique d'octets.
3. **Comparaison.** Vérifier la cardinalité, retrouver chaque clé indépendamment de l'ordre SQL, comparer le nombre de colonnes et chaque valeur scalaire avec `Object.is`, consommer chaque clé une seule fois. Conserver le texte exact des colonnes JSON. Recalculer la chaîne à partir des archives réellement relues, dans l'ordre source. Le calcul canonique des archives et des compteurs, les preuves de lot, les décomptes par table, les FK, l'intégrité, les transactions et les barrières owner/epoch restent en place.
4. **Empreintes.** Ne plus construire le SHA d'identité de déduplication inutilisé par la projection. Le service de déduplication continue de le calculer. Seule la chaîne immuable exacte FEN + saut de ligne + SAN sert de clé au cache de coups, recréé à chaque lot et à chaque passe. Aucune réutilisation par ID ou référence mutable, aucun partage avec le vérificateur. PGN et annotations sont recalculés. Les fixtures ont beaucoup de coups identiques, le gain SHA sera moindre avec des séquences toutes distinctes.
5. **Prepared statements.** Le wrapper Expo utilise getAllAsync/getFirstAsync/runAsync, le banc Node prépare chaque requête. Un handle préparé réutilisé ligne par ligne économiserait de la compilation mais garderait des milliers d'exécutions JS/native. Un cache de handles devrait suivre la connexion transactionnelle, l'invalidation, la fermeture et la finalisation en erreur. Les requêtes groupées gardent les paramètres liés et réduisent aussi les exécutions. Aucun cache natif ajouté.

Les compteurs de PerfProbe portent sur les appels instrumentés du moteur, sans inclure tous les appels internes du pilote. Les temps inclusifs et exclusifs restent disponibles. Le contrôle indépendant après réouverture compare aussi le digest cible capturé **avant** fermeture lors de la reprise et de la vérification manuelle.

## Mesures Node

Node v24.19.0, SQLite fichiers réels via node:sqlite. Base Git 99f2600, moteur identique à 3dabef8 (différence documentaire). Trois exécutions par cellule. Chronométrage de la migration avec réouverture, contrôle de route et lecture des preuves publiées puis fermeture. La création de la fixture et du harnais est hors chronomètre. Chaque série change de base SQLite à chaque exécution. Les colonnes de temps donnent les médianes en ms. Les compteurs proviennent du dernier passage instrumenté.

| Volume | vc12 OFF | vc13 OFF | vc12 ON | vc13 ON | baisse ON | SELECT avant → après | INSERT avant → après | SHA avant → après | canonical avant → après |
|---:|---:|---:|---:|---:|---:|---|---|---|---|
| 100 | 105,3 | 57,2 | 67,3 | 30,7 | 54,4 % | 417 → 30 | 409 → 22 | 1 026 → 630 | 1 030 → 212 |
| 1 000 | 525,1 | 306,4 | 526,8 | 196,7 | 62,7 % | 4 026 → 183 | 4 009 → 166 | 10 062 → 6 084 | 10 030 → 2 012 |
| 5 000 | 2 122,2 | 1 239,5 | 2 333,5 | 1 129,6 | 51,6 % | 20 066 → 863 | 20 009 → 806 | 50 222 → 30 324 | 50 030 → 10 012 |
| 10 000 | 4 492,1 | 2 645,3 | 4 772,1 | 2 544,3 | 46,7 % | 40 116 → 1 713 | 40 009 → 1 606 | 100 422 → 60 624 | 100 030 → 20 012 |

| Étape cumulative à 1 000 | OFF | ON | Effet mesurable de l'étape |
|---|---:|---:|---|
| [Référence](lot02c-storage-lab-vc13-reference.json) | 525,1 | 526,8 | appels unitaires |
| [1](lot02c-storage-lab-vc13-step1.json) | 447,9 | 411,1 | 3 843 SELECT évités |
| [2](lot02c-storage-lab-vc13-step2.json) | 353,6 | 408,0 | 3 843 INSERT évités |
| [3](lot02c-storage-lab-vc13-step3.json) | 309,5 | 294,5 | 8 018 canonicalisations évitées |
| [4](lot02c-storage-lab-vc13-step4.json) | 291,1 | 324,0 | 3 978 SHA évités, temps ON en hausse sur cette série |
| [Matrice finale](lot02c-storage-lab-vc13-final.json) | 306,4 | 196,7 | mêmes compteurs moteur que 4, autre ordre de chauffe et FK agrégées |

Les étapes intermédiaires isolent chaque changement de compteurs. L'écart de temps entre deux campagnes ne prouve pas un gain causal de même ampleur. Les durées brutes, minima, maxima, digests et dispersions figurent dans les JSON. Les 48 exécutions des deux matrices et les 24 intermédiaires retrouvent les mêmes paires source/cible par volume. La référence est aussi figée dans `lib/storageLab/referenceDigests.ts` et vérifiée dans la matrice Android.

### Contre-vérification indépendante des projections

Une migration de 5 000 parties dans chacun des deux checkouts 3dabef8 et fda93fd, fermeture puis réouverture. Un lecteur indépendant de `verifyRows` a parcouru chaque table par `SELECT rowid AS position,* FROM <table> WHERE rowid>? ORDER BY rowid LIMIT 32`. Pour chaque ligne, retirer position, alimenter SHA-256 avec `JSON.stringify(record)` puis LF, compter les lignes. Les six comparaisons donnent exactement les mêmes résultats. Cette vérification couvre les colonnes projetées que le seul digest des archives ne prouverait pas.

| Table | Lignes | SHA-256 identique vc12 et vc13 |
|---|---:|---|
| game_library_meta | 5061 | `af8c022248f18970362e37155344cb7ece85c5bf2448c9e80677b25339e9b5f4` |
| games | 5000 | `f52119ed909dbfe5d1d96c8098db87f4e0bb80b133263d36e1e1fb979aea2d85` |
| game_folders | 2 | `5e643640392fd2e9b65415a309fa8d3281bf3161008a7e74e7727bf633fd1777` |
| game_sources | 5000 | `029514a52c49d002a875c76b764c0cf6ff4393cac9e11a08ef00bf8de8448801` |
| game_annotations | 5000 | `0019fe8ae8ba044a31f0de2c5b1eb9d0df86516bfdcd216a9beebd39e95a8635` |
| game_deleted_entities | 2 | `2294853bb79bdd50b1e0db7bf71e7182dac24f1384c5445c5d1b1392f3ecd3c4` |

### Coût de PerfProbe

Le dernier passage ON mesure respectivement 0,35 / 1,91 / 9,83 / 24,28 ms dans l'instrumentation elle-même. Cela ne couvre pas tous les effets indirects (promesses, allocations, GC). Dans la grande matrice OFF précède ON, ce qui favorise l'échauffement du JIT. La différence négative ne démontre aucun gain lié à la sonde.

[Série appariée](lot02c-storage-lab-vc13-paired.json), après un échauffement dans chaque mode, six paires de bases neuves par volume, ordre alterné OFF/ON et ON/OFF. À 1 000, médiane des différences ON − OFF +22,67 ms (−48,57 à +147,17), médiane interne 2,05 ms. À 5 000, −3,10 ms (−177,27 à +308,00), médiane interne 10,00 ms. La dispersion interdit de conclure à un coût mural stable. Les 28 passes supplémentaires vérifient les deux digests.

Depuis `artifacts/mobile`, les deux commandes régénèrent uniquement les campagnes finales. La référence et les étapes archivées ne sont pas écrasées.

```sh
node --experimental-strip-types --import ./scripts/register-tsx-loader.mjs scripts/storage-lab-perf-bench.mjs final
node --experimental-strip-types --import ./scripts/register-tsx-loader.mjs scripts/storage-lab-perf-bench.mjs paired
```

## Non-régression

Sur fda93fd, `tsc --noEmit` passe. `npm run test:storage-lab` passe 14/14 fichiers et `npm run test:game-library-sqlite` 6/6, dont migration02c. Le lanceur Node compte ici les fichiers. Les cinq nouveaux cas vc13 couvrent le couple de digests vc12 ON/OFF, le curseur 100 avec 97 parties puis reprise à 202, la corruption après réouverture (annotation, PGN ou nom modifié à compte constant), les coups modifiés sur le même objet et la provenance historique. Le bundle JS Android Metro `export:embed` de storageLab/entry.js passe avec 1 434 modules et 4 740 991 octets dans une copie temporaire sans le plugin de signature et avec les dépendances liées dans les dossiers surveillés. Aucun contrôle Gradle, Hermes ou certificat embarqué n'en découle.

**Suite générale en échec.** Deux `npm test` en parallèle dans les checkouts vc12 et de travail vc13, mêmes dépendances, 314 fichiers chacun, 296 réussis et exactement les mêmes 18 en échec. La comparaison a démarré pendant la passe vc13, avant les derniers ajustements Lab. Les suites ciblées et le typecheck ont été rejoués sur le SHA candidat. Sauvegardes lot09 et perf, compte isolé, invité et démarrage 02A passent. L'identité des fichiers en échec ne garantit pas l'identité de chaque assertion.

Dans les deux suites, arrêt du seul processus enfant syncResilience après plus de 160 s sans progression. Ce fichier figure parmi les 18. Rejeu séparé avec `--test-isolation=none --test-timeout=25000` sur chaque checkout, 23 réussites, 1 échec de fusion de sauvegarde et 1 annulation sur la convergence de deux appareils. Les 17 autres fichiers ont terminé en échec sur les deux versions. Inventaire commun complet ci-dessous.

- `lib/analysis/__tests__/whitePerspective.engine.test.ts`
- `lib/app/__tests__/navigationHubCopy.test.ts`
- `lib/cloud/__tests__/authHost.integration.test.ts`
- `lib/cloud/__tests__/authReliability.test.ts`
- `lib/cloud/__tests__/conditionalRemote.test.ts`
- `lib/cloud/__tests__/largeRestore.test.ts`
- `lib/cloud/__tests__/pixelSignOut.test.ts`
- `lib/cloud/__tests__/storageQuota.test.ts`
- `lib/cloud/__tests__/syncResilience.test.ts`
- `lib/gameLibrary/__tests__/analysesLibraryUi.test.ts`
- `lib/openingRevision/__tests__/openingRevisionPlanNote.test.ts`
- `lib/openingStats/__tests__/openingStatsPr05Validation.test.ts`
- `lib/openings/__tests__/openingsLearnRestructure.test.ts`
- `lib/repertoire/__tests__/openingFolderTree.test.ts`
- `lib/repertoire/__tests__/openingPr02Hardening.test.ts`
- `lib/repertoire/__tests__/uniformReviewDraw.test.ts`
- `lib/theoreticalEndgame/analysis/__tests__/postGameGrade.engine.test.ts`
- `lib/ui/__tests__/appDialog.test.ts`

## Protocole de reproduction sur Pixel

1. Dans un checkout propre du SHA candidat, utiliser le [profil de construction Storage Lab](lot02c-storage-lab.md) et son keystore historique. Vérifier avec `apksigner verify --print-certs`, `aapt dump badging` et `unzip -p app-release.apk assets/anychess-git-sha.txt`. Exiger SHA-256 certificat `EA:28:7E:0C:BE:0B:C4:5B:4A:54:3C:C1:E0:F4:2A:0E:D6:35:9D:EC:78:CD:73:8F:3F:6A:9C:67:CF:5C:6F:07`, package Lab et code 13. Vérifier aussi le SHA embarqué et calculer le SHA-256 de l'APK. Installer en mise à jour sans désinstallation, sans purge.
2. Exporter d'abord l'historique vc12. Relever la version, le SHA, la température, l'espace libre et l'état mémoire. Lancer hors ligne 1 000 puis 5 000 avec PerfProbe ON, même appareil et même scénario que vc12. Exporter TXT et JSON après chaque volume. Vérifier chaque paire complète, la phase validating, les compteurs, PSS, la mémoire disponible et la réouverture. Calculer pour chaque volume 100 × (1 − durée vc13 / durée vc12). Refaire OFF après refroidissement puis ON en inversant l'ordre pour tester l'effet de chauffe. Une nouvelle matrice du même volume remplace la précédente dans l'historique.
3. Les origines de chaque volume sont séparées du binaire exportateur. Pour les anciennes matrices, la version peut provenir d'une correspondance exacte avec le SHA embarqué des notes GitHub vc1 à vc12. Les preuves, échecs, reprises et vérifications vc13 ont leur propre origine. Ne pas attribuer un SHA manquant à partir du volume, de la reprise ou du dernier export. Une opération déjà armée doit être reprise avant toute nouvelle préparation.
4. Utiliser la base dédiée à 202 parties. Relever le PID via `adb shell pidof com.anychess.storagelab`. Préparer, attendre le bandeau actif **after_commit**. La preuve relue doit indiquer copying, curseur 100, 97 parties, deux dossiers et un en-tête dans ce premier lot, compteur conforme, opération et deux digests. Photographier l'écran et l'heure. Dans la fenêtre de 180 s uniquement, exécuter `adb shell am force-stop com.anychess.storagelab` et contrôler la disparition du PID. Si la fenêtre expire ou si le journal est déjà validating/published, invalider l'essai.
5. Relancer, relever le nouveau PID. Utiliser **Reprendre**, sans préparer à nouveau. Vérifier même opération, curseur initial 100, preuve et digests de la copie partielle identiques, 202 parties sans doublon, sqlite_v1, FK 0, integrity_check ok, resumeOk, resumedNotFromZero et physicalInterruptValidated. L'identifiant de session JS ne remplace pas la preuve externe de mort du processus.
6. Relancer puis lancer **Vérifier la migration publiée** sur la même opération. Archiver le rapport, la preuve pré-arrêt, la reprise, la relecture indépendante et les deux PID. Les deux digests finaux doivent être stables après réouverture. Le digest partiel avant interruption ne doit pas être confondu avec celui de la génération complète. Toute divergence bloque la validation. Aucune activation dans AnyChess.

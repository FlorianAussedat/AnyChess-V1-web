# 02C · Essais de conservation et de reprise

## Reproduction

Node 24.19.0 sur Linux, dépendances du dépôt. Depuis artifacts/mobile, lancer la suite ciblée sous Bash et le benchmark séparément.

```bash
node_modules/.bin/tsc --noEmit
node --experimental-strip-types --import ./scripts/register-tsx-loader.mjs --test --test-isolation=none lib/gameLibrary/sqlite/__tests__/*.test.ts lib/storage/__tests__/{guest02a,startup02a,storageHygiene}.test.ts lib/openingsSqlite/__tests__/openingsSqliteCorpus.test.ts lib/personalBackup/__tests__/*.test.ts lib/cloud/__tests__/{accountIsolation,accountLifecycle,personalPgnOwnership,signOut}.test.ts lib/gameLibrary/__tests__/*ccount*test.ts
node --expose-gc --experimental-strip-types --import ./scripts/register-tsx-loader.mjs scripts/measure-library02c.mjs
```

Les fichiers SQLite sont temporaires et synthétiques. L’adaptateur de transaction Expo reçoit une implémentation locale de ses primitives par DatabaseSync. Aucun serveur de données, aucun téléphone. Les processus enfants relisent le même fichier et reconstruisent le même KV mémoire déterministe. Cette technique ne prouve pas la durabilité du véritable AsyncStorage natif.

## Matrice des 19 tests de migration

|Cas|Preuve|
|---|---|
|103 parties compressées, propriétaire A, invité stationné et secours|Blocs deflate constatés, valeurs physiques identiques avant et après, comparaison profonde des objets, ordre initial et suppressions. Deux parties de même base restent distinctes. Lecture, recherche, dossier et édition vérifiés. Redémarrage après édition avec lecture historique interdite.|
|v1 plate fragmentée et v2 vide|Texte de 180 000 symboles ajouté au PGN, comparaison de l’objet complet, titre null et dossier absent. Publication d’une v2 sans aucun enregistrement.|
|Absence et incompatibilités|JSON invalide ou ambigu, entier non sûr, forme métier incomplète, doublon d’ID, dossier absent, cycle, suppression contradictoire, FEN invalide, version, propriétaire, restauration et CursorWindow refusés.|
|Altérations volontaires|Changement du pointeur attendu, modification de la source avant publication, substitution de PGN à effectif constant, faux digest et SQLITE_FULL simulé. Le backend reste historique.|
|A → B → A sans lecture intermédiaire|Ancien dépôt, résultat UI différé et journal de l’époque précédente refusés.|
|Connexions concurrentes|Deux révisions concurrentes ne partagent pas une réservation. Deux exécutions de la même source aboutissent à un seul journal et une seule copie.|
|Arrêt pendant changement de compte|SIGKILL avec pending durable. Reprise bloquée et génération précédente conservée.|
|Environnement et décision|Refus sans sceau, PRAGMA et schéma futurs, backend contredisant un journal publié.|
|10 arrêts forcés sur 202 parties|Avant préparation, après préparation, dans le lot, avant puis après commit, fichier fermé, début de validation, avant publication, bascule en transaction et après publication. Deux reprises à froid, vérification des clés physiques et du décompte à chaque fois.|

Une interruption avant commit du deuxième lot laisse le curseur à 100, comme une interruption juste après le premier commit. Le scénario publishing tue le processus après modification des pointeurs et du journal, avant commit. Le moteur revient intégralement à la décision antérieure. Seul le scénario published retrouve immédiatement SQLite comme référence. Les doubles KV lèvent une erreur à toute tentative d’écriture après préparation des fixtures.

## Mesures

Une série instrumentée, sur fichiers réels, avec deux dossiers imbriqués, deux suppressions, analyses, commentaires, variantes et une annotation séparée par partie. Les durées couvrent copie, réouverture, vérification et publication. SQL compte les appels au pilote, contrôles et transactions inclus. La reprise à froid mesure la réouverture et la relecture de décision après publication, sans la clé historique. Toutes les tailles sont en octets.

|Parties|JSON|Durée ms|Lots|Appels SQL|Croissance fichier SQL|Journal observé|Δ RSS observée|Réouverture ms|
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
|0|267|13|1|131|0|41 552|655 360|0,53|
|100|127 816|78|2|958|335 872|123 632|4 063 232|0,81|
|1 000|1 290 616|481|11|8 401|3 526 656|275 480|11 927 552|0,67|
|10 000|13 053 616|4 323|101|82 831|35 672 064|653 048|157 655 040|3,59|
|50 000|65 933 616|22 455|501|413 631|179 326 976|907 496|118 095 872|1,51|

Essai distinct sur 1 000 parties interrompu au curseur 500. Six lots restants, 6 271 appels, 328 ms jusqu’à publication avec contrôle intégral. Les lots incluent aussi le manifeste, les dossiers et les suppressions.

Le script échantillonne RSS et journal aux frontières de phase et de lot. Les deltas ne sont pas des pics garantis. La réutilisation mémoire entre tailles explique pourquoi le delta peut diminuer. Le JSON logique n’est pas la taille physique d’AsyncStorage compressé. Le cas à 50 000 demande environ 245,26 Mo pour le JSON logique et la croissance SQL ensemble, hors fichier initial, journaux, secours et marge. Le cas zéro réutilise des pages déjà allouées. Ne pas convertir ces valeurs en seuils Android.

## Comparaison de non-régression

Deux clones détachés, même installation des modules et même Node, commandes exécutées depuis artifacts/mobile. Base 02B c60d8005dce71dea24449b9ee1e5892ae25ac908 et code 02C 6ac005078940f5290ebdd6bcce70c2eb8ea36d54. Le seul ajout à la liste test est migration02c.test.ts. Le résultat TypeScript est vert et le ciblage ci-dessus passe avec **203 tests sur 203 dans 30 suites**. Les cas de sauvegarde personnelle, changement de compte, isolation, édition et invalidation de cache y figurent.

```bash
node --experimental-strip-types --import ./scripts/register-tsx-loader.mjs --test --test-concurrency=4 --test-timeout=120000 $(node -p "require('./package.json').scripts.test.split('--test ')[1]")
EXPO_OFFLINE=1 EXPO_NO_TELEMETRY=1 CI=1 node_modules/.bin/expo export --platform android --output-dir /tmp/metroFinal02c --max-workers 2 --no-bytecode
```

**La suite générale reste rouge.** Ce lanceur rapporte des fichiers. Base 297/313, candidat 298/314, mêmes 16 fichiers signalés, zéro fichier annulé. Les durées globales de 173 et 246 s incluent une charge variable sur le poste et ne constituent pas un benchmark comparatif. L’export Metro Android hors ligne a réussi, bundle JS de 9,3 Mo. Aucun APK ni exécution native.

Pour détailler les erreurs, relancer chaque fichier signalé des deux extractions avec le même préambule Node, puis `--test --test-isolation=none --test-timeout=25000 chemin/du/fichier`. Quatre processus au maximum. Ces nombres de cas ne sont pas directement comparables aux 18 échecs et 18 annulations rapportés en 02B avec un autre lancement.

|Fichiers des deux côtés|Constat du rejeu|
|---|---|
|whitePerspective.engine, postGameGrade.engine|Démarrage Stockfish indisponible dans les délais. Un cas blanc atteint le délai imposé de 25 s, quatre cas de notation sont annulés lors de l’échec de préparation du moteur.|
|authHost.integration|Refus EPERM d’écoute locale. Le rejeu isolé avec écoute autorisée passe sur les deux commits.|
|authReliability, conditionalRemote|Réessai d’authentification et synchronisation planifiée, conflit HTTP attendu absent.|
|largeRestore, storageQuota, pixelSignOut|Comparaisons de documents avec génération supplémentaire. Deux assertions concernent la déconnexion. Aucune conclusion de restauration réussie sur ces cas.|
|syncResilience|Fichier au-delà du délai général. Au rejeu détaillé, attente concurrente annulée à 25 s et différence de clés lors de la fusion de sauvegarde.|
|openingFolderTree, openingPr02Hardening|Sélection de zéro étude au lieu de deux dans les descendants et après déplacement.|
|uniformReviewDraw, analysesLibraryUi, openingRevisionPlanNote, openingsLearnRestructure|Motifs statiques absents dans le code de tirage, d’import ou de révision.|
|navigationHubCopy|Trois divergences de textes français.|

Le test de serveur fictif ne contacte aucun service de production. Le succès Metro ne valide ni les chemins natifs de fichiers ni les durées sur Pixel.

Le rejeu détaillé des seuls 16 fichiers donne, sur chaque commit, 137 réussites, 18 échecs et 6 annulations. Les noms des cas en échec ou annulés concordent après retrait des durées. Aucun nouvel échec identifié dans cette comparaison.

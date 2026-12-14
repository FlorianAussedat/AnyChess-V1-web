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

Base fusionnée #229 = `6761a35ee01140b7fbeb7cde0c82b44c88d7fa91` (HEAD 02B `c60d8005dce71dea24449b9ee1e5892ae25ac908`). Branche 02C rebasée dessus. Typecheck vert. Ciblage SQLite + 02A/backup/account : **206/206**. Suite SQLite seule : **86/86** (dont disque, interruptions successives, lectures KV sous lock).

```bash
npm run typecheck
npm run test:game-library-sqlite
node --experimental-strip-types --import ./scripts/register-tsx-loader.mjs --test $(node -p "require('./package.json').scripts.test.split('--test ')[1]")
EXPO_OFFLINE=1 EXPO_NO_TELEMETRY=1 CI=1 node_modules/.bin/expo export --platform android --output-dir /tmp/metroFinal02c --max-workers 2 --no-bytecode
```

Metro Android hors ligne : bundle JS **9,3 Mo**. Aucun APK.

### Suite générale `npm test` — inventaire exact (équivalence 02B ↔ 02C)

Même commande, même machine. **02B (log pré-fiabilisation / base c60d800)** : 3059 tests, **3023 pass / 18 fail / 18 cancelled**. **02C (après fiabilisation)** : 3081 tests (+22 cas migration02c), **3045 pass / 18 fail / 18 cancelled**. Les **18 noms d’échec feuille sont identiques**. Aucun n’est imputable au stockage SQLite 02B/02C ; aucun assertion n’a été affaiblie.

#### 18 échecs (`testCodeFailure`)

1. uses the specified French home descriptions  
2. uses the specified French category leads  
3. uses the specified French mode-card descriptions  
4. allows retry after abandonment without sharing the old result or clearing the new account  
5. cancels a scheduled retry when a manual synchronization has already completed  
6. runs two complete engines through the conditional HTTP adapter and converges without overwriting a peer  
7. round-trips offline editing, network return, repeat sync and application restart without copying the large translations into every backup  
8. reproduces an oversized aggregate and preserves all 18 categories through logout and restart  
9. parks only once and signs out within a simulated 6 MiB Android database  
10. fits active copies, one verified backup and one workspace for all syncable large categories below 6 MiB  
11. Lot 08/13C parties import saves to library and fetches platforms in-app  
12. review screen wires strategy descriptions  
13. shows the two exercises, pool summary, and no file CRUD  
14. offers one language choice in FR/EN, keeps the general menu and confirms reset  
15. persists discrete choices from touch, keyboard buttons and accessibility actions, keeping all/random  
16. trains every study under a parent and does not weight lines by depth  
17. review pool still sees every study after folder moves  
18. follows one complete book line instead of avoiding the previous draw  

#### 18 annulations (`cancelledByParent`, cascade syncResilience — identiques 02B/02C)

Feuilles : converges after concurrent devices… ; coalesces manual/automatic/network sync… ; preserves local mutation while upload is blocked… ; does not claim success for a partial HTTP success… ; survives a transfer error… ; retains a visible failed local save… ; does not clear a failed document save… ; aborts before remote upload… ; never publishes a preference update… ; distinguishes an unreadable preference document… ; serializes ordinary writes… ; rejects another owner backup… ; merges a backup with newer documents… ; rejects a foreign or corrupt workspace… ; does not clear a newer pending avatar… ; preserves both accounts pending avatars… ; uses deterministic preference conflict resolution…  

Suites parentes annulées associées : two devices and a shared remote ; single-flight, interruptions and local durability ; owner-bound recovery and avatars ; translates confirmed sync timestamps…  

#### Note sur le chiffre « 6 annulations »

Un rejeu antérieur limité à 16 fichiers avec `--test-isolation=none` et timeout 25 s avait agrégé **137 / 18 / 6** (échecs moteur Stockfish + une attente sync). Ce découpage dépend de la charge event-loop et n’est plus l’inventaire de référence. L’équivalence autoritative 02B↔02C est le `npm test` ci-dessus (**18/18**). Causes : copy hub FR, auth/sync/quota simulés, motifs UI/tirage études absents — **sans rapport avec la fiabilité du stockage SQLite**.

### Fiabilisation 02C ajoutée à la matrice

|Cas|Preuve|
|---|---|
|Budget disque trop petit|`disk_full` avant réservation ; octets historiques inchangés ; journal de ressources après reprise réussie|
|Interruptions successives (curseurs 100 puis 200)|Reprise idempotente, une seule opération, 250 parties, backend sqlite_v1|
|Lecture KV sous `migration_lock`|`consumer_suspended` sur get/set|
|Reprise après decodeMemory volatile|Le détail scellé est réutilisé ; plus de faux `journal_conflict`|

## Passe 4 · reprise de l’espace sans jeton en mémoire

Depuis `artifacts/mobile`, exécuter sous Node 24.19.0 le fichier `node --experimental-strip-types --import ./scripts/register-tsx-loader.mjs lib/gameLibrary/sqlite/__tests__/recovery04.test.ts`. Les huit cas sont également inclus dans `npm run test:game-library-sqlite`. SQLite utilise des fichiers temporaires synthétiques. Aucune session réseau.

| Cas | Interruption ou conflit | Preuve demandée et observée sous Node |
|---|---|---|
| 1 | Quota KV, puis arrêt après commit du score | Aucun succès partiel, route bloquée, dossier récent conservé après rollback. Après reprise, égalité des documents et du score, PGN avec commentaire et variante. Un événement intercalé avant commit invalide la comparaison sous verrou et survit. |
| 2 | 101 parties, processus indépendants tués par SIGKILL après un lot, après publication, après écriture KV puis après finalisation | SQLite et KV synthétique sur fichier, aucun jeton ni archive transmis. Même identifiant, curseur 100, générations 1 et 2, phase documents en attente après publication. Après la dernière mort, preuve terminée, intention levée, égalité de tous les documents et source intacte. |
| 3 | Modification des préférences avant confirmation puis après préparation, interrogation par un autre propriétaire | Conflit refusé, valeur tardive conservée, statut initial scellé au curseur zéro, mauvais propriétaire rejeté. |
| 4 | Budget disque injecté à zéro, puis manifeste de sécurité inaccessible | Blocage, intention intacte et génération initiale conservée. |
| 5 | Même budget puis fragment cible altéré | Digest refusé, aucune publication. |
| 6 | Invité → A → B → A → invité, réouverture hors ligne avec jeton expiré | Archives complètes des comptes comparées aux sources, projection du lecteur vérifiée champ par champ, dossiers distincts, ancien store invalidé, zéro envoi. |
| 7 | Création, renommage, hiérarchie, déplacement, ajout, retrait de dossier sans perte de parties et suppression explicite de partie | Après réouverture, vérification exacte des identifiants supprimés, de l’extension, des annotations, du PGN et du champ nul. Zéro écriture historique. |
| 8 | SIGKILL pendant la transition d’espace | Après redémarrage, propriétaire et époque précédents, liaison SQL exploitable. |

Le cas 1 utilise le store de score et une seconde base SQLite sur fichier derrière une ouverture Expo substituée. Il inclut maîtrise, lot mensuel d’événements et sessions, préférences et répertoire. Le cas 2 simule la durabilité KV par un fichier JSON réécrit après chaque écriture. Il ne simule ni déchirure du fichier ni perte du disque. Les tests de quota et de disque sont des injections. Le score n’a pas subi de SIGKILL pendant son propre commit. Le cas 6 emprunte la branche isolée de CloudSyncEngine avec auth et transport mémoire.

### Décision de reprise

- Lire `workspaceRestoreStatus` avant d’ouvrir le store isolé. Un statut sans intention indique seulement l’absence de ce journal. Le contrôle normal de la route reste obligatoire.
- Si l’intention est valide, reprendre explicitement avec les mêmes espaces et ports. Les segments privés et le journal remplacent le jeton de l’appel initial. Ne pas réimporter un fichier différent.
- En cas de quota ou de manque de disque, préserver les deux images et attendre des ressources suffisantes. En cas d’identité incertaine, exiger le retour à la liaison vérifiée. Un changement d’époque requiert une résolution explicite.
- En cas de copie absente, tronquée, illisible ou de digest divergent, garder la route fermée. Une remise à disposition contrôlée des octets de même empreinte nécessitera un outil dédié. Aucune réparation automatique.
- Face à un troisième contenu, garder les versions en conflit et demander une décision de rapprochement. Ne jamais annoncer la réussite sur le seul pointeur publié. Voir le [rapport](lot02c-readiness-report.md) pour les limites inter-moteurs.

## Passe 5 · diagnostic de démarrage et mutations

- `runStorageMigrations` appelle `inspectDurableStorageBarrier` avant le routage legacy. Une intention de restore / prepare non publié produit `StartupBlocked` avec `diagnosis` FR/EN (`recoverable`, `publication_uncertain`, `owner_mismatch`, etc.). Aucune reprise automatique, aucun reset.
- Le cas 7 de recovery04 utilise désormais des mutations ciblées (même génération). Les tombstones et extensions restent vérifiés via backup live. Ordonnancement des tombstones comparé après tri.
- Nouveaux tests : `storageCoordination.test.ts`, `pass5MutationPerf.test.ts`, `pass5ScaleBench.test.ts`, `androidRehearsalPrep.test.ts`.

## Passe 6 · frontiers physiques et session rehearsal

- `maybeForceCloseAt` accroché dans `workspaceRecovery` (prepare, publish, score, finalize). `verifyIndependentlyAfterReopen` lit barrière + route sans reprendre.
- `MigrationLabKind` / `rehearsalKind` : `android_product_rehearsal` (package isolé + sceau `fixture.02c` uniquement).
- `ensureProductRehearsalSession` : migration synthétique si besoin, injection store, rapport anonymisé.
- Boot : `fixture.02c` ne bloque plus `runStorageMigrations` lorsque `isProductRehearsalRuntime()` ; sinon toujours `StartupBlocked('interrupted')`.
- Tests : `pass6RehearsalPrep.test.ts` (variante, gates, session boot Node). Suite `game-library-sqlite` 120/120.

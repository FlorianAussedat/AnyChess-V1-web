# 02C · Protocole de copie et de publication

## Frontière de sécurité

Le chemin distribué continue à utiliser GameLibraryStore sur AsyncStorage. Aucun appel au coordinateur dans le démarrage. Le seul assemblage exécutable fourni est le laboratoire Node de `artifacts/mobile/lib/gameLibrary/sqlite/__tests__/lab02c.ts`. Il crée un fichier SQLite temporaire, installe les schémas 02A et 02B et connecte l’adaptateur transactionnel Expo à node:sqlite. Une reprise ouvre le même fichier. Le coordinateur exige conjointement Node, un KV mémoire et le sceau SQL de fixture. Le démarrage ordinaire refuse une telle base avant hydratation. Aucun paramètre de configuration ou bouton ne permet de lancer la copie sur une installation.

Le code utilise le schéma 02B dans la base du corpus. Les documents, enveloppes exactes et preuves occupent les tables existantes. Aucun changement de version du document, de PRAGMA user_version ou du marqueur applicatif. La valeur globale library.active_backend conserve async_v1 comme défaut. Le choix publié de chaque espace se trouve dans game_library_meta, génération de contrôle 0.

## Inventaire et attribution

|Représentation|Décision|
|---|---|
|Clé active anychess.gameLibrary.v1, JSON direct|Lire v1 plate ou v2 avec dossiers. Une absence exige une lecture null et une énumération concordante. Chaîne vide et JSON invalide sont refusés. Une bibliothèque vide valide suit le protocole de publication complet.|
|Racine shared-documents, blocs literal ou deflate|Vérifier manifeste, limites, longueur et hash de chaque bloc, longueur et hash cumulés. Décompresser un bloc à la fois. Refuser une enveloppe de plusieurs documents à la place de la valeur.|
|Ancien manifeste snapshot-chunks|Suivre la génération et les indices du manifeste, contrôler longueur, nombre, bornes et hash FNV. Un fragment orphelin ne prouve aucune bibliothèque autonome.|
|Invité ou compte sélectionné|La liaison SQL sans pending est obligatoire. Rapprocher le marqueur local et la session selon le contrat 02A. Une session locale concordante peut être hors ligne. Une génération distante étrangère bloque.|
|Espaces stationnés, ancienne copie invitée, secours cloud et sauvegardes personnelles|Inventorier les clés, conserver racines et fragments. Aucune extraction opportuniste, déduction par dernier compte ou fusion de copies. La migration d’un espace stationné nécessiterait une sélection explicite et une preuve indépendante. Les archives sur disque ne sont pas parcourues.|

Les métadonnées d’identité ne sont pas des preuves cryptographiques de provenance. Le laboratoire prépare des sources dont l’origine est connue. Tout cas non attribuable demeure hors périmètre. Le contrôle vérifie la version 2 de stockage, le moteur sqlite_v1, le schéma bibliothèque 1, PRAGMA user_version 0 et foreign_keys actif. Une restauration, une suspension de restauration, une suppression de compte en cours ou un changement d’espace interdit la publication.

## Validation métier et conservation

historicalLibrary.ts refuse notamment les clés JSON répétées, les entiers non sûrs, les identifiants absents ou dupliqués, les cycles, parents manquants, dossiers système incohérents, tombstones contradictoires, dates invalides, coups sans SAN, ordre de demi-coups incohérent, FEN structurellement invalides, variantes sans texte source, analyses incomplètes et annotations dont le type est répété. La validation ne rejoue pas une partie sur un moteur et ne certifie pas l’équivalence échiquéenne du PGN et des coups. Les limites de JSON JavaScript s’appliquent aux nombres décimaux.

Le texte source est haché en SHA-256. Le premier passage matérialise encore le texte logique puis son arbre JSON. La vérification finale compare les SHA-256 ordonnés des parties décodées sans reconstruire un second arbre. Plafond préventif de 96 Mio d’unités UTF-16 pour une valeur directe ou une racine historique, avec les plafonds propres au lecteur partagé. Une ligne native trop grande peut échouer avant tout contrôle JavaScript. Une limite de lecture, un verrou, une erreur mémoire ou un disque plein suspendent la copie. SQLITE_FULL sur le fichier SQLite de destination peut aussi traduire une limite logique.

|Projection de travail|Preuve conservée|
|---|---|
|Dossiers insérés parents avant enfants, ordre technique de tri|Enveloppe archive.0 avec version, présence des tableaux, ordre d’origine des dossiers et extensions de racine. Enveloppes suivantes pour chaque enregistrement ordonné.|
|Colonnes optionnelles nullables, révision par défaut 1, date de mise à jour par défaut import, texte absent projeté en chaîne vide|Objet JSON par élément dans archive.N. L’absence, null, les chaînes, l’empreinte historique et les métadonnées inconnues restent distinguables. Les empreintes de recherche sont recalculées séparément.|
|Coups, source, analyse et annotations dans games, game_sources et game_annotations|Texte PGN exact, provenance, objets de coups, commentaires, NAG, variantes, flèches et cases comparés champ par champ. Aucune déduplication métier.|
|Identifiant supprimé sans date ni type|game_deleted_entities avec type technique unknown et date sentinelle 0. L’enveloppe garde l’identifiant initial sans inventer un instant de suppression.|

Les enveloppes sont une preuve de l’état importé, pas une copie à relire comme état actif après édition. La conservation est sémantique au niveau JSON, sans exigence de reproduire les espaces d’encodage. Les octets d’origine restent dans le moteur historique.

## Budget disque et mémoire (pré-vol)

Avant la réservation, le laboratoire estime `recommendedFreeBytes` et le pic de décodage JSON (`migrationResources.ts`). Si un probe `freeBytes` est fourni et insuffisant, la migration refuse avec `disk_full` sans toucher au journal ni aux octets historiques. L’estimation et le premier échantillon `decodeMemory` (RSS/heap Node) sont scellés dans `detail_json` du journal. Les reprises réutilisent ce détail exact ; un écart d’époque, de remote ou de preuve scellée provoque `journal_conflict` (cas A→B→A).

Le parse JSON monolithique reste le pic dominant. Options futures si les budgets Pixel échouent : parse incrémental / streaming, réduction des allers-retours de vérification. Les sources AsyncStorage restent intactes jusqu’à un lot de nettoyage explicite.

## Transactions, preuves et reprise

1. Lire la décision avant toute consultation de la clé. Un pointeur publié exige un journal concordant, une opération recalculée et la preuve de publication. Une anomalie bloque. Une bibliothèque publiée reste lisible même si la source est devenue illisible.
2. Estimer le budget disque/mémoire ; refuser si le probe est trop petit. Réserver sous BEGIN IMMEDIATE une génération libre strictement suivante. Vérifier le propriétaire, son époque, le backend et le pointeur attendus. Refuser une réservation concurrente différente ou une génération occupée. L’identifiant est dérivé de la version du protocole, du propriétaire, du SHA-256 logique et de la cible. Enregistrer migration_lock, preparing_generation et le journal prepared ensemble (detail scellé).
3. Reprendre le curseur du journal. Un lot contient au plus 100 éléments, avec une cible de 1 Mio de JSON UTF-8. Un élément isolé peut atteindre 8 Mio. Les enregistrements, les six compteurs, le curseur, le dernier digest, la preuve batch.N et la chaîne cumulée sont validés ensemble. Le dernier commit place le journal en validating. Un échec laisse le dernier curseur validé. Un code filtré est conservé sous error.ID si SQLite permet encore l’écriture. Interruptions successives et SIGKILL reprennent sans dupliquer les lignes.
4. Fermer le fichier et obtenir une nouvelle connexion. Relire les tables par clés composées. Comparer toutes les colonnes, les enveloppes et les effectifs complets pour refuser les lignes supplémentaires. Recalculer les SHA-256 canoniques, les lots et leur chaîne. Exiger integrity_check égal à ok et aucune ligne de foreign_key_check.
5. Dans la même transaction que cette relecture, construire MigrationPublishDecision, vérifier le journal, écrire publication_proof, active_generation, active_backend et published. Vérifier encore source et identité avant COMMIT. La réservation reste liée à l’opération publiée. Un arrêt avant le commit conserve le backend initial. Après le commit le chemin de reprise ignore la clé historique. Ni ensureActiveGeneration ni l’API générique de mise à jour du journal ne permettent de publier.
6. Une modification de la source, une génération divergente ou un changement d’époque suspendent cette opération. Conserver la préparation et le diagnostic. Une nouvelle réconciliation requiert une décision explicite. La transition des espaces augmente l’époque SQL même si A revient après B. Les dépôts liés deviennent obsolètes et la présentation différée revalide son jeton.

La lecture finale est protégée par l’isolement du laboratoire et l’interdiction des écritures KV. Il n’existe pas de transaction atomique commune à AsyncStorage et SQLite. Une activation réelle exigerait le gel de tous les auteurs, y compris les processus secondaires, pendant cette fenêtre. La relecture complète sous verrou peut être longue.

## Consommateurs

|Famille|Accès du laboratoire|
|---|---|
|Bibliothèque, dossiers, recherche|bindLibrary ouvre un accès limité au dépôt par génération. Comptage, listes, pages, recherche et consultation des dossiers utilisent SQLite après publication.|
|Lecteur, analyseur|Lecture du PGN et édition ciblée via le dépôt. Présentation synchrone sous vérification du jeton. Les écrans React réels ne sont pas activés.|
|KV historique (`OpeningsCorpusKeyValueStorage`)|Dès `migration_lock` : lectures **et** écritures de la clé bibliothèque → `consumer_suspended`. Après publication (`publication_proof` / `active_backend`) : lectures également refusées. Empêche une écriture concurrente silencieuse pendant la copie.|
|Imports, restauration, sauvegarde, synchronisation et changement de compte|consumer_suspended dans le routeur labo. L’entrée normale refuse le laboratoire. Aucun snapshot monolithique périmé n’est émis.|

Les écrans et les services distants existants ne sont pas déclarés compatibles. Avant ouverture réelle, vérifier séparément tous les chemins, les stores déjà en mémoire, les notifications, les tâches concurrentes et la révocation des travaux différés. Ne jamais reprendre via une ancienne copie après une édition SQL.

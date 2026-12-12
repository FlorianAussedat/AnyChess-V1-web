# 02A · Contrat de démarrage

Champ d’application — entrée normale et bouton Réessayer de artifacts/mobile/app/_layout.tsx. Chemins relatifs à artifacts/mobile/lib. La lecture du marqueur, l’inspection et le diagnostic ne lancent aucune conversion de données historiques.

## Séquence réelle

1. Le composant racine charge les polices, installe la protection des PGN et garde le navigateur métier démonté. Le client cloud est construit à l’import, son cycle réseau reste détaché. Les deux chemins de démarrage appellent startLocalWorkspace. Une tentative démontée ne peut plus activer les écrans.
2. runStorageMigrations lit directement les clés physiques d’AsyncStorage, avant le filtrage par la façade du corpus. Une erreur native remonte. Vérifier le marqueur avant toute ouverture susceptible de créer une base. Le marqueur applicatif est indépendant de la version des documents, de meta.engine et de PRAGMA user_version.
3. Vérifier le propriétaire actif et la session locale sans réseau. Contrôler journal de restauration, staging, suspension, intention de remplacement et téléchargement communautaire. Sur React Native, inspecter le répertoire Expo SQLite avant ouverture. Refuser une base courante absente ou de taille nulle, un fichier annexe isolé, ou une prétendue installation vierge contenant une autre base AnyChess.
4. Ouvrir SQLite, activer et relire les FK avant transaction. Contrôler DDL et identité SQL. Hors restauration interrompue, comparer index, dossiers, relations, cycles, fichiers, corps PGN, suppressions et documents JSON. Relire les clés synchronisables locales par le lecteur de blocs. Les documents sont lus successivement, chaque document est encore matérialisé. La durée augmente avec le corpus.
5. Revérifier propriétaire et version. Seule une installation vide peut être initialisée en v2. Pour une installation v2 qualifiée, créer si nécessaire la liaison SQL et la relire dans la même transaction. Aucun passage 0 → 1 → 2. Les données de secours et fragments restent en place.
6. Appeler runPersonalBackupBootGate. Si un journal valide existe, laisser le coordinateur historique terminer ou rétablir la copie de sûreté avec ses contrôles de propriétaire et de digest. Dans ce seul cas, l’inspection du corpus potentiellement partiel est différée et rejouée après reprise. Un journal restant ou une reprise refusée interdit l’activation. Une suspension cloud valide reste prioritaire.
7. Charger les sessions d’activité et les préférences. Les préférences de démarrage sont lues sans matérialiser des valeurs par défaut sur disque. Recontrôler session, propriétaire et liaison SQL. Autoriser ensuite navigation, cycle cloud, hydratation de session et réconciliation des traductions. Les stores métier paresseux ne sont accessibles par navigation qu’après cette barrière.

## Décisions

|Observation|Décision automatique|
|---|---|
|Aucune clé, aucun corpus ni contrôle SQL et aucun autre fichier métier détecté|Initialisation technique, marqueur 2 relu, liaison invité. Une panne avant la liaison laisse une v2 à recontrôler.|
|Marqueur absent avec données|Blocage marker_missing. Ne déduire ni une installation vierge ni un propriétaire à partir d’une date.|
|0 ou 1 explicite|Blocage version_0 ou version_1, même si le corpus paraît petit.|
|2|Éligible aux contrôles suivants, aucune réécriture de version.|
|Entier futur|Blocage future. Aucune rétrogradation.|
|Chaîne vide, suffixe, signe, espace, zéro initial ou entier non sûr|Blocage marker_invalid. Une clé énumérée dont la lecture renvoie null est illisible.|
|Erreur native ou accès refusé|Blocage marker_unreadable, read ou unavailable selon l’étape et la cause.|
|Clés historiques du corpus dans AsyncStorage, y compris en présence de SQL|Blocage legacy en v2. Conserver les deux sources indépendamment.|
|Session étrangère, espace SQL divergent, transition de compte en cours ou invité sans preuve|Blocage owner. Ne pas afficher une bibliothèque vide.|
|Journal illisible, staging orphelin, téléchargement communautaire actif|Blocage invalid ou interrupted. Aucune compensation automatique du téléchargement.|
|Erreur de capacité ou d’intégrité|Affichage du code sûr. Une donnée inconnue n’est jamais comptabilisée comme absente.|

## Isolation et limites transactionnelles

L’identité logique stable est l’ID d’espace existant ou la valeur réservée guest. En v2, un compte exige un marqueur actif explicite et une session locale concordante (utilisateur, email de type texte et jeton non vide). La session seule ne suffit jamais. Une absence de propriétaire sans liaison existante ni copie invitée concordante ne permet pas de s’approprier un corpus ou des documents synchronisables. Un ancien marqueur 0, 1 ou absent avec contenu est bloqué avant attribution.

Dans meta, workspace.control.v1 contient version, owner et pending. Pour le moteur applicatif, la transition inscrit la destination en attente avant le remplacement des documents. Elle contrôle le propriétaire précédent, écrit et relit l’identité active puis valide la destination dans SQLite. Les écritures du répertoire vérifient le propriétaire avant et après le travail, dans la transaction. La synchronisation contrôle la liaison avant lecture distante et envoi. En cas de panne, ne pas choisir automatiquement entre les espaces. Le contrôle SQL est une liaison de l’espace actif, sans copie de secret ni partition physique des lignes. Il ne remplace pas un historique de provenance par enregistrement.

Expo utilise une connexion privée, une file par instance, BEGIN IMMEDIATE et un adaptateur de transaction limité au rappel. Les appels imbriqués sur cet adaptateur participent au même commit. Toujours utiliser le paramètre de transaction dans le rappel. Attendre une opération sur la connexion extérieure dans ce même rappel bloquerait la file. Les autres connexions dépendent des verrous SQLite. Aucune atomicité commune à SQLite, AsyncStorage et au serveur. Les bases score conservent leur schéma et leur isolation.

## Récupération explicite

L’écran de blocage présente une raison fixe et le bouton de nouvelle tentative. Le diagnostic ne dépend pas d’une écriture de journal dans AsyncStorage. Aucun contenu dans le diagnostic, aucune clé propriétaire, chemin, email ni jeton n’est affiché. Les causes distinguées comprennent quota, full (ENOSPC), capacity (SQLITE_FULL ambigu), large, locked, memory, sqlite et unknown. Une erreur native générique ne permet pas d’affirmer que le disque est plein.

En cas d’incident transitoire, vérifier la disponibilité du stockage et réessayer. En cas de blocage persistant, relever le code et demander une récupération assistée. Préserver l’installation, les deux moteurs, les journaux et les archives. Aucun reset, changement manuel de marqueur, ancien binaire, purge ou resynchronisation forcée. Toute intervention ultérieure exige identification de l’espace, inventaire vérifié, copie indépendante et décision explicite. Ce lot ne fournit aucun outil d’arbitrage de sources.

## Attribution vc30 et faux blocages

- Une liaison SQL guest sans transition, une identité locale invitée et des projections concordantes autorisent les PGN. Un compte précédemment garé peut coexister. Une génération appartenant à un tiers bloque.
- En v2 avant liaison, une sélection explicite guest sans trace de compte et sans enveloppe contradictoire suffit. Si une enveloppe existe, exiger ownerId et origin guest et la concordance des documents métier actifs, y compris les corps détachés. Une copie de compte également concordante rend la provenance ambiguë. Seules les racines workspace terminées par .v1 sont des espaces. Les fragments .chunks ne constituent pas des comptes.
- Un espace sans contenu métier, hors préférences, peut être initialisé sans trace de compte ou avec une sélection explicite guest. Un ancien compte déconnecté avec données actives ne devient pas invité par disparition de son jeton. Une session locale concordante reste lisible hors réseau avec un jeton expiré et avec ou sans renouvellement disponible.
- Faux refus possibles à instruire sur copie indépendante — invités sans marqueur actif ni enveloppe, copie garée antérieure aux dernières modifications, profil local isolé, anciens coffres de PGN ou enveloppes sans origine, comptes partageant les mêmes données, session incomplète, double corpus, répertoire Expo non accessible, base v2 jamais matérialisée, fragments manquants, document trop grand, journal ancien ou projection incomplète. Conserver les preuves. Ne pas reconstruire automatiquement un propriétaire à partir de la dernière connexion.

## Revue des 18 appels de transaction

|Sites hors tests|Chemins indirects contrôlés|
|---|---|
|openingScore/store, 6|Reconstruction et mise à jour de projection, insertion, fusion avec reçu et curseur, acquittement et génération utilisent le paramètre local db. Les projections après insertion durable sont hors transaction, dans la file du propriétaire.|
|openingsCorpus, 5|Schéma, vidage explicite, remplacement, projection et retrait de l’index propagent le handle aux lecteurs, aux corps et aux opérations imbriquées. Aucun vidage au démarrage.|
|OpeningsCorpusKeyValueStorage, workspaceControl, SqliteRepertoireStorage, 3|Lecture-modification-projection, comparaison de liaison et contrôle avant/après écriture. La clé active emprunte le backend de repli hors SQL. Les notifications suivent la transaction.|
|runStorageMigrations, 3 et CloudSyncEngine, 1|Inspection, liaison, secours et contrôle après remplacement. Les vérifications externes lisent le KV physique. recordWorkspace imbriqué reçoit tx. Le changement de compte suspend la gestion locale et les nouvelles synchronisations pendant la bascule.|

Aucune attente identifiée sur la file extérieure depuis ces rappels. Une nouvelle réentrée sur le mauvais handle resterait dangereuse. Les opérations imbriquées partagent le sort du parent, sans savepoint. Même interceptée, une erreur imbriquée interdit le commit. Un rollback défaillant invalide la connexion, refuse les travaux en attente et permet une réouverture au prochain accès au singleton ou au journal de score. Ne pas rejouer implicitement l’écriture échouée.

## Consultation de secours

Le sélecteur français/anglais et le code restent utilisables sans préférences. La consultation sur demande vérifie à nouveau la version, l’identité, la génération et les journaux, exige une base déjà ouverte et liée, valide le corpus et relit un PGN sélectionnable par page. Aucun démarrage de moteur, écriture de document, export automatique ou accès distant. Une bibliothèque de parties invalide peut ainsi laisser les ouvertures consultables. Sans liaison certaine ou en présence de projections contradictoires, seules les consignes de conservation restent disponibles. La reconstruction, l’arbitrage des deux sources et la reprise des transitions inachevées nécessitent une copie vérifiée et un choix explicite au lot 02C.

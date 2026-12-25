# Stockage, continuité de service et Supabase

[Retour au bilan](README.md) · [Repères Git](historique.md) · [Sondes](mesures.md)

Les exemples sans préfixe se rapportent à **9** et partent de `artifacts/mobile`. E désigne une expérimentation en branche. « Présent » signifie que le code existe. « Mesuré » précise le dispositif. Un document de recette ou une valeur de configuration ne constitue pas une garantie en exploitation.

## 1. Une transition en plusieurs couches

|Couche|Où se trouve la vérité aujourd’hui|Preuve et limites|
|---|---|---|
|Ancienne application M|Adaptateur de clés, documents métier, cloud|Comparer `lib/storage` sur M avec 9. Les répertoires de 9 ne décrivent pas le binaire public.|
|Ouvertures sur 8/9|La façade affecte les clés de corpus à SQLite, les autres au stockage de clés|9, `lib/storage/AsyncKeyValueStorage.ts:253`, `lib/openingsSqlite/OpeningsCorpusKeyValueStorage.ts:49–80`. L’interface commune n’offre pas de transaction distribuée.|
|Corpus SQL|Tables meta, folders, files, sync_deleted, kv_docs|9, `lib/openingsSqlite/schema.ts:4–46`. Certaines données restent des JSON. `openingsCorpus.ts:127–175` sérialise et reconstruit des projections. Mesurer les reconstructions globales.|
|Bibliothèque active de 9|Document logique gameLibrary.v1|9, `lib/gameLibrary/GameLibraryStore.ts:88,108–179`. Comparaison à la baseline brute et sérialisation de l’ensemble. Une modification locale garde un coût lié au corpus.|
|Dépôt bibliothèque 02B|Destination SQLite construite à côté de l’ancien chemin|9, `lib/gameLibrary/sqlite/schema.ts:8–148`. Sept tables dont jeux, dossiers, sources, annotations, suppressions et journal. Index par dossier, empreintes, joueurs et référence externe. Les tests de dépôt passent. `migrationContract.ts:278–329` décrit la publication future. Le schéma installé ne sélectionne pas à lui seul le backend.|
|Score d’ouverture|Journal, conflits et projections, état de restauration|9, `lib/openingScore/schema.ts:3–42` et `store.ts:22–49,126`. Ne pas recalculer les compteurs officiels depuis les seules statistiques visuelles. Le journal constitue une autre frontière de commit.|
|Statistiques et historique|Métadonnées, lots et identifiants de session|9, `lib/openingStats`, `lib/cloud/syncableKeys.ts:18–35`. Inclure les clés dynamiques, changements de révision, suppressions et exercices hors ligne dans l’inventaire.|
|Stockage de documents partagés|Certaines clés de synchronisation et snapshots deviennent racines et blocs, éventuellement compressés|9, `lib/storage/sharedDocuments.ts:18–39,119–192,269–286`. Taille de partie 64 × 1024 unités et seuil inline 4 096. Le nombre de clés, le volume logique, les blocs physiques et l’espace réellement libre sont quatre mesures différentes.|
|Migration 02C, laboratoire et répétition|Sur descendants expérimentaux, générations, copies sources, publication et récupération|E, `lib/gameLibrary/sqlite/migrationCoordinator.ts:136–168,249,400`, `migrateExistingLibrary.ts`, `workspaceRecovery.ts`. Évaluer la place nécessaire aux deux générations, journal et index. Ne pas assimiler une fixture migrée à une bibliothèque historique d’utilisateur.|
|Preview P|Deux options de compilation désactivées avec armement distinct à l’exécution|P, `lib/gameLibrary/sqlite/previewLibrarySqliteActivation.ts:10–11,40–69,106`. Vérifier les deux états sur le téléphone. L’ancien blob et le flux paginé ne doivent jamais accepter simultanément des écritures concurrentes de bibliothèque.|
|SQLite Essai E|Entrée dédiée, base invitée et espaces par propriétaire, magasins liés à une session|E, `lib/sqlitePreview/{accountSession,ownerSessionContext,ownerPrivateStores,guestAccess,guestBackupSession}.ts`. Chemin de validation autonome. Aucune preuve que ce mécanisme a déjà converti le parc Stable ou Preview.|

### Démarrage et risque de perte

**P1 conditionnel sur 8.** `lib/storage/schemaVersion.ts:29–33` traite certains échecs de lecture comme la version 0. `migrations.ts:27–51` passe par 1, retire les anciennes clés puis vide le corpus avant inscription de la version 2. Une panne transitoire de lecture suivie d’écritures possibles peut réexécuter un reset. Le code est confirmé. Aucune perte réelle n’a été recherchée sur appareil. Ne pas réutiliser ce chemin pour une mise à jour d’utilisateurs. Si un corpus non vide a été touché, ouvrir un incident P0 et préserver les fichiers.

**Correction déjà présente sur 9.** Le registre de `migrations.ts:3–5` est vide. Le démarrage inspecte et peut s’arrêter sur un état ambigu, voir `runStorageMigrations.ts:121–159,219–256` et `app/_layout.tsx:215–232`. La récupération de sauvegarde précède l’hydratation cloud. C’est un point fort à conserver. Le document `docs/0.0.9/storage-audit.md` décrit des défauts antérieurs à #228. Ne pas les déclarer tous actifs sur la foi du texte. Recette minimale : installation vierge, marqueur absent avec contenu, marqueur illisible, base verrouillée, restauration en cours et version future inconnue. Dans les cinq derniers cas, aucune initialisation destructive.

### Transactions et ordre

L’adaptateur `lib/openingsSqlite/ExpoOpeningsSqlDatabase.ts:97–108` emploie BEGIN IMMEDIATE, COMMIT et ROLLBACK. Utiliser la transaction reçue par le rappel. Repasser sur la même file extérieure depuis le rappel peut s’attendre soi-même. Le dépôt le rappelle à `SqliteGameLibraryRepository.ts:1446`. Distinguer la version de l’application, le marqueur de stockage, PRAGMA user_version, library.schema, le backend actif et la génération métier. Ce sont des décisions indépendantes.

Le problème systémique est la coexistence de plusieurs points de confirmation. Les sondes sur activités et puzzles dans [les mesures](mesures.md) montrent respectivement une publication mémoire sans acquittement et une perte de mise à jour concurrente. Une file par appel à setItem n’englobe pas une lecture préalable. Uniformiser le contrat de mutation par agrégat. Garantir une révision, un propriétaire, un identifiant d’opération et un résultat distinguant différé, confirmé, refusé ou en échec.

### Sauvegardes et restauration

- **Fichier personnel de 9.** `lib/personalBackup/types.ts:13–23` borne le nombre de documents à 2 000, un document à 16 Mio, le compressé à 32 Mio et le décompressé à 48 Mio. Le plafond théorique de 200 000 parties n’est pas une capacité garantie. Les octets peuvent bloquer bien avant. Tester un document de 16 Mio ± 1, un corpus mixte volumineux et un appareil sans place pour la copie temporaire. L’intégrité d’un fichier ne garantit ni sa confidentialité ni sa remise à l’utilisateur.
- **Restauration historique.** `restoreBackup.ts:316–336,410–487,519–552` met le cloud en attente, prépare des copies et progresse par étapes journalisées. Les écritures séquentielles ne sont pas un commit unique. Imposer un oracle après chaque interruption : ancien ensemble complet ou nouvel ensemble complet, jamais une synchronisation du milieu de restauration. Test personnel local 25/25, sans preuve de résistance à une coupure native.
- **Descendants D1–D7.** `docs/0.0.9/lot-d1-physical-diagnostic.md:28,49,70` distingue le réglage de 32 Mio de la limite effective inconnue. Les rapports D2 et D3 décrivent un transfert précédemment bloqué par les métadonnées et 39 blocs non référencés après 40 réécritures différentes. Ce sont des constats historiques. D4 prévoit la reprise de collecte limitée aux anciens blocs prouvés sans référence. Ne pas purger sur simple ancienneté. Contrôler aussi les changements de #244 absents de l’ascendance de E.
- **SQLite Essai.** `guestBackupSession.ts:141–181` ferme, restaure, réassocie et recharge avant de reprendre. Un échec après échange peut engager le rollback. Tester état avant/après remplacement, reprise au lancement, sauvegarde d’un autre propriétaire, mauvais espace, génération obsolète, WAL et coupure pendant le rollback. Une validation de manifeste seule ne prouve pas la présence des derniers coups, annotations et scores.

## 2. Contrat cloud observé en lecture seule

Instantané du **23 décembre 2026** selon l’horloge SQL du projet de production désigné dans `docs/0.0.9/v009-supabase-missing-migrations-runbook.md` sur P/E. Lecture du catalogue, tailles agrégées, inventaires des migrations et fonctions. Aucune lecture de payload, email, sauvegarde, journal utilisateur ou clé. Aucun appel métier, déploiement, DDL ou DML.

|Contrôle|Observation|Conséquence|
|---|---|---|
|Tables publiques signalées par le connecteur|Seulement user_documents, RLS indiquée active. Colonnes user_id, doc_key, payload, updated_at, deleted_at, revision confirmées au catalogue.|Le contrat documentaire de base est plausible. La valeur de comptage estimée du connecteur n’est pas utilisée pour compter des utilisateurs.|
|Fonctions SQL publiques des familles workspace, library_sync, opening_score, community et backup|Aucun nom correspondant dans pg_proc au relevé|Ne pas activer les parcours qui attendent ces RPC sans vérification de chaque signature et test en staging.|
|Migrations enregistrées|Une entrée visible pour les avatars privés|Le journal ne suffit pas à reconstruire l’existant. La table documentaire existe indépendamment des huit scripts préparés. Ne jamais rejouer aveuglément le dossier.|
|Fonctions Edge|delete-account v1, auth-confirm v6, pgn-translate v1 actives|Présence confirmée, parité exacte avec le code et comportement de bout en bout non vérifiés.|
|Volume PostgreSQL|12 908 211 octets pour la base, dont 1 097 728 pour la relation user_documents avec dépendances physiques|Mesure ponctuelle, ni facture ni allocation par joueur. Aucun historique d’egress, stockage objet ou trafic de fonctions obtenu.|

### Huit scripts préparés sur E

Chemins sous `supabase/migrations-prepared/`. Les sept premiers existent déjà sur 9. Le relevé n’autorise pas leur application.

|Fichier|Décision avant activation|
|---|---|
|0.0.7-user-documents-revision.sql|Colonne présente. Vérifier type, valeurs, contraintes et compatibilité avec les anciens clients.|
|0.0.8-user-private-backups.sql|Table distincte absente du relevé. Tester inventaire, chiffrement éventuel, rétention, restauration et suppression de compte.|
|0.0.8-publish-workspace-generation.sql|Tester publication conditionnelle et rejet de l’ancienne génération sur deux clients.|
|0.0.8-replace-user-workspace-atomic.sql|Tester remplacement avec rollback et intervention d’un second appareil.|
|0.0.8-community-repertoires.sql|Vérifier le périmètre publié, retrait, compteurs, signalement et suppression des métadonnées privées.|
|20261211215014_opening_score_events.sql|Tester conflits d’identifiant, doublons, interruption après accusé et projection reconstruite.|
|20261211222759_opening_score_workspace_replace.sql|Exiger le contrat précédent et le remplacement cohérent avec les documents.|
|20261218120000_library_sync_events.sql|Seulement après contrat de génération et migration locale validés. Démontrer pagination, reprise, conflits et suppressions.|

**Confidentialité.** `supabase/user_documents.sql:16–21` exprime la règle par propriétaire. Les scripts préparés prévoient également RLS, par exemple sauvegardes ligne 35 et bibliothèque ligne 18. Une règle dans Git et un indicateur RLS ne certifient pas les permissions déployées. Valider en environnement isolé avec comptes synthétiques les parcours autorisés, la séparation des utilisateurs, les objets privés, l’effacement de compte, l’export personnel et le consentement à publier des parties. Vérifier aussi les champs des PGN transmis au service de traduction et les diagnostics. Ne jamais inclure les parties réelles dans les traces de recette.

### Synchronisation, hors ligne et coût

Sur 9, `lib/cloud/SupabaseCloud.ts:457,515–557` lit les documents ordonnés par clé par pages de 1 000 avec offset et sélectionne le payload. La pagination borne le nombre de lignes, pas leur poids. L’accumulation dans un tableau et les insertions/suppressions concurrentes demandent un test de ligne manquée ou répétée. Comparer à un curseur stable par révision avant de changer le protocole. Sur E, `lib/gameLibrary/sqlite/librarySyncProtocol.ts:11,163–190` prévoit un autre flux par événements de 50, lié au propriétaire et à la génération. Ne pas le confondre avec la pagination documentaire.

Le rapport `v009-pixel-vc31-backup-sync.md:25–40` décrit une synchronisation documentaire partiellement réussie malgré l’échec du score. #237 sépare ces résultats sur le chemin ultérieur. Présenter à l’utilisateur quatre états indépendants : enregistré localement, envoyé au compte, inclus dans une sauvegarde vérifiée, partage public éventuel. Une modification locale doit rester disponible après une déconnexion, une perte réseau, une limitation de débit ou un succès serveur suivi d’un échec du commit local.

**Référence de capacité**, [facturation Supabase](https://supabase.com/docs/guides/platform/billing-on-supabase) et [bande passante](https://supabase.com/docs/guides/storage/serving/bandwidth), consultées via le moteur documentaire Supabase. Offre Free de référence, abonnement réel non attesté. 500 MB de base par projet, 1 GB de fichiers, 5 GB de trafic sortant non mis en cache et une enveloppe distincte de 5 GB en cache, 50 000 utilisateurs actifs mensuels, 500 000 invocations de fonctions. Vérifier l’agrégation au niveau organisation avant toute projection. Le journal public des changements n’a pas pu être chargé (HTTP 403).

- Scénario en unités décimales, 100 utilisateurs × 2 MB de documents × 30 téléchargements complets = **6 GB** non cachés par mois, hors score, sauvegardes et traduction. Ce volume dépasserait 5 GB avant d’approcher le seuil d’utilisateurs. Ce n’est pas le trafic mesuré.
- 100 utilisateurs × 2 MB actifs + 100 × 4 copies de 1 MB = **600 MB** si tout réside dans PostgreSQL, avant index et sans supposer de compression. `lib/cloud/privateCloudBackups.ts:24–30,122–153` prévoit 7 jours, 4 semaines et un maximum automatique de 14, avec exceptions manuelles et conservation permanente. L’espace objet n’augmente pas le quota PostgreSQL.
- `supabase/functions/pgn-translate/index.ts:12–14,186–204,222` borne les lots et gère le débit. La facture éventuelle du prestataire de traduction est distincte. Suivre caractères, cache et réessais en plus des appels Edge.
- **Conclusion** : empreinte actuelle de base compatible avec le plafond de référence au relevé. Viabilité globale non établie. Avant élargissement, relever quotidiennement octets sortants par fonctionnalité, stockage des sauvegardes, taille des 95e percentiles, échecs, temps de synchronisation et rétention. Proposer des seuils internes à 60/80 % avec réduction des transferts facultatifs avant d’interrompre les écritures essentielles.

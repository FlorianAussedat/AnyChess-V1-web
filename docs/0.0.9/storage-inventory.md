# Inventaire au commit 9ee178c

Périmètre applicatif mobile et adaptateurs web du dépôt. Les tables distantes décrivent les contrats dans supabase/*.sql et migrations-prepared, sans inspection des environnements. Sources locales sous artifacts/mobile/lib. Les volumes sont des facteurs de croissance, pas les tailles du téléphone.

## Lecture de la matrice

Préfixer les clés par `anychess.`. Les suffixes v1/v2 identifient les clés, le contenu peut avoir évolué séparément. Données locales disponibles hors ligne sauf mention contraire. Chaque ligne hérite de la portée, de la synchronisation et de la procédure de récupération de son code.

- **D** — Document de l’espace actif (invité ou compte), clé sans identifiant de propriétaire. Isolation logique par cloud/accountSpace.ts, stationnement et changement de compte. Copie synchronisable vers user_documents pour compte connecté, incluse dans les documents des fichiers v1/v2 et archives privées si collectée. Restauration via validation, staging, application et relecture du lot entier. Une valeur null est admise. Une clé fixe manquante est refusée par validateBusiness.ts. Tester les vrais anciens fichiers dont le registre était plus court.
- **L** — État local du terminal, potentiellement visible après changement d’utilisateur. Hors liste de synchronisation et de sauvegarde personnelle. Relire sur place ou recréer manuellement. L’effacement de l’installation le compromettrait.
- **R** — Contrôle ou secours local, hors fichier personnel et hors documents synchronisés. Utiliser uniquement avec le propriétaire et la phase correspondants. Une copie sur le même appareil ne protège pas de sa perte.
- **A** — AsyncStorage, JSON sauf précision. Pour D fixe et racines de snapshots, format physique partagé ou ancien JSON. **O** — SQLite natif anychess_openings_v1.db, moteur mémoire dans le chemin non React Native. Les lignes O ne sont pas garanties durables sur web. Le fichier SQL lui-même n’est jamais embarqué dans la sauvegarde.

## Données métier

|Portée et support|Clés ou tables|Format, cycle, volume et risque particulier|
|---|---|---|
|D O|repertoire.v2, repertoire.body.{fileId}.v1, folders, files, sync_deleted, kv_docs|Arbre v2, résumé JSON, texte PGN incluant variantes/commentaires, enveloppe par fichier v1 et suppressions. Réécriture complète à la sauvegarde. Deux copies SQL du texte. Vérifier correspondance des corps, parents, ordre et suppressions après restauration.|
|D O|openingLineMastery.v1, openingReviewLineActivation.v1|Cartes de lignes, connaissance, révisions, compteurs et activation SRS. Croît par fichier/chemin, clés orphelines possibles après édition. Rattacher aux mêmes identifiants.|
|D O|openingEnrichments.v1, openingFolderSheets.v1|Tags, favoris, empreintes, fiches et suppressions par fichier ou dossier dans kv_docs. Texte libre et liens sensibles aux changements d’ID.|
|D O|openingStats.meta.v1, openingStats.batch.{AAAA-MM}[.pN].v1|Métadonnées, tombstones, mois et parties de lots, tentatives historiques. Croissance pluriannuelle, vérifier toutes les parties annoncées. Ne pas confondre avec le journal de score.|
|D A|gameLibrary.v1|Ancien objet v1 plat, objet actuel **v2** avec folders, games et syncDeletedIds. PGN brut facultatif, variantes, coups, FEN, empreinte, source et annotations disponibles. Une modification réécrit le document entier. Vérifier empreinte et texte, y compris parties identiques annotées différemment.|
|D A et RAM|gameLibrary.v1, gameLibrary/types.ts, saveReaderGameToLibrary.ts|Une analyse enregistrée peut conserver une partie sérialisée. includeEvals et includeBest désactivés dans ce parcours. validateGameLibrarySnapshot retire analysis. Les lignes Stockfish en mémoire ne sont pas récupérables via le fichier. Risque de confondre sauvegarde de partie et résultat moteur.|
|D A|pgnCommentTranslations.v1, pgnTranslationQueue.v1|Traductions par ancre et tâches par ID. Croît avec langues et commentaires, travail différé hors ligne, vérifier les ancres et empêcher les reprises doubles.|
|D A|continueLine.recent.v1, openingQuiz.records.v1, move-naming.session60.v1, play-move.session60.v1, blind.memoryRecords.v1|Chemins récents par dossier, records par difficulté ou mode. Mis à jour à l’exercice, surtout petits agrégats. Dernière valeur et références à contrôler.|
|D A|puzzles.history.v1, puzzles.streaks.v1, chessCulture.history.v1, chess-culture.feedback.v1|Historique puzzles plafonné à 200, séries par niveau, culture à 2 000 questions, avis par question. Rotation métier antérieure à l’export irréversible.|
|D A|endgameTraining.v2, theoreticalEndgame.v2|Progression et historique d’entraînement versionnés. Croissance avec les exercices. Garder les références aux banques et tester les anciens formats.|
|D A|preferences.user.v1, profile.user.v1|Options utilisateur et profil, petits objets remplacés. Restaurer les valeurs compatibles, sans rétablir les identifiants de connexion ni le fichier avatar.|
|D A|community.downloads.v1, community.pendingDownloadCounts.v1|Provenance et compteurs en attente. Croissance par copie ou incident réseau. Répertoire importé ensuite autonome dans O. Vérifier les renvois et empêcher le double comptage.|
|D A|cloud.workspaceGeneration.v1|Barrière v1 de génération, clé étendue. Petit entier dans JSON. À la restauration, ne jamais abaisser la génération courante.|

**Score** — SQLite `anychess-opening-score-{owner encodé en hex}.db` par propriétaire, utilisable hors ligne. openingScore/schema.ts définit score_meta, score_events (tentative, séquence, épisode, date, mode, payload), score_event_conflicts, vue score_effective_events, score_results, score_projection_meta, score_workspace_binding, score_received_events et score_sync_checkpoint. Réception et émission incrémentales vers opening_score_events selon disponibilité, opening_score_replace_stage pour remplacement. Historique potentiellement sans borne. Les tables score_restore_state, score_restore_events, score_restore_safety, score_restore_safety_events et score_restore_safety_conflicts doublent temporairement une partie des données. Seuls les événements exportables entrent dans la pièce v2. Recalculer projections, vérifier conflits et génération après reprise. v1 laisse le score local intact. La limite d’export n’est pas une politique de purge.

## Terminal, secours et héritage

|Portée|Clés ou support|Cycle, volume, risque et récupération|
|---|---|---|
|L A|openings.treeExpanded.v1, openings.librarySortMode.v1, openings.treeUiPrefs.v1|IDs dépliés, tri texte et options de vue. Taille proportionnelle aux dossiers ou fixe. Reconfigurer les références périmées.|
|L A|parties.platformUsernames.v1, device.preferences.v1, cloud.autoSyncEnabled.v1, device.rememberedEmail.v1|Pseudos, préférences appareil/réseau, booléen texte, courriel mémorisé. Petits mais sensibles, à ressaisir.|
|L A|board.coordinatesVisible.v1, audio.voiceEnabled.v1, audio.soundEnabled.v1, preferences.defaultVoiceSpeed.v1|Booléens ou vitesse en texte, y compris anciens réglages. Distinguer du document de préférences courant.|
|L A|gameSession.v1, activitySessions.v1|Position de lecteur et carte de sessions ouvertes. Taille variable avec la partie et les activités, reprise locale seulement. Risque de contexte périmé.|
|L A|puzzles.recent.v1, mental.recent.v1, endgames.favorites.v1|50 IDs récents, séquence anti-répétition, liste de favoris. Les favoris locaux ne sont pas garantis lors du transfert.|
|R A|cloud.session.v1, cloud.activeUser.v1, account.deletion.pending.v1, cloud.signupProfile.v1|Session JSON, ID actif, demandes en attente. Petits secrets ou données personnelles. Auth distante nécessaire pour renouveler ou se reconnecter. Aucun jeton dans le diagnostic.|
|R A|avatar.pending.v1, avatar.cache.{userId}|Intention par email et data URL, cache par compte. Plusieurs images possibles. Reprendre l’envoi ou télécharger depuis le bucket avatars. Hors fichier. Perte possible avant envoi.|
|R A|cloud.status.v1, cloud.privateAutoBackupDay.v1, community.downloadJournal.v1|État de synchronisation, jour automatique, étapes et IDs de téléchargement. Vérifier propriétaire et phase avant rejeu. Le journal grandit avec le sous-arbre.|
|R A|cloud.workspace.{owner}.v1, cloud.legacyGuest.v1, cloud.guestPgnVault.v1, cloud.pgnPresence.v1|Espace stationné, invité hérité, coffre PGN et constat de présence. Jusqu’à plusieurs corpus. Réactiver seulement après contrôle des propriétaires et contenus.|
|R A|cloud.backup.{stamp}.v1, cloud.backup.index.v1, cloud.lastBackup.v1|Copies locales, index et dernier état. Racines potentiellement partagées. Relire et vérifier la copie avant retour. Index seul insuffisant.|
|R A|personalBackup.restoreJournal.v1, personalBackup.stagingDocs.v1, personalBackup.cloudHold.v1, personalBackup.keepLocalReplaceIntent.v1|Journal, **docs v1 dans une seule valeur directe**, suspension et intention de remplacement. Jusqu’à une copie complète, risque de fenêtre de lecture. Reprise bootResume selon phase, jamais depuis un autre compte.|
|R A|personalBackup.lastExport.{owner}.v1 et ancien personalBackup.lastExport.v1|Métadonnées migrées à la lecture, taille réduite. Ne permettent pas de reconstruire le fichier.|
|R A|storage.schemaVersion, storage.pool.v1.chunks.*, racines .chunks.{génération}.{index}, copies corruptBackupKey de safeParse.ts|Entier texte, blocs partagés, anciens fragments, quarantaine brute au mieux. Volume potentiellement supérieur aux données vivantes. Conserver les racines et fragments ensemble. Une erreur de lecture du marqueur impose un arrêt prudent.|
|Héritage A/O|repertoire.v1, anciens corps A, move-naming.records.v1, theoreticalEndgame.v1|Anciennes formes à reconnaître avant toute conversion. Hors liste D actuelle. Inventorier la source physique même si la façade la masque. Ne pas réexécuter la transition destructive.|
|RAM, fichiers temporaires|Brouillon analyseur, rapport partie/répertoire, LRU de parcours, sessions moteur, copies du sélecteur et pièces de partage|Durée de session ou cache OS. Taille proportionnelle aux positions, PGN ou fichiers. Recalculer ou réimporter la source. Banques embarquées et binaires livrés avec l’application, sans export personnel.|

## Hors du terminal

- **Fichier .anychess** local ou destination de partage choisie. Archive personnelle JSON v1/v2, éventuellement gzip/base64. Propriétaire du fichier responsable de sa conservation. Lisible hors ligne si disponible. Sélectionner, valider et prévisualiser avant restauration. Ni chiffrement garanti par le digest ni sauvegarde récursive.
- **user_private_backups** par compte, archive manuelle ou automatique avec métadonnées et digest. Réseau requis pour récupérer le contenu, même procédure de contrôle. Rétention et taille distinctes de user_documents (état courant par utilisateur et clé).
- **community_publications, community_download_events, community_publication_reports**. Publication versionnée par auteur, événements et signalements côté service. Taille liée au catalogue et aux téléchargements. Seules les copies locales et traces D suivent le fichier. Reconsulter le service pour la publication, sans republier automatiquement.
- **Auth, bucket avatars, données serveur et sauvegardes opérateur**. Accès réseau, droits et cycle indépendants. Aucune restauration de l’infrastructure par fichier utilisateur. Politique effective non vérifiée.

Contrôle de couverture — croiser storage/StorageKeys.ts, cloud/syncableKeys.ts (24 fixes plus clés dynamiques), cloud/accountSpace.ts, personalBackup/excluded.ts, validateBusiness.ts et les accès directs. Le registre seul omet les journaux et fichiers. Un inventaire physique futur doit signaler toute clé inconnue en nombre et octets, sans exposer sa valeur.

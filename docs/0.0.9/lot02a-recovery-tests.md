# 02A · Tests de récupération et recette Android

## Exécution reproductible

Linux, Node 24.19.0. Depuis artifacts/mobile, avec les dépendances verrouillées. Le poste avait des types de routes Expo obsolètes et le paquet expo-sqlite manquait dans node_modules. Déclarations régénérées localement à partir de app, paquet 16.0.10 rétabli après comparaison SHA-512 avec pnpm-lock.yaml. Aucune dépendance ajoutée. Seule la liste des tests dans package.json change.

```bash
node_modules/.bin/tsc --noEmit
node --experimental-strip-types --import ./scripts/register-tsx-loader.mjs --test --test-isolation=none lib/storage/__tests__/storageHygiene.test.ts lib/openingsSqlite/__tests__/openingsSqliteCorpus.test.ts lib/openingScore/__tests__/revisionScoreStore.test.ts lib/personalBackup/__tests__/personalBackupLot09.test.ts lib/storage/__tests__/startup02a.test.ts lib/preferences/__tests__/preferencesStore.test.ts lib/cloud/__tests__/previewCompatibility.test.ts
```

TypeScript réussi. Dernier passage ciblé, 108 tests réussis sur 108, 13 suites, aucune exclusion, 17,71 s. Le fichier startup02a.test.ts apporte 26 tests. Les autres couvrent notamment stockage historique, corpus jusqu’à 10 000 lignes, préférences, score, compatibilité Preview et restauration personnelle. Les tests préexistants de transition ont été remplacés par des comparaisons de conservation avec deux refus consécutifs.

|Scénario synthétique|Observation attendue et vérifiée|
|---|---|
|Vierge puis redémarrage sans réseau|Marqueur 2 uniquement au premier démarrage. Liaison invité durable. Redémarrage possible avec setItem interdit.|
|0, 1, futur, marqueur incomplet, vide, non numérique ou absent avec historique|Refus avant chargement. Comparaison de toutes les entrées KV et des lignes folders, files, kv_docs, sync_deleted avant/après.|
|Marqueur natif temporairement illisible|Aucun appel de récupération, chargement ou activation. Nouvelle tentative réussie et contenu identique.|
|Corps historique dans les deux moteurs, session étrangère, journal invalide, énumération impossible|Arrêt contrôlé, aucune publication d’une liste vide. Cas SQL seul sans marqueur conservé.|
|Quota simulé|Refus d’initialisation vierge sans faux succès. Une v2 existante peut établir la liaison SQL avec toutes les écritures KV refusées.|
|Écriture concurrente|Le premier écrivain est annulé. L’opération extérieure suivante reste validée. Un dossier parent absent déclenche une erreur FK.|
|Projection PGN|Déclencheur BEFORE UPDATE en erreur. L’ancienne enveloppe et le texte du fichier sont identiques après rollback. Une divergence préexistante bloque le chargement.|
|Propriétaire modifié pendant sauvegarde|Contrôle final dans la transaction, annulation de la modification. Un changement durable laissé en attente bloque l’ouverture suivante.|
|Échec d’ouverture et versions SQL futures|Une ouverture rejetée est suivie d’une nouvelle tentative réussie. user_version futur et moteur inconnu sont refusés.|
|Arrêts et reprises|Exceptions à cinq frontières du démarrage. Processus tués à l’ouverture, après BEGIN, après écriture et après COMMIT. Autres SIGKILL pendant la liaison SQL, après inspection, en reprise, au chargement et à l’activation. Deux réouvertures, contrôle du texte, des IDs, du compteur témoin et des suppressions. PRAGMA integrity_check réussi sur le fichier du corpus.|
|Diagnostic et préférences|Jeton témoin absent des messages. Préférences consultables sans réécrire le document. Inventaire simulé avec score isolé, annexe seule ou base courante absente refusé.|

Les processus enfants utilisent le véritable SQLite de Node et une interface asynchrone de test reliée à l’adaptateur applicatif. Les clés sont synthétiques, en mémoire, reconstruites à l’identique et interdites en écriture dans le test interprocessus. Les callbacks de récupération et d’activation de ce test sont des points d’arrêt simulés. Les tests des archives exercent séparément le coordinateur. Aucun compte réel, téléphone ou serveur Supabase utilisé.

## Suite mobile élargie

Passage intermédiaire sur les 307 fichiers de la commande test, concurrence de cinq et échéance Node de 100 s par fichier. 290 fichiers réussis, 17 signalés en échec. Ne pas confondre les fichiers isolés avec les cas individuels du passage ciblé final. Le premier lancement non borné a été interrompu sur syncResilience puis repris en mode borné. Les sorties de benchmark générées par ces commandes ne sont pas livrées.

Le test authHost.integration a réussi isolément après autorisation d’écoute locale du serveur fictif (EPERM en environnement restreint). Les seize autres noms de fichiers en échec ont été reproduits sur une extraction du commit d6b6054, avec les mêmes dépendances. Cette comparaison par fichier ne garantit pas l’identité de chaque assertion ou du délai. La suite globale reste en échec.

- Moteur, textes et écrans — whitePerspective.engine, postGameGrade.engine, navigationHubCopy, analysesLibraryUi, openingRevisionPlanNote, openingsHubLoadPerf, openingsLearnRestructure.
- Cloud — authReliability, conditionalRemote, largeRestore, pixelSignOut, storageQuota, syncResilience. Ce dernier dépasse le délai. pixelSignOut constate notamment une entrée workspaceGeneration.v1 supplémentaire à null.
- Répertoires — openingFolderTree, openingPr02Hardening, uniformReviewDraw.

## Vérifications physiques encore nécessaires

Uniquement sur un profil de test isolé et expressément autorisé. Ne jamais utiliser la bibliothèque réelle du Pixel, désinstaller, réinitialiser, saturer physiquement le disque ou rétrograder. Aucune exécution Android ou web dans ce lot.

1. Identifier la variante et la version du client disponible. Vérifier que le chemin Expo SQLite, ExponentFileSystem et la lecture de taille fonctionnent sur Android. Relever les emplacements sans publier de chemins privés. Vérifier que la base vide fraîche est distinguée d’une base manquante sur v2.
2. Préparer un manifeste synthétique indépendant par espace, dossiers, historique et score. Comparer IDs, nombres, SHA-256 des textes et suppressions avant/après chaque essai. Vérifier une installation v2 compatible vc30 en place, un invité et deux comptes factices en mode avion.
3. Injecter erreurs de lecture, CursorWindow, quota simulé, SQLITE_BUSY et ENOSPC via doubles de test. Vérifier le bouton Réessayer, la disparition du splash, les codes, aucune écriture cloud sur rejet et aucune fuite des valeurs.
4. Interrompre le processus sur les frontières ci-dessus, y compris l’intervalle entre remplacement de documents et identité active. Redémarrer deux fois. Vérifier que l’état incomplet reste bloqué et que les copies de sûreté sont intactes.
5. Forcer deux écrivains et un échec de projection. Vérifier foreign_keys, foreign_key_check et integrity_check sur l’espace synthétique. Contrôler score et corpus après reprise.
6. Mesurer temps jusqu’au premier écran, mémoire PSS, nombre de lectures, coût de décompression et blocage du fil JS aux paliers 1 000, 10 000 et 100 000 événements. Conserver le SHA et les résultats anonymisés. Suspendre toute diffusion à la première perte, attribution ambiguë ou régression non expliquée.

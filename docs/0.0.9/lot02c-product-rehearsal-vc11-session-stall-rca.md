# RCA Pixel vc11 — démarrage bloqué pendant `ensureProductRehearsalSession`

Build embarqué `c954aa3a604db928238ed7bb62fb4c6f061c5115`. versionCode natif 11. Aucune APK nouvelle. Aucun reset, wipe, fusion ou activation SQLite. Le seuil de stall reste 15 s.

## Constat Pixel

Le diagnostic collé indique :

| Champ | Valeur |
| --- | --- |
| reason | `boot_stalled` |
| technicalStep | `ensureProductRehearsalSession` |
| bootStage | `session` |
| currentStep | `read_source` |
| classification | `stamped` |
| elapsedMs | 23288 |
| technicalCause | `null` |

Détection, inspection et classification terminent en environ 242 ms. L’écran affiche ensuite `restauration en attente, phase copying, curseur 500, génération 7→8`. `technicalCause` nul veut dire que la promesse de session n’a pas rejeté. Le watchdog de 15 s a seulement constaté que l’étape `read_source` n’avait plus été annotée.

## Ce que cet état durable prouve

`phase copying` et `curseur 500` ne sont pas l’état laissé par l’échec vc10. La RCA vc10 mesurait une intention encore `sealed`, curseur 0, génération cible vide. Ici la cible 8 a déjà reçu des lots. La génération active reste 7 tant que la publication n’a pas eu lieu.

Le curseur 500 est un préfixe du document, pas un numéro de partie isolé. Avec l’en-tête, les dossiers et les tombstones, 500 éléments placent la copie au milieu des 1001 parties. La génération 7→8 est cohérente avec une installation qui a déjà publié plusieurs générations avant cette restauration. Le laboratoire Node de la RCA vc10 était en génération 1→2. Ce n’est pas une contradiction avec l’appareil.

La lecture de phase et de curseur a réussi au moins une fois. Le stockage n’était donc pas totalement inaccessible au moment de l’échantillon.

## Parcours réel

`_layout` appelle `bootstrapProductRehearsalWorkspace()` sans `reopen`. Après classification `stamped`, le boot entre dans `ensureProductRehearsalSession`.

Cette fonction :

1. ouvre le singleton SQLite ;
2. contrôle le schéma ;
3. lit `restore_intent` ;
4. si l’intention est vivante, appelle `recoverWorkspaceRestore` puis `resumeWorkspaceRestore` ;
5. la copie reprend `runMigration` par lots de 100, curseur durable dans `migration_operations.progress_cursor` ;
6. après la copie : fermeture, réouverture du singleton, validation, publication ;
7. documents, score, seconde fermeture / réouverture, puis seulement `restore_intent=''`.

`libraryRoute` reste bloqué tant que l’intention est vivante. La barrière n’est pas contournée.

Pendant ce temps, `RehearsalBootScreen` relit `readRehearsalRestoreDiagnostics()` toutes les secondes. Tant que la session n’est pas rattachée, `sessionPort` est nul, donc cette lecture ouvre le même singleton et exécute `workspaceRestoreStatus`.

## Mesures sur le chemin produit

Reproduction Node du test `rehearsalSessionRestoreBoot.test.ts` : file Expo, KV hors `MemoryKeyValueStorage`, bootstrap produit, sondage de diagnostic concurrent, 1001 parties. Durée mesurée = `bootstrapProductRehearsalWorkspace` seulement, hors préparation du laboratoire.

| Cas | Résultat |
| --- | --- |
| Intention scellée 1→2, diagnostics concurrents | boot `ready` en 3231 ms, intention vide, 1001 parties en génération 2, trace de session conservant `session_recover_restore` et un curseur |
| Copie interrompue à `after_commit` curseur 500, puis boot | boot `ready` en 2243 ms, reprise validée, intention vide, 1001 parties |
| Six restaurations, intention scellée 7→8 | boot `ready` en 2246 ms, intention vide, génération 8, 1001 parties encore présentes en génération 7 |

Ces durées Node ne sont pas des durées Pixel. Elles montrent que le chemin produit peut reprendre l’intention, y compris depuis le curseur 500 et depuis la génération 7, sans vider la barrière à l’aveugle. Le même chemin sur Node reste sous le watchdog de 15 s. Cela ne prouve pas que le Pixel termine la copie en moins de 15 s.

Le Storage Lab Pixel a déjà mesuré la migration d’environ 1000 parties : 49 716 ms en vc12, 15 095 ms en vc13. La restauration rehearsal réutilise cette copie, puis vérifie la projection, les documents et deux réouvertures. Une reprise de 1001 parties peut donc dépasser 15 s alors que le curseur avance encore.

## Ce qui n’est pas la cause démontrée

- Attente circulaire session / diagnostic : sur la file Expo, le sondage et la reprise se sont sérialisés et la reprise a fini. Aucun interblocage n’a été reproduit.
- Promesse d’initialisation partagée : la classification a ouvert le singleton. `technicalCause` nul exclut un rejet déjà survenu.
- Verrou SQLite resté pris : l’échantillon Pixel a lu le journal. Un `BEGIN IMMEDIATE` définitivement bloqué n’est pas démontré.
- Réouverture du handle : elle n’intervient qu’après la fin de la copie. L’échantillon est encore en `copying`, donc cette frontière n’était pas encore atteinte.
- Échec de preuve laissant l’intention : ce cas rejette et renseigne `technicalCause`. Ici la cause est nulle.

Le défaut démontré sur vc11 est l’observation. `ensureProductRehearsalSession` ne publiait aucune sous-étape, et la copie ne notait pas le curseur. Le watchdog de `read_source` pouvait donc signaler `SANS PROGRESSION` alors que la reprise avançait encore. L’échantillon Pixel montre un curseur 500 à un instant. Il ne montre pas si ce curseur est resté figé ensuite. L’écran ne permettait pas de trancher.

Un second défaut d’observation : le sondage de diagnostic n’attendait pas la lecture précédente. Une lecture plus lente qu’une seconde pouvait empiler des transactions `workspaceRestoreStatus` sur la même file. Ce n’est pas prouvé comme cause du blocage Pixel. Le sondage attend désormais la lecture en cours, et deux appels sans port partagent la même promesse. Cette promesse est libérée quand la lecture se termine, pour que l’échantillon suivant relise le curseur.

## Instrumentation, sans changer le seuil

Le seuil reste `STALL_MS = 15_000`. Une sous-étape ou un curseur qui change réarme le watchdog. Une répétition identique ne le réarme pas. Si le curseur reste à 500 pendant 15 s, l’écran affiche encore `SANS PROGRESSION`, et le diagnostic nomme la sous-étape.

Sous-étapes enregistrées : ouverture du handle, schéma, propriétaire, lecture de `restore_intent`, récupération, progression `stage cursor=…`, réouverture, route, bundle, vérification. La trace garde les 12 premières marques et les 32 dernières, pour qu’une reprise de 1001 parties ne perde pas le début de l’attachement.

Le diagnostic copié inclut la sous-étape, la trace, et le dernier échantillon de restauration, y compris une lecture encore en cours.

Cette instrumentation n’est pas dans l’APK vc11 `c954aa3a604db928238ed7bb62fb4c6f061c5115`. Le relevé Pixel actuel ne peut pas encore nommer la sous-étape interne.

## Décision

Pas d’APK dans cette passe. Le prochain relevé Pixel doit dire si le curseur avance après 15 s.

- Curseur qui avance, puis boot `ready`, intention vide, génération 8, 1001 parties : la reprise était plus longue que le watchdog, pas bloquée.
- Curseur figé 15 s sur une sous-étape nommée : cette sous-étape est l’opération bloquante. Ne pas augmenter le timeout. Ne pas vider `restore_intent`.

## Tests

`artifacts/mobile/lib/gameLibrary/sqlite/__tests__/rehearsalSessionRestoreBoot.test.ts`

Le fichier verrouille le seuil de 15 s, la reprise 1001 avec diagnostics concurrents, la reprise depuis le curseur 500, et la reprise 7→8 sans effacer la génération 7.

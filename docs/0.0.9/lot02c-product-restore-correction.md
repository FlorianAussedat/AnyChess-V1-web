# Correction consolidée de la restauration SQLite

Base : `49e6662`. Aucune APK. Aucune fusion, activation SQLite, désinstallation ou suppression de données.

Le Pixel vc10 reste sur l’APK `7a90538e…ec4291`, SHA embarqué `6e587308e503809bc928bcff43bd73cf51256fbf`. Cette passe valide la correction en Node. Elle ne prouve pas encore la récupération de l’appareil.

## Décision proposée

**GO conditionnel pour compiler une APK de répétition**, uniquement si Florian le demande, afin de tester sur le Pixel l’état `restore_pending` laissé par vc10.

**NO GO** pour la fusion, l’activation SQLite produit, et pour déclarer le Pixel récupéré. La preuve appareil n’existe pas encore.

## Chaîne corrigée

`confirmSafety` et l’export lisent la même projection, `publishedLibraryText`.

- Génération active sans sceau structurel : archive scellée, sceaux de titre, `verifyRows`.
- Génération active avec sceaux `mutation.<generation>.*` : SQL live, puis contrôle des lignes, compteurs, empreintes, clés étrangères et `PRAGMA integrity_check`.
- Les sceaux sont ceux de la génération active. Le `mutation_revision` global ne suffit pas à traiter une génération restaurée comme mutée.
- Le coordinateur inspecte la génération derrière `restore_intent`. Les écrans produit restent bloqués par `libraryRoute`.
- Au démarrage, `recoverWorkspaceRestore` reprend d’abord le plan. Un abandon n’a lieu que si la reprise ne peut plus aboutir et si la génération active se revérifie. `disk_full`, `document_changed`, archive endommagée et interruption gardent l’intention.
- L’abandon n’efface aucune ligne, ne régénère pas de bibliothèque synthétique, et laisse `restore_intent` si la preuve échoue.

## Matrice

| Cas | Résultat | Preuve |
| --- | --- | --- |
| Déplacement, renommage, annotation, création / renommage / suppression de dossier, suppression de partie, mutation combinée | réussi | lignes exportées, dossiers, annotations, tombstones et digest égaux après restauration |
| `.anychess` muté, 100 parties | réussi | digest export = digest restauré |
| `.anychess` muté, 1001 parties | réussi | digest export = digest restauré ; g1 dans `root`, annotation conservée, drift g5 annulé |
| `.anychess` muté, 5000 parties | réussi | même contrôle de lignes et de digest |
| Renommage seul, 1001 parties | réussi | digest restauré |
| Archive scellée après déplacement | `projection_mismatch` | le contrôle scellé reste en place |
| Archive scellée après ajout de dossier | `count_mismatch` | la restauration live réussit ensuite |
| Restaurations successives et réouverture SQLite | réussi | chaque cible retrouve son digest |
| Échec avant copie (`before_prepare`) | barrière absente | génération active inchangée et lisible |
| Échec après préparation, état scellé, cursor 0, cible vide | reprise | digest cible, intention vidée, bibliothèque lisible |
| Échec pendant la copie (`inside_batch`) | reprise | digest cible |
| Échec avant publication | reprise | digest cible |
| Échec après publication | reprise, pas d’abandon | phase `documents_pending`, digest cible |
| `disk_full` | intention conservée | reprise ensuite réussie |
| Digest de sécurité devenu faux, projection live encore vérifiable | abandon contrôlé | génération active conservée, nom ultérieur encore présent, bibliothèque lisible |
| Empreinte SQL corrompue | intention conservée | la génération active ne se revérifie pas |
| État vc10 : intention, scellé, cursor 0, cible vide, puis `ensureProductRehearsalSession` | reprise validée | génération 2, digest exporté, intention vide, seconde récupération idle |
| Création, export SAF, partage binaire vc10 | réussi | tests fichier déjà verts |
| Typecheck | réussi | `pnpm typecheck` |

### Digests bibliothèque

Mutation : déplacement de `g1` vers `root`, renommage de `g0` en `Scale`, annotation `g2`. Drift ensuite : renommage de `g5`. Le digest restauré est celui de l’export, pas celui du drift.

| Parties | Export | Drift avant restauration | Restauré | Fichier |
| --- | --- | --- | --- | --- |
| 100 | `c1af55f7d9c2da87d0778bc62f1b801172d7cfa2183232cf94bc3da1f13674d2` | `af1ac56e477bd3d1d9fa34e6fdcc8cf1565a419209b7b42b2315dc865939e7b3` | identique à l’export | `ANYCHESS1`, 11303 octets |
| 1001 | `3295e9915a16d018f66e4395c13a3e484ba44d9a489d0b2215b0b74a886e8439` | `75d48f366b02f08a58bdc56addfd51fa6cabd7cdea3c60b4ae1e016245484b9b` | identique à l’export | `ANYCHESS1`, 90759 octets |
| 5000 | `0c5b5bd64c36aba5efa1ec03e07c641aa0a3f51ba211e1227d76dab7eaf8e210` | `ed36985008d6fbd282e5108ad842ae785db319e5ba39ee27a0928e3d7abf300e` | identique à l’export | `ANYCHESS1`, 441839 octets |

Contrôles de contenu sur ces trois tailles : `g0` = `Scale`, `g1.folderId` = `root`, annotation `g2` = `scale-<n>`, `g5` = `Synth 5`.

## Diagnostic et texte

- L’identité native/JS est lue avant l’attachement au stockage.
- La console distingue la barrière durable et l’erreur de session.
- `projection_mismatch` et `count_mismatch` sont classés `restore_apply`.
- Sauvegardes n’annonce une génération précédente vérifiée que si l’abandon a rendu `previousGenerationVerified`.
- Mes données utilise la phrase non confirmée. Elle ne dit pas que les données ont été conservées.
- Les inventaires séparent dossiers de bibliothèque, dossiers de répertoire et lignes d’ouverture.

## Limites

- Pas d’APK, pas de Maestro, pas de reprise sur le Pixel réel.
- Les interruptions Node sont des points de force-close et des rejets injectés. Ce n’est pas un arrêt de processus Android.
- `restorePersonalBackup` a bien publié la génération 2 et restauré le digest sur 100 parties mutées. En Node, le réattachement de session ouvre ensuite le singleton mémoire et lève `unsupported WHERE clause: key='fixture.02c'`. Sur l’appareil, ce singleton est expo-sqlite. Ce réattachement n’est pas prouvé ici.
- L’état vc10 a été reconstruit en Node : intention présente, phase scellée, cursor 0, génération cible vide. Le fichier SQLite du Pixel n’a pas été lu.
- Une génération 2 sans nouveau sceau structurel reste vérifiée par l’archive scellée de cette restauration. Un écart SQL non vérifiable garde alors `restore_intent`.
- Mes données ne lit pas le résultat d’abandon. Son texte reste non confirmé même si la génération précédente a été vérifiée.

## Risques résiduels avant APK

1. Le démarrage Pixel peut encore échouer si l’intention vc10 ne se décode pas comme le plan Node.
2. La reprise appareil peut publier la génération 2 puis échouer au réattachement de session.
3. Un échec de preuve doit laisser le Pixel bloqué. C’est voulu. Ce n’est pas une récupération.
4. La validation finale reste Maestro sur l’APK, après décision de compilation.

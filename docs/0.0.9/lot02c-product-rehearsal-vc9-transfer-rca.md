# RCA Pixel vc9 — création OK, partage texte, Drive vide

Retour Pixel vc9 : la création depuis **Mes sauvegardes** aboutit.

| Observation | Valeur |
| --- | --- |
| Fichier annoncé | `AnyChess-sauvegarde-20261216-151053.anychess` |
| Taille annoncée | 77,5 Ko |
| Statut | `transfer:ok` |
| Menu Android | « Texte à partager » + uniquement le nom du fichier |
| Google Drive | aucun `.anychess` retrouvé |

Cette note sépare **création interne**, **export SAF**, et **partage Android**. Le moteur SQLite n’est pas modifié : la création a réussi, donc l’export paginé vc8/vc9 tient. Les défauts sont le transfert, le statut, et l’i18n.

On ne peut pas inspecter le filesystem du Pixel depuis cette machine. Les constats ci-dessous sont ceux du code livré dans l’APK vc9 (`6b91eb4` / versionCode 9), confrontés au retour physique.

## 1. Création interne

`createPersonalBackup` encode et valide l’enveloppe **en mémoire**, puis calcule `byteSize` avec `utf8ByteLength(fileText)`.

L’écran affiche ce nom et cette taille **avant** tout transfert. La ligne d’artefact utilise `artifact?.artifactName ?? created.filename`. Une taille de 77,5 Ko prouve donc l’encodage mémoire, pas l’écriture disque.

`writePersonalBackupCreateArtifact` écrivait `anychess-last-create.anychess` dans le répertoire documents/cache, **sans relecture**. `createProof` était posé même si l’écriture retournait `null`.

Le fichier `.anychess` est un texte UTF-8 (`ANYCHESS1\n` + `gzip:` + base64), pas un gzip brut. L’intégrité métier est le digest des docs, déjà vérifié à l’encodage. Ce qui manquait : preuve physique (écriture + relecture + `decodeAndValidateBackup`).

Correctif vc10 : écriture, relecture octet à octet, revalidation. `create:ok` seulement après cette preuve. Échec classé `[write/create_artifact_integrity]` ou `create_artifact_missing`.

## 2. Export SAF

Après create, l’écran appelait `transferPersonalBackupFile('file')` :

1. `requestDirectoryPermissionsAsync`
2. `createSAFFileAsync`
3. `writeAsStringAsync`

Aucune relecture du `content://` écrit. Un `saved` pouvait donc être annoncé sans contrôle des octets dans le dossier choisi.

Le retour Pixel montre **le menu de partage**, pas un succès SAF silencieux. Si SAF avait renvoyé `saved`, le partage n’aurait pas été ouvert. Une annulation du sélecteur SAF aurait posé `transfer:cancelled`, sans partage.

Donc SAF n’a **pas** abouti comme `saved`. Causes compatibles avec le code vc9 : API SAF absente (`unavailable`), écriture en échec (`failed`), ou relecture impossible. Dans les deux premiers cas l’écran enchaînait sur le partage.

On ne peut pas affirmer qu’un fichier a été écrit dans le dossier Drive choisi. L’absence dans Drive est cohérente avec : SAF non abouti, puis partage du **nom** seulement.

Correctif vc10 : relecture SAF obligatoire. Écart ou lecture absente → `failed`, fichier créé supprimé, jamais `export:saved`.

## 3. Partage Android

Le commentaire vc9 affirmait qu’Android joignait un URI fichier. Le code appelait :

```text
Share.share({ url: uri, title: name, message: name })
```

Sur Android, React Native `Share` traite surtout `message`. `url` n’est pas une pièce jointe fiable. Le titre du menu **Texte à partager** et le payload = nom du fichier correspondent exactement à `message: name`.

Le repli `shareText(text)` aurait partagé le corps `ANYCHESS1…`, pas le seul nom. Le Pixel a donc pris le premier chemin, celui du nom.

Storage Lab et le rapport rehearsal partagent déjà un vrai fichier via `expo-sharing` `Sharing.shareAsync(uri)`. Le backup personnel ne le faisait pas.

Correctif vc10 : écrire le cache, relire, partager l’URI avec `expo-sharing`. Plus de `Share.share`. Plus de repli texte. Le fichier cache n’est plus supprimé à la fermeture de la feuille (une cible peut encore le lire).

Un partage fichier **n’est pas** une preuve d’enregistrement Drive. Drive n’écrit le `.anychess` que si la cible choisie consomme l’URI fichier.

## 4. Fiabilité de `transfer:ok`

vc9 posait `transfer:ok` si :

- `saved` (SAF, **sans** relecture), **ou**
- `sharedFile` (RN Share, souvent le nom seulement), **ou**
- `downloadStarted` (web).

Le Pixel a donc pu afficher `transfer:ok` alors que le partage n’avait transmis que le nom. Ce statut ne prouvait ni SAF, ni Drive, ni un binaire partagé.

vc10 n’affiche plus `transfer:ok`. Lignes :

| Ligne | Sens |
| --- | --- |
| `create:ok` | artefact interne écrit, relu, revalidé |
| `export:saved` | fichier SAF relu identique |
| `export:unavailable` / `failed` / `cancelled` | SAF non abouti |
| `share:skipped` | SAF `saved` ou annulé : pas de feuille |
| `share:file` | `expo-sharing` a proposé l’URI fichier |
| `share:cancelled` / `failed` / `unavailable` | partage fichier non abouti |
| `transfer:saved` | export dossier vérifié |
| `transfer:shared-file` | partage fichier, **pas** un enregistrement Drive |

La meta « dernière sauvegarde » est écrite après `create:ok`, indépendamment du transfert.

## 5. Variables `{count}` `{size}` `{when}` `{filename}`

`translate()` / `applyParams` ne remplaçait que `{{name}}`. Les catalogues backup et Mes données utilisaient `{name}`. D’où `{count}`, `{size}`, `{when}`, `{filename}` à l’écran.

Correctif : `applyParams` remplace `{{name}}` puis `{name}`. Test FR/EN sur les clés backup.

## Interdits

Pas de changement SQLite sans preuve. Pas de fusion. Pas d’activation. Pas de désinstallation.

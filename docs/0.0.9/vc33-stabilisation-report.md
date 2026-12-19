# Stabilisation ciblée avant Preview vc33

**Base auditée :** `72df70e193a62a04421c2a9d03d69aff38d48b02`  
**Branche :** `cursor/preview-vc33-stabilisation-7282`  
**SHA final :** celui du commit qui contient ce rapport, reporté dans la pull request.

Les quatre NO-GO restent en vigueur : pas de compilation Preview expérimentale, pas d’installation Pixel, pas de fusion de #241 ou #242, pas d’activation SQLite. Ce document prépare un contre-audit ciblé. Il ne donne pas le GO.

Les tests Node ne sont pas une qualification Android. Aucune mesure Pixel n’est inventée. La fiche Pixel reste suspendue.

## Phase A

Les preuves du contre-audit ont été relues et leurs sommes de contrôle vérifiées. Les scripts actuels ont été rejoués sur l’arbre non modifié. Les seize contre-exemples permanents ont échoué avant correction : `docs/0.0.9/vc33-stabilisation/counterexamples-before-fix.tap`.

## Couverture

| Id | Traitement | Preuve Node |
| --- | --- | --- |
| C1 | Collecte automatique désactivée. `releaseSupersededBlocks` ne supprime plus. Le second document reste lisible. | `vc33Stabilisation.test.ts`, `probe.log` : `B intact true` |
| C2 | Nettoyage du cache et chargement du partage avant le dernier contrôle de session. Le partage n’est plus appelé après A→B, A→B→A, ni pendant la disponibilité native. | contre-exemples C2, `race.log` : `failed idle` |
| C3 | Le diagnostic produit n’énumère plus AsyncStorage. L’inventaire de clés est annoncé indisponible. La sonde de fichiers reste. | contre-exemple C3 |
| M1 | Le dossier propriétaire est créé avant l’écriture de staging. | contre-exemple M1, `fs-coherent.log` : première création `ok` sans mkdir de l’auditeur |
| M2 | Absence, présence et inaccessibilité sont distinguées. Une lecture inaccessible refuse la réécriture. La copie précédente reste récupérable. | contre-exemple M2, `race.log` : `recoverable after transient + truncation true` |
| M3 | La récupération renvoie les octets déjà validés. Un digest de portée absent est refusé hors restauration explicite. | contre-exemple M3, `extra.log` : `remove digest false`, `legacy swapped 0` |
| M4 | Le transfert précède l’écriture des métadonnées. La lecture de session a une échéance de 2 s et refuse en cas de doute. | contre-exemple M4, `serial.log` : création `ok`, export `saved` |
| M5 | Racine nulle, morceau manquant et journal `{}` refusent la suppression. Le démarrage ne reprend plus la collecte. | contre-exemples M5, `probe.log` : `invalid journal { deleted: [] }` |
| M6 | Documenté. La collecte reste coupée. | `docs/0.0.9/storage-growth-m6.md`, `probe.log` croissance `normal` / `remove` |
| M7 | Intention durable, puis propriétaire, puis époque. Un échec restaure le propriétaire précédent. Si le retour arrière échoue, le marqueur reste et la session est refusée. | contre-exemple M7, `real.log` : `owner refused local_quota actual null` |
| M8 | Le diagnostic est accessible sur le pont de démarrage. La sonde a son propre délai. SQLITE_FULL n’est plus attribué par la somme base+WAL+SHM. | contre-exemples M8 |
| M9 | Identifiants vides, nuls ou objets refusés. Le protocole deux APK est écrit et non exécuté. `versionCode` Preview reste 32. | `compare-overlay-content.test.mjs`, `docs/0.0.9/preview-vc33-upgrade-protocol.md` |
| m1 | La taille logique compte les octets UTF-8 du document reconstruit. | `race.log` : `logical real 100000 reported 100000` |
| m2 | Descriptions de stratégie rendues, résumé du pool, comptes par fichier, session de revue puis `Chess.move` comme l’écran de jeu. | tests m2 restaurés |

## Rejeu des scripts

Les scripts Codex extraient les aides D2 par numéros de ligne. Ces numéros ne couvrent plus les aides après l’ajout d’imports. Le rejeu conserve le corps de chaque script et extrait le préfixe d’aides actuel : `after-fix/replay-with-current-helpers.sh`.

`fs.sh` et `compat.sh` redirigent lecture et écriture vers le disque réel, tandis que `getInfoAsync` du double D2 consulte encore la Map. Leur journal `after-fix/fs.log` et `after-fix/compat.log` montre donc `publish_mismatch`. Le rejeu cohérent, où `getInfoAsync` et `makeDirectoryAsync` suivent le disque réel, est `after-fix/fs-coherent.log`.

La restauration explicite d’une sauvegarde vc32 reste vraie et le répertoire est identique. La récupération automatique de ce fichier historique, sans digest de portée, renvoie `undefined`.

## Résultats bruts

| Campagne | Résultat |
| --- | --- |
| Typecheck application et tests | code 0, `after-fix/typecheck.txt` |
| Suite principale | 3189 réussites, 0 échec, 0 annulation, `after-fix/suite.tap` |
| 67 fichiers hors manifeste | 374 réussites, 0 échec, 0 annulation, `after-fix/extended.tap` |

Le premier passage des 67 fichiers avait 371 réussites et 3 échecs. `canonicalBusinessDigestFromBackup` refusait les sauvegardes historiques scellées sans `scopeDigest`. L’aide de mesure accepte désormais ces fixtures historiques. Elle n’autorise ni remise ni récupération automatique. Le second passage est entièrement vert.

## Risques résiduels

- Aucune preuve Android, émulateur ou Pixel.
- Le diagnostic produit n’inventorie plus les clés AsyncStorage. Il s’appuie sur la sonde de fichiers.
- La collecte coupée laisse croître les blocs remplacés, les créations suivies de suppression, les publications de racine en échec et les sauvegardes préventives distinctes.
- Une sauvegarde historique sans digest de portée reste non authentifiée. Elle n’est acceptée que par la restauration explicite, qui vérifie encore le propriétaire attendu. Le champ propriétaire d’un fichier historique n’est pas lié cryptographiquement.
- Le marqueur de transition et le retour arrière sont testés sous Node seulement. Un marqueur resté après échec du retour arrière refuse la session jusqu’à intervention.
- Les métadonnées sont différées. Une écriture de métadonnées bloquée peut encore retenir la file native après le transfert.
- Les libellés du diagnostic de démarrage sont en français fixe.
- La sonde de fichiers sur une base réellement endommagée n’est pas prouvée.
- Le comparateur M9 n’inspecte ni APK, ni certificat, ni appareil. Aucune paire d’APK Preview distinctes n’existe.
- Les drapeaux SQLite restent faux. `versionCode` Preview reste 32.

## Hors autorisation

Fusion, compilation, installation, migration Supabase de production, purge réelle, activation SQLite, élargissement des listes de confiance.

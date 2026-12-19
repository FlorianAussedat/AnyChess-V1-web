# Rapport consolidé — chantier stockage 0.0.9

Contre-audit de la PR #240 relu : `d448c73531747f69c641f120a1f12962cf8a4dd7`, parent `9fb9928d`. Annexes relues : reproductions, cas groupés, comparatif de tests.

Les trois NO-GO restent en vigueur. Aucune compilation vc33, aucune fusion, aucune reprise SQLite.

## D1 — diagnostic physique

Les reproductions de diagnostic des annexes ont été rejouées sur l’entrée partagée actuelle.

- Le backend brut mesure 613 octets, 2 blocs référencés, 0 candidat, 0 lecture de session.
- L’adaptateur qui reconstruit les documents n’est plus traité comme un inventaire physique : candidats retenus, rapport partiel. L’entrée de production lit `nativeStartupStorage`.
- Une seconde lecture suspendue rend un rapport partiel en 21 ms avec un délai demandé de 20 ms.
- `getInfoAsync` est appelé avec `(uri, options)`. Les bases Expo sont cherchées sous `files/SQLite`, y compris les bases de score par propriétaire listées dans ce dossier.
- Le rapport publie les tailles d’ouvertures et de score séparément des bases AsyncStorage.

Limites : `writes: 0` décrit le chemin du diagnostic. `getAllKeys` Android peut ouvrir la base en écriture. Aucune mesure Pixel. Le quota effectif n’est pas observé.

## D2 — sauvegardes

Reproductions corrigées et couvertes par `lotD2PersonalBackup.test.ts` :

- deux partages n’utilisent plus la même URI de cache ;
- un changement de compte pendant la récupération, y compris A→B→A, abandonne le transfert ;
- une relecture du cache après changement de compte n’appelle pas le partage ;
- une écriture de métadonnées qui ne se termine pas n’empêche plus l’export ;
- 25 créations laissent préparation, courant et précédent.
- Le cache de partage garde une copie récente pour une relecture différée et retire les copies `anychess-share-*` expirées.

Limite : un fichier portable n’est pas signé. Retirer l’empreinte propriétaire permet encore de décoder un fichier réécrit comme un ancien export. La récupération interne contrôle le dossier et la session.

## D3 à D5

- Écritures identiques dédupliquées.
- Collecte des blocs seulement sur le backend physique, après inventaire complet. Les racines d’espace de travail et de sauvegarde restent protégées. La barrière de démarrage reprend un journal de collecte interrompu.
- Deux clients de synchronisation indépendants, reprise après abandon, journal de score isolé.

## D6 — tests

Suite Node complète après les correctifs : 3171 tests, 3171 réussites, 0 échec, 0 annulation.

Les 18 échecs et 18 annulations du cas groupé #240 ont été rejoués. Le contrôle groupé `signInForm`, `authReliability`, `conditionalRemote` et `syncResilience` sans isolation : 64 réussites, 0 échec, 0 annulation.

Le comparateur d’overlay refuse deux listes d’identifiants vides avec les versions synthétiques 31 et 32.

## D7

`PREVIEW_LIBRARY_SQLITE_MIGRATE` et `PREVIEW_LIBRARY_SQLITE_SYNC` restent faux. L’armement runtime est refusé tant que ces drapeaux sont faux. La préparation s’arrête tant que l’inventaire Android, la conservation après interruption et la mise à jour vc31→vc32 ne sont pas qualifiés sur appareil.

## Non qualifié

Cette machine n’a ni ADB, ni Pixel, ni `/dev/kvm`. Aucune installation, aucune mesure de saturation, aucune compilation. Les tests Node ne valent pas qualification Android.

Le chantier n’est pas clos : la qualification Android, la mise à jour vc31→vc32 avec contenus non vides, et la mesure de saturation réelle restent non exécutées. Les trois NO-GO restent en vigueur.

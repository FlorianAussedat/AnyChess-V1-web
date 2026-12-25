# AnyChess 0.1.0 — Lot 03 : priorité des intentions utilisateur

SHA de départ : `a4f6d063110014c6a9ec0a1a373623a26b0bb5e6`.
PR : #262.
Le SHA de cette correction est le commit qui contient ce rapport.

Le gestionnaire durable de publications et les 29 tests déjà validés restent en place. Seule l’intégration des brouillons d’inscription est corrigée. Aucune refonte SQLite, aucune compilation, aucune fusion, aucune intervention distante et aucune activation de la synchronisation métier.

## Contre-exemples reproduits sur le SHA de départ

1. Brouillon Alice/fox, hydratation suspendue pendant la lecture distante, modification explicite Newer/owl, puis reprise. Sur `a4f6d063`, la reprise republiait Alice et le nom distant redevenait `Alice`.
2. Profil distant déjà renseigné et mascotte récente owl. Sur `a4f6d063`, l’ancien brouillon fox restait en attente après l’hydratation, et la reprise de cycle de vie pouvait le republier.

## Corrections

Une ancienne valeur de brouillon ne reçoit pas une nouvelle priorité. L’enregistrement du brouillon passe par `recordSignupProfileIntent`, qui ignore tout champ déjà en attente ou déjà confirmé. Une modification explicite plus récente conserve donc sa révision.

Après chaque attente asynchrone de l’hydratation, les révisions du journal et le profil distant sont relus. Seuls les champs du brouillon encore admissibles sont appliqués : un champ est admissible s’il n’a ni intention locale plus récente, ni valeur distante déjà différente.

Si une modification explicite apparaît pendant une hydratation suspendue, elle est publiée avant toute reprise du brouillon. Le brouillon Alice/fox ne réécrit alors ni le nom ni la mascotte.

Une intention résiduelle d’avatar ou de mascotte devenue obsolète est retirée seulement lorsqu’un choix plus récent est déjà en place. Une modification légitime encore en attente, par exemple la mascotte owl, reste en place. La photo d’inscription non confirmée reste en attente tant qu’aucun choix plus récent ne l’a remplacée.

## Vérifications

- Les deux contre-exemples sont rejoués, y compris après fermeture et réouverture.
- `sqlitePreviewLot03Corrections` : 9/9.
- `sqlitePreviewLot03SharedProfile` : 10/10.
- `sqlitePreviewLot03ProfilePublish` : 12/12, dont les 10 tests précédents et les deux contre-exemples.
- `authReliability` : succès, y compris l’application du brouillon au compte correspondant.
- `tsc -p tsconfig.json --noEmit` : succès.
- `tsc -p tsconfig.tests.json` reste bloqué par `navigation.test.tsx`, déjà présent.
- `test:sqlite-preview` : 198 succès, 5 échecs déjà présents (couverture du store privé, contrat structurel, 3 timeouts de file vc6). Les 7 tests Metro associés passent.

L’interface appareil n’a pas été rejouée ici. Dev peut charger ce JavaScript par Metro après un redémarrage de Metro. L’APK Preview installée ne prend pas ces corrections avant une reconstruction autorisée.

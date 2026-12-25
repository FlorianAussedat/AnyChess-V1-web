# Registre Git et périmètre

[Retour au bilan](README.md) · [Données](donnees.md) · [Mesures](mesures.md)

## Instantané

Les noms de branche sont indicatifs. Les objets Git font foi. La capture distante comporte 265 branches. L’API GitHub a renvoyé 33 PR ouvertes et 63 fermées sans fusion. Les références et les états ont été lus successivement. Les branches peuvent évoluer depuis. Les SHA ci-dessous sont vérifiés dans le graphe Git récupéré. Le rapport est proposé sur main pour le rendre indépendant de toutes les chaînes de livraison.

|Repère|Branche ou rôle|SHA complet|Commits propres à main / propres à cette pointe|
|---|---|---|---|
|M|main|9ce652c06fbcf8b5a3e5abf4c3b7068540330c6e|0 / 0|
|7|major-update/0.0.7|68f37da3f667135539121d1aa4015113f699d615|21 / 69|
|8|major-update/0.0.8|9ee178cb2eef3069c3692650988bf7215ace9035|21 / 320|
|9|major-update/0.0.9|6761a35ee01140b7fbeb7cde0c82b44c88d7fa91|21 / 336|
|E|SQLite Essai, #258|4ea54c1ba0fb908cb5dc3703ac9e888f183a4d54|21 / 559|
|P|Préparation Preview vc32, #239|9fb9928d1aa03c5bf4a0380d578c849bf832c1bb|Voir la chaîne ci-dessous|

La base commune de M avec 7, 8, 9 et E est `b59702626e0335784917ce904e8497fac47447cf` (#115). Le graphe contient 7 → 8 → 9 → E. M n’est ancêtre d’aucune de ces quatre pointes. Les écarts sont des nombres de commits accessibles dans la capture, pas des nombres de fonctionnalités manquantes. Les adaptations CI parallèles illustrent cette différence. Historique récupéré avec profondeur bornée, jusqu’à 500 commits sur les branches de travail. Ne pas déduire de l’absence d’un SHA qu’aucun patch équivalent n’existe.

## Jalons à conserver

- M contient #95–98 (finales), #112–115 (intégration et comptes), puis une série de chantiers de livraison #208, #210, #212, #215, #216, #219 et de recette de staging #225–226. Les produits plus récents ne sont pas livrés par cette seule suite.
- 8 contient #204–206 sur les ouvertures, #207, #209, #211, #213–214, #217–218 sur la livraison et #220–223 sur score, projection et cloud. #224, préparation du déploiement, ne figure pas dans 8. Différencier code client, SQL préparé et service effectivement disponible.
- 9 s’arrête après #227 (audit), #228 (démarrage), #229 (dépôt SQLite de bibliothèque). Le texte de `docs/0.0.9/lot02b-report.md:3–8` dit encore de conserver le brouillon. Le commit de fusion #229 existe. Ce document décrit une décision à une date passée et reste utile pour comprendre l’absence d’activation.
- De #230 à #239, la chaîne passe par le laboratoire, la migration, la répétition produit et les candidats Preview. #240 et #241 partent de #239. #242 descend de #241. **#244 et #245 sont des branches sœurs issues de #242.** Le correctif vc33 de #244 (`4376e2ab`) ne devient pas automatiquement disponible dans E. Comparer notamment sauvegardes, sessions et diagnostic avant de choisir les correctifs à porter.
- E descend de #245, #246, #248 à #255 et #257. Le tag vc7 `da9921250854663d6d51dfe40d07184a735eb7ae` désigne un autre objet. La présence d’un tag ne démontre ni une installation ni une recette.
- Le rapport du lecteur sur `89735f5a123a5e66c65cfc649aa0f33821767b97` a précédé `5603f1bc` et E. Ne pas reporter mécaniquement le blocage observé sur ce nouvel état. La contre-validation de la PR reste indépendante.

## Les 33 PR ouvertes lors du relevé

Les colonnes donnent les repères dont l’historique contient déjà la tête, puis le nombre de commits propres à la PR par rapport à sa base immédiate au relevé. E comprend sa propre tête. Une cellule vide d’ascendance est rendue par un tiret. Toutes les bases immédiates contrôlées étaient ancêtres de leur tête. La liste préserve l’identité de chaque travail même si sa branche est renommée.

|PR|État|Base immédiate|Tête immuable|Contenue dans|Commits propres|
|---|---|---|---|---|---:|
|[#258](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/258) SQLite Essai: owner-session isolation and Android wiring|Ouverte|`cursor/sqlite-backup-restore-2544`|`4ea54c1ba0fb908cb5dc3703ac9e888f183a4d54`|E|17|
|[#257](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/257) SQLite Essai : rafraîchissement après restauration et cartes de sauvegarde|Ouverte|`cursor/sqlite-vc6-2544`|`fa6e55c6348ccc3cab98223e069a5890e802fd1d`|E|10|
|[#255](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/255) SQLite Essai vc6: file d’attente, analyse classique et retour|Ouverte|`cursor/sqlite-vc5-2544`|`c9c322f396b6732716263d2b7bc1f539b93e9670`|E|3|
|[#254](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/254) Compile AnyChess SQLite Essai vc5 for Pixel overlay|Ouverte|`cursor/sqlite-structure-2544`|`4b5a113619839f9e18997e54f1dfd4284a6afa7a`|E|2|
|[#253](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/253) Corriger le stockage SQLite Essai et les contrats de bibliothèque|Ouverte|`cursor/sqlite-parity-2544`|`2b65eee4bc5ea41980bdd52e037c28dc73fc23fb`|E|2|
|[#252](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/252) Remonter les écrans historiques AnyChess sur SQLite invité|Ouverte|`cursor/sqlite-app-vc4-2544`|`961858f113bbd7e78f38359c9d6b8cbe97fa6003`|E|2|
|[#251](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/251) Reconnect AnyChess screens to the independent SQLite guest space|Ouverte|`cursor/sqlite-library-vc3-2544`|`40e61506d8b3f1db6d4938d03159905a15ce0468`|E|1|
|[#250](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/250) SQLite Essai vc3 : erreurs de saisie récupérables et destination de déplacement|Ouverte|`cursor/sqlite-library-vc2-2544`|`1e168de9d83dbaaf18b9133de4ea15848b1955e1`|E|1|
|[#249](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/249) Bibliothèque SQLite Essai : dossiers, parties et import PGN|Ouverte|`cursor/sqlite-c2-backup-2544`|`d664f05f6bc448f858e8a3fad7eed67b10da02f0`|E|2|
|[#248](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/248) Corriger le prototype C2 et la sauvegarde SQLite Essai|Ouverte|`cursor/sqlite-independent-s0bis-2544`|`9d9f9a6065211285b91ec61e019024aa9d670fab`|E|2|
|[#246](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/246) SQLite Essai : isolation S0/S1 bis, parcours invité, sessions et sauvegarde|Brouillon|`cursor/sqlite-preview-s0-s1-2544`|`b17b03d6f84d048db4154b24764695586506c246`|E|2|
|[#245](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/245) SQLite Essai S0/S1: isolated blank Android guest space|Brouillon|`cursor/storage-chantier-d2-d7-7282`|`cf8114c80e3b88a04cc8c92c9273849ea8b9d460`|E|3|
|[#244](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/244) Stabilisation ciblée avant un candidat Preview vc33|Brouillon|`cursor/storage-chantier-d2-d7-7282`|`4376e2ab6aa4bc52074e504e8f6751b6a4551f54`|—|2|
|[#242](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/242) Storage chantier D2–D7 after PR240 counter-audit|Brouillon|`cursor/physical-diag-d1-7282`|`72df70e193a62a04421c2a9d03d69aff38d48b02`|E|16|
|[#241](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/241) Lot D1: autonomous physical storage diagnostic|Brouillon|`cursor/preview-vc32-candidate-7282`|`47fb77cfd23df9b6de7840bd746c5342a991c74a`|E|1|
|[#240](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/240) Storage recovery and read-only diagnostic after vc32 saturation audit|Brouillon|`cursor/preview-vc32-candidate-7282`|`d448c73531747f69c641f120a1f12962cf8a4dd7`|—|1|
|[#239](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/239) Preview 0.0.9 vc32 candidate: overlay vc31, isolated missing Supabase migrations|Ouverte|`cursor/preview-pixel-backup-sync-7282`|`9fb9928d1aa03c5bf4a0380d578c849bf832c1bb`|E|2|
|[#237](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/237) Preview vc31: backup atIso/atMs, document sync without score RPCs, cloud migration plan|Ouverte|`cursor/sqlite-lot1-atomicity-7282`|`2d7f8f88d25da7636c67a1bdb851de95f37a06c7`|E|1|
|[#236](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/236) SQLite Preview: post-install arming + 0.0.9 vc31 candidate (flags OFF)|Brouillon|`cursor/sqlite-lot0-test-reliability-7282`|`8e7bec611cdc2e0237cfd4335429eddfd8a2a87b`|E|48|
|[#235](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/235) Lot 0 : levée des réserves du deuxième contre-audit|Ouverte|`cursor/rehearsal-session-recovery-trace-7282`|`c219d2971683f373ca16f7535417f8043eb84f5d`|E|4|
|[#234](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/234) Trace rehearsal session restore recovery without raising the stall watchdog|Ouverte|`cursor/library-product-02c-252d`|`b54566b69f0160d0c59d9df5a8a01b0a1a347427`|E|1|
|[#233](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/233) LOT 02C — Product library + Storage Rehearsal (draft)|Brouillon|`cursor/storage-lab-android-ea59`|`83d2ce1de7d1c2de97342f50b0ab9456bd4dcb18`|E|65|
|[#231](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/231) Lot 02C — Storage Lab Android vc13 · qualification synthétique Pixel|Brouillon|`cursor/library-migration-02c-252d`|`6c9b7dce7760bebacc22d73d4642836ec6c31bb1`|E|35|
|[#230](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/230) [0.0.9 · 02C] Migration SQLite de la bibliothèque et reprise sur fixtures synthétiques|Brouillon|`major-update/0.0.9`|`56b9468415eaa63cbe279e46bc022509318a8f27`|E|3|
|[#224](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/224) Préparer le déploiement Supabase du lot 13D|Brouillon|`major-update/0.0.8`|`527d45c6d5adbd05e2a66ff5eba4eb799c512e6d`|—|11|
|[#178](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/178) fix(openings): audit local_quota + proposition SQLite (Preview vc16)|Ouverte|`major-update/0.0.8`|`f0180beeb108c5ae2f4ffbae35f8265f9737318a`|—|1|
|[#177](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/177) Openings stats 0.0.8 — historique visuel, calendrier et indicateurs complémentaires|Ouverte|`cursor/openings-stats-pedagogy-proposal-4ccb`|`506b5420cd60b3de908b9c9458c2f9df56e64a25`|89E|6|
|[#175](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/175) feat(openings): refonte pédagogique des statistiques (PR #175)|Ouverte|`cursor/openings-stats-data-audit-4ccb`|`48c69c936ba3df59cafc4f0cadcbfc4bcda74948`|89E|9|
|[#172](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/172) feat(openings): reprendre l'exercice après exploration Stockfish|Brouillon|`major-update/0.0.8`|`0a6b28b8ce5922d1fb1f625613b3d7eca961a9fd`|—|1|
|[#152](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/152) Preview 0.0.8 vc10 — APK autonome + workflow Dev/Preview|Ouverte|`major-update/0.0.8`|`62fccde91c7d5b86ec2ce24db994b3493e5e2693`|—|2|
|[#151](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/151) Dev APK 0.0.8 — recovery signature FA:C6 + release 7486dd1|Ouverte|`major-update/0.0.8`|`defed531af58b7b9e57819907d3743331bdef946`|—|1|
|[#147](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/147) 0.0.7 Dev — Fix silent TTS in Écouter puis reconstruire|Ouverte|`major-update/0.0.7`|`d0b43243c4db9935e7cd1723462a024d082697eb`|—|1|
|[#118](https://github.com/FlorianAussedat/AnyChess-V1-web/pull/118) Major Update 0.0.7 — arborescence des ouvertures et propriété des PGN|Brouillon|`main`|`68f37da3f667135539121d1aa4015113f699d615`|789E|69|

## Fermeture, abandon et nettoyage

GitHub classe notamment #186 (recette Preview vc21), #181 (compagnon pédagogique), #145 (voix et finales), #143 (permission micro), #135 et #134 (installations), #132 (convergence) et #131 (quota) comme fermées sans fusion. C’est le statut de ces PR. Des fonctionnalités apparentées existent dans des versions ultérieures. Aucun abandon fonctionnel n’est déduit de ce seul statut.

Avant de classer une branche, comparer son patch à la ligne cible, rattacher les tests utiles et conserver les preuves de livraison. Les brouillons anciens tels que #152 et #172 méritent une décision explicite. La tête de #118 est contenue dans 7, 8, 9 et E mais pas dans M. Le statut ouvert peut donc décrire un manque d’intégration vers une base particulière. Aucun nettoyage n’a été effectué.

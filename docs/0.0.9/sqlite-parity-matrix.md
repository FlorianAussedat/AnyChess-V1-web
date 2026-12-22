# Matrice de parité AnyChess historique / SQLite Essai

Référence produit : les écrans historiques sous `artifacts/mobile/app/`.
La racine routeur reste `sqlitePreview/app`. Les routes produit validées réexportent l’écran historique. La route sauvegardes reprend la même présentation, branchée sur les générations SQLite locales.

Base SQLite conservée : `sqlitepreview-guest.db`, sans repli AsyncStorage.
Le module natif AsyncStorage est redirigé vers `guestAsyncStorage`. Sur ce chemin, chaque document est écrit entier dans `kv_docs`. Le découpage en blocs partagés, la reconstruction et la collecte historiques ne s’appliquent plus aux nouvelles écritures. Un document déjà publié au format historique reste lisible.
Comptes, synchronisation et communauté restent fermés. Les sauvegardes locales SQLite sont ouvertes pour contre-audit ; elles ne restaurent aucun fichier `.anychess`.

Légende d’état :

- `remonté` : l’écran historique est celui affiché.
- `adapté` : l’écran historique est affiché, avec un accès données SQLite invité.
- `fermé` : volontairement fermé jusqu’à qualification.
- `à vérifier` : remonté, non encore qualifié sur Pixel.

| Élément | Fichier historique | Code réutilisé | Modification nécessaire | Parité | Tests |
| --- | --- | --- | --- | --- | --- |
| Accueil, logo, cartes de mode | `app/index.tsx` | écran historique, `ModeCard`, logo | préférences SQLite, coquille de navigation | remonté, à vérifier | graphe de routes |
| Coquille de navigation | `NavigationShell`, splash, polices | coquille historique | layout SQLite sans migrations AsyncStorage ni hydratation cloud | remonté, à vérifier | `sqlitePreviewGraph.test.ts` |
| Partie classique | `app/classic.tsx`, `ClassicGameScreen`, `GameContext` | moteur, voix, pendule, plateau | sessions d’activité et préférences sur `kv_docs` | adapté ; le plateau historique recopie `board()` après chaque coup | `sqlitePreviewBoard.test.ts` |
| Répertoire d’ouvertures | `app/openings/*` sauf communauté | écrans, SRS, maîtrise, étude, révision | corpus lu dans `sqlitepreview-guest.db` ; session cloud hydratée hors ligne pour lever l’attente `sessionReady` | adapté, à vérifier | `sqlitePreviewProductStorage.test.ts`, `sqlitePreviewGraph.test.ts` |
| Import PGN parties | `app/parties/import.tsx`, `app/parties/index.tsx` | bibliothèque historique | magasin invité : suppression de dossiers et sous-dossiers, empreinte `fingerprintGame`, pagination | adapté ; import concurrent ne déclare que les lignes réellement insérées | `sqlitePreviewStructure.test.ts` |
| Relecture / analyse | `app/parties/analyzer.tsx` | analyseur historique | même magasin SQLite | adapté, à vérifier | relecture SQL |
| Progression et statistiques | `app/records.tsx` | hub historique | records historiques sur documents `kv_docs` ; compteurs vc4 relus et marqués adoptés sans inventer d’historique de lignes | adapté, à vérifier | `sqlitePreviewStructure.test.ts` |
| Diagnostic stockage | `app/diagnostic-stockage.tsx` | écran historique | destination rouverte ; la lecture physique passe par l’adaptateur SQLite | remonté, à vérifier | graphe de routes |
| Mémorisation | `app/blind.tsx` | écran et records historiques | records sur `kv_docs` | remonté, à vérifier | routes |
| Puzzles et finales | `app/puzzles/*` | écrans historiques | persistance `kv_docs` | remonté, à vérifier | routes |
| Vision | `app/visualisation/*` | écrans historiques | records sur `kv_docs` | remonté, à vérifier | routes |
| Culture générale | `app/quiz-ouverture/*` | écrans historiques | records sur `kv_docs` | remonté, à vérifier | routes |
| Préférences et traductions | `app/parametres.tsx`, `PreferencesStore` | écran et dictionnaire historiques | document `anychess.preferences.user.v1` dans `kv_docs` | adapté, à vérifier | relecture préférences |
| Profil, compte, sync | `app/profil.tsx`, `app/utilisateur.tsx`, `app/creer-compte.tsx` | aucun écran de compte | rester fermé | fermé | écran fermé |
| Sauvegardes locales | `app/sauvegardes.tsx` | même en-tête, inventaire, création et restauration | générations SQLite locales, sans `.anychess` ni sync | adapté, corrections B1–B5 pour contre-audit | `sqlitePreviewBackupRestore.test.ts`, `sqlitePreviewBackupRestoreBlocking.test.ts` |
| Communauté | `app/openings/community/*` | aucun | rester fermé | fermé | écran fermé |
| Stockfish | `lib/engines` | moteur historique | aucun changement de stockage | remonté avec la partie classique | à vérifier sur appareil |
| Voix | `SpeechService` | reconnaissance et synthèse historiques | préférences SQLite | remonté avec les modes | à vérifier sur appareil |

## Défaut vc4

Dans le bundle Android `40e61506`, React Compiler mémorisait `boardFromFen(chess.fen())` sur l’identité de l’objet `Chess`. Les coups mettaient à jour la liste SAN, le plateau restait sur la position initiale.

La partie classique affichée est désormais l’écran historique. `useSharedPlayState` recopie `board()` et `history()` dans l’état React après chaque coup. Le test vérifie la ligne Pixel `e4 d5 Nf3 c6 Bc4 g5 g4` : FEN, dernier coup et cases concordent.

Aucun appareil Android ni émulateur n’était disponible dans cet environnement. La reproduction Pixel reste à faire sur la prochaine livraison.

## Garanties conservées

- fichier `sqlitepreview-guest.db`, origine `native_blank_v1`, propriétaire `guest` ;
- aucune base historique, aucun nom `anychess_openings_v1.db` ;
- aucun repli métier AsyncStorage ;
- comptes et synchronisation fermés ; sauvegardes locales SQLite dans la vc7, sans récupération AsyncStorage ;
- la vc6 reste la référence Pixel validée ; la vc7 est la livraison compilée pour qualifier les sauvegardes, installable par-dessus la vc6 ;
- une connexion SQLite invitée réutilisée, écritures multiples atomiques, compteurs de progression relus sans recréer l’espace ;
- suppressions de bibliothèque tracées, échec à mi-parcours annulé, croissance des documents bornée après remplacements et suppressions.

Les routes encore absentes restent le laboratoire de stockage, la répétition produit et les écrans de développement. `+native-intent` est réexporté pour les liens de développement.

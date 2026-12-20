# Matrice de parité AnyChess historique / SQLite Essai

Référence produit : les écrans historiques sous `artifacts/mobile/app/`.
La racine routeur reste `sqlitePreview/app`, et chaque route produit réexporte l’écran historique correspondant.

Base SQLite conservée : `sqlitepreview-guest.db`, sans repli AsyncStorage.
Le module natif AsyncStorage est redirigé vers `guestAsyncStorage`, qui écrit dans `kv_docs`.
Comptes, sauvegardes personnelles, synchronisation et communauté restent fermés.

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
| Import PGN parties | `app/parties/import.tsx`, `app/parties/index.tsx` | bibliothèque historique | `getActiveGameLibraryStore` injecté sur les tables `games` / `game_folders` | adapté ; la partie vc1 et un import PGN se relisent | `sqlitePreviewProductStorage.test.ts` |
| Relecture / analyse | `app/parties/analyzer.tsx` | analyseur historique | même magasin SQLite | adapté, à vérifier | relecture SQL |
| Progression et statistiques | `app/records.tsx` | hub historique | magasins de records sur `kv_docs` | adapté, à vérifier | document de progression |
| Mémorisation | `app/blind.tsx` | écran et records historiques | records sur `kv_docs` | remonté, à vérifier | routes |
| Puzzles et finales | `app/puzzles/*` | écrans historiques | persistance `kv_docs` | remonté, à vérifier | routes |
| Vision | `app/visualisation/*` | écrans historiques | records sur `kv_docs` | remonté, à vérifier | routes |
| Culture générale | `app/quiz-ouverture/*` | écrans historiques | records sur `kv_docs` | remonté, à vérifier | routes |
| Préférences et traductions | `app/parametres.tsx`, `PreferencesStore` | écran et dictionnaire historiques | document `anychess.preferences.user.v1` dans `kv_docs` | adapté, à vérifier | relecture préférences |
| Profil, compte, sync | `app/profil.tsx`, `app/utilisateur.tsx`, `app/creer-compte.tsx` | aucun écran de compte | rester fermé | fermé | écran fermé |
| Sauvegardes personnelles | `app/sauvegardes.tsx` | aucun | qualification séparée | fermé | tests C2 |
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
- comptes, sauvegardes personnelles et synchronisation fermés ;
- pas d’APK avant la prochaine livraison significative.

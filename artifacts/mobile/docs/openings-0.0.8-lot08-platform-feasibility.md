# Lot 08 — Faisabilité imports Chess.com / Lichess

## Décision produit

- **Livré** : import PGN manuel (fichier / collage / multi) + boutons « Ouvrir » vers les pages d’export.
- **Complément simple** : récupération **ponctuelle** des parties **publiques** Lichess par pseudo (`fetchLichessPublicGamesPgn`, max 20, Accept PGN).
- **Reporté** : fetch Chess.com public (archives mensuelles JSON) ; sync auto ; OAuth ; liaison permanente de comptes ; jobs arrière-plan.

## Lichess

| Critère | Détail |
|---------|--------|
| Endpoint | `GET https://lichess.org/api/games/user/{username}` |
| Auth | Non requise pour parties publiques |
| Format | PGN (`Accept: application/x-chess-pgn`) |
| Limites | Rate-limit HTTP 429 — pas de polling |
| ToS | Respecter l’API officielle ; usage interactif utilisateur uniquement |
| Risque stabilité | Faible si one-shot + cap |

**Statut Lot 08** : implémenté comme import manuel complémentaire (champ pseudo + bouton).

## Chess.com

| Critère | Détail |
|---------|--------|
| Endpoint | `GET https://api.chess.com/pub/player/{username}/games/{YYYY}/{MM}` |
| Auth | Non requise pour archives publiées |
| Format | JSON avec champs PGN par partie |
| Complexité | Pagination mensuelle, choix de période UX |
| ToS | API publique documentée — pas de scraping HTML |

**Statut Lot 08** : `fetchChessComPublicGamesPgn` renvoie `unsupported` ; UI pointe vers `https://www.chess.com/games/archive`.

## Non-objectifs

- Pas de synchronisation automatique.
- Pas de récupération en arrière-plan.
- Pas de liaison permanente de comptes externes.
- Une partie importée **n’entre jamais** automatiquement dans le répertoire d’ouvertures.

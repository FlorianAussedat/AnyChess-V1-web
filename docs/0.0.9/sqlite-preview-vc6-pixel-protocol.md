# Recette Pixel — AnyChess SQLite Essai vc6

**APK :** [téléchargement direct](https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.9-sqlitepreview-vc6-7b7cf6c9/AnyChess-SQLite-Essai-0.0.9-vc6-7b7cf6c9.apk)  
**SHA-256 APK :** `aaafa2532a4fa87c9cb07ec8ff17b7682c4e806e793ab57d8efe5ad585ca989c`  
**SHA embarqué :** `7b7cf6c989708bbdc6240add7d27c04a4c2bdad3`  
**SHA-256 bundle Hermes :** `f320161a243a98332899ac5f698f10c098b88aa6e14413f986e9e0064479b515`  
**Package :** `com.anychess.sqlitepreview` · **versionCode 6** · arm64-v8a  
**Certificat :** `29:69:7D:10:5D:F1:5D:86:B6:8E:43:C1:25:C0:76:F9:7F:16:76:AA:25:48:82:00:7A:C8:12:15:CA:0A:7E:83`

Laisser l’ancienne Preview installée. Ne pas désinstaller SQLite Essai. Ne pas effacer ses données. Ne pas restaurer de sauvegarde Preview dans cette application.

## Installation

1. Télécharger uniquement `AnyChess-SQLite-Essai-0.0.9-vc6-7b7cf6c9.apk`.
2. Vérifier le SHA-256 du fichier avant installation.
3. Installer par-dessus la vc5. Android doit accepter la mise à jour. Un refus de signature ou de version arrête la recette.
4. Au premier lancement, l’application doit rouvrir l’espace existant. Les dossiers, parties, préférences et records déjà présents doivent rester.

## Défauts de la vc5

Toujours hors ligne.

1. Ouvertures : ouvrir le répertoire. L’écran doit s’afficher sans rester longtemps sur le chargement, même avec peu de lignes. Revenir en arrière, rouvrir Ouvertures : le chargement doit rester court.
2. Parties : coller un PGN d’une seule partie complète et l’enregistrer. L’import doit se terminer rapidement. La partie doit apparaître une seule fois. Réimporter le même PGN : aucun nouvel identifiant, le doublon est signalé.
3. Partie classique sans analyse : jouer quelques coups, revenir en arrière, confirmer Quitter. L’écran précédent doit revenir tout de suite.
4. Partie classique avec analyse : activer l’analyse, jouer quelques coups. L’évaluation doit suivre la position et l’adversaire doit encore répondre. Revenir en arrière et confirmer Quitter. Abandonner depuis le bouton d’abandon. Dans les deux cas, l’écran ne doit pas rester bloqué.
5. Retour : depuis Parties, Ouvertures, Records, Paramètres, un dossier, une partie, un puzzle et un exercice, le bouton retour et le retour Android doivent ramener à l’écran précédent. Pendant une partie ou un exercice, Annuler reste sur place ; confirmer quitte.

## Conservation et fonctions historiques

Reprendre ensuite la recette vc5 : conservation hors ligne, partie classique `e4 d5 Nf3 c6 Bc4 g5 g4`, ouvertures, relecture d’une partie, records, puzzles ou finales, mémorisation, vision, quiz. Compte, sauvegarde personnelle et synchronisation restent fermés. L’ancienne Preview doit démarrer comme avant.

## Arrêt de recette

Arrêter et noter le motif si :

- l’installation par-dessus la vc5 est refusée ;
- l’espace est recréé ou les données notées avant la mise à jour ont disparu ;
- le répertoire, l’import d’un PGN simple, ou la sortie d’une partie avec analyse restent bloqués ;
- le retour ne ramène pas à l’écran précédent ;
- le plateau classique ne suit plus les coups ;
- un écran historique produit est absent ou remplacé ;
- un compte, une sauvegarde personnelle ou une synchronisation s’ouvre.

## Hors recette vc6

Les mesures à 1 000 et 10 000 parties, l’optimisation des instantanés complets, et la restitution des anciens compteurs dans Records restent pour les lots suivants.

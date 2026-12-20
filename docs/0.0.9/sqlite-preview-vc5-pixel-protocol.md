# Recette Pixel — AnyChess SQLite Essai vc5

**APK :** [téléchargement direct](https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.9-sqlitepreview-vc5-f3eb760d/AnyChess-SQLite-Essai-0.0.9-vc5-f3eb760d.apk)  
**SHA-256 APK :** `96cbdbc557e9be85be4e020b756b893eb3955430ff5a17e1f037b71db4c7f8ac`  
**SHA embarqué :** `f3eb760d7a96b4f50ead13ae2e9fb2065e7cf2b3`  
**SHA-256 bundle Hermes :** `e5520ccf913c4e2ba3efcf6e9ab4aae40c1dfea245c788c3ec830a8c6e7308d6`  
**Package :** `com.anychess.sqlitepreview` · **versionCode 5** · arm64-v8a  
**Certificat :** `29:69:7D:10:5D:F1:5D:86:B6:8E:43:C1:25:C0:76:F9:7F:16:76:AA:25:48:82:00:7A:C8:12:15:CA:0A:7E:83`

Laisser l’ancienne Preview installée. Ne pas désinstaller SQLite Essai. Ne pas effacer ses données. Ne pas restaurer de sauvegarde Preview dans cette application.

## Avant la mise à jour, sur la vc4 encore installée

Noter, sans modifier les données :

1. Les dossiers et sous-dossiers de Parties, et le nom d’au moins une partie importée.
2. Une annotation ou un commentaire déjà présent sur une partie, s’il en existe.
3. La langue et les préférences visibles dans Paramètres.
4. Un score ou un record déjà obtenu dans Records, puzzles, mémorisation ou vision.
5. La présence de la partie d’essai conservée, si elle est encore dans la bibliothèque.

Si la vc4 n’est pas installée, installer d’abord la vc4 publiée, créer ces repères, puis seulement ensuite installer la vc5 par-dessus.

## Installation

1. Télécharger uniquement `AnyChess-SQLite-Essai-0.0.9-vc5-f3eb760d.apk`.
2. Vérifier le SHA-256 du fichier avant installation.
3. Installer par-dessus la vc4. Android doit accepter la mise à jour. Un refus de signature ou de version arrête la recette.
4. Au premier lancement, l’application doit rouvrir l’espace existant. Elle ne doit pas recréer une bibliothèque vide ni réintroduire seulement les données d’exemple.

## Conservation hors ligne

Mode avion pour toute cette section.

1. Relancer SQLite Essai. Les dossiers, parties, annotations, langue, préférences et records notés avant la mise à jour doivent être encore là.
2. Forcer l’arrêt, relancer une seconde fois. Les mêmes repères doivent rester.
3. Importer un PGN court dans un sous-dossier. Le compte rendu ne doit compter que les parties réellement ajoutées. Réimporter le même PGN : aucun nouvel identifiant, le doublon est signalé.
4. Créer un dossier parent et un sous-dossier, y placer une partie, puis supprimer le parent avec le choix historique de suppression du contenu. Le parent, le sous-dossier et la partie doivent disparaître. Les autres dossiers et parties restent.
5. Changer la langue, forcer l’arrêt, relancer : la langue choisie reste.
6. Ouvrir Paramètres puis Diagnostic stockage. L’écran historique s’ouvre. Le diagnostic ne doit pas proposer de recréer l’espace.

## Fonctionnalités historiques

Toujours hors ligne, sauf mention contraire.

1. Accueil : logo, cartes de mode, navigation vers Parties, Ouvertures, Records et Paramètres.
2. Partie classique contre Stockfish : jouer `e4 d5 Nf3 c6 Bc4 g5 g4`. Après chaque coup, les pièces affichées doivent suivre la position. Le plateau ne doit pas rester sur la position initiale. La voix et le moteur doivent répondre.
3. Quitter la partie classique, y revenir : l’écran ne doit pas rester bloqué sur une session d’ouverture précédente.
4. Ouvertures : ouvrir le répertoire, une étude ou un entraînement déjà présent, jouer une ligne courte, quitter, revenir. La progression locale doit rester.
5. Parties : ouvrir une partie conservée, la relire, ouvrir l’analyseur, revenir à la liste.
6. Records : les catégories historiques s’ouvrent. Les totaux agrégés de la sonde vc4 ne sont pas exigés sur cet écran ; leur restitution dans Records reste un lot suivant.
7. Puzzles ou finales, mémorisation, vision, quiz d’ouverture : ouvrir chaque hub, jouer un exercice court, revenir. Un record obtenu doit survivre à un arrêt forcé.
8. Compte, création de compte, profil distant et sauvegardes personnelles : l’écran indique que ces fonctions restent fermées. Aucune demande de connexion Supabase.

## Réseau

1. Relancer avec Wi-Fi. Toujours aucun écran de compte, aucune synchronisation, aucune demande Supabase.
2. Ouvrir l’ancienne Preview. Elle doit démarrer comme avant. Ses données ne doivent pas avoir changé.

## Arrêt de recette

Arrêter et noter le motif si :

- l’installation par-dessus la vc4 est refusée ;
- l’espace est recréé ou les repères notés avant la mise à jour ont disparu ;
- le plateau classique ne suit plus les coups ;
- un écran historique produit est absent ou remplacé par un écran provisoire ;
- un compte, une sauvegarde personnelle ou une synchronisation s’ouvre.

## Hors recette vc5

Les mesures à 1 000 et 10 000 parties, l’optimisation des instantanés complets, et la restitution des anciens compteurs dans Records restent pour les lots suivants. Le laboratoire de stockage, la répétition produit et les écrans de développement restent absents.

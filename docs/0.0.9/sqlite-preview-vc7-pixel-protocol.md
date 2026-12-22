# Recette Pixel — AnyChess SQLite Essai vc7

**APK :** [téléchargement direct](https://github.com/FlorianAussedat/AnyChess-V1-web/releases/download/v0.0.9-sqlitepreview-vc7-da992125/AnyChess-SQLite-Essai-0.0.9-vc7-da992125.apk)  
**SHA-256 APK :** `9992d157e52d96bd81924f3215ea138c233c82ce9512d20e26456128cf97fc7c`  
**SHA embarqué :** `da9921250854663d6d51dfe40d07184a735eb7ae`  
**SHA-256 bundle Hermes :** `bf1a6da6244ac6afdb3b3816fc54cc3ca16846748294494c56772925eb7ed5d5`  
**Package :** `com.anychess.sqlitepreview` · **versionCode 7** · arm64-v8a  
**Certificat :** `29:69:7D:10:5D:F1:5D:86:B6:8E:43:C1:25:C0:76:F9:7F:16:76:AA:25:48:82:00:7A:C8:12:15:CA:0A:7E:83`

Laisser l’ancienne Preview installée. Ne pas désinstaller SQLite Essai. Ne pas effacer ses données. Ne pas restaurer de sauvegarde Preview ni de fichier `.anychess` dans cette application. Toute la recette se fait hors ligne, sauf le téléchargement de l’APK.

## Avant la mise à jour, sur la vc6 encore installée

Noter, sans modifier les données :

1. Les dossiers et sous-dossiers de Parties, et le nom d’au moins une partie déjà présente.
2. Une annotation ou un commentaire déjà présent, s’il en existe.
3. La langue et les préférences visibles dans Paramètres.
4. Un score ou un record déjà obtenu dans Records, puzzles, mémorisation ou vision.
5. La présence de la partie d’essai conservée, si elle est encore dans la bibliothèque.

Si la vc6 n’est pas installée, installer d’abord la vc6 publiée, créer ces repères, puis seulement ensuite installer la vc7 par-dessus.

## Installation

1. Télécharger uniquement `AnyChess-SQLite-Essai-0.0.9-vc7-da992125.apk`.
2. Vérifier le SHA-256 du fichier avant installation.
3. Installer par-dessus la vc6. Android doit accepter la mise à jour. Un refus de signature ou de version arrête la recette.
4. Au premier lancement, l’application doit rouvrir l’espace existant. Les dossiers, parties, annotations, préférences et records notés avant la mise à jour doivent rester. L’espace ne doit pas être recréé.

## Conservation et fonctions historiques

1. Forcer l’arrêt, relancer. Les mêmes repères doivent rester.
2. Accueil, Parties, Ouvertures, Records et Paramètres s’ouvrent comme en vc6. Le plateau classique suit encore `e4 d5 Nf3 c6 Bc4 g5 g4`.
3. Depuis Parties, Ouvertures, Records, Paramètres, un dossier, une partie, un puzzle et un exercice, le retour ramène à l’écran précédent.
4. Paramètres affiche encore `Sauvegardes et restauration`. `Synchronisation et sauvegardes` ouvre Mes données et indique que les comptes et la synchronisation restent fermés. Aucune demande de connexion.

## Sauvegardes et restaurations

Ouvrir Paramètres, puis `Sauvegardes et restauration`. L’écran `Mes sauvegardes` doit s’afficher. Au premier passage, l’état peut être `Aucune sauvegarde fichier pour l’instant`.

1. Noter le nombre de parties et les dossiers affichés dans `CONTENU DE TA SAUVEGARDE`.
2. Toucher `Créer une sauvegarde`. La création doit se terminer. Le message indique `Sauvegarde créée` et un identifiant `gen-…`. L’état devient `Tes données sont sauvegardées`. Noter cet identifiant : c’est la génération A.
3. Importer un PGN court d’une partie encore absente, ou changer la langue. Forcer l’arrêt, relancer : le changement reste, et la génération A reste visible dans Mes sauvegardes.
4. Toucher `Restaurer une sauvegarde`, puis `Remplacer mes données`. La restauration doit se terminer par `Restauration terminée.` Le changement de l’étape 3 doit disparaître. Les repères notés avant la mise à jour, et le contenu présent au moment de la génération A, doivent revenir. Forcer l’arrêt, relancer : le contenu restauré reste.
5. Créer une seconde sauvegarde. Noter l’identifiant : c’est la génération B. L’écran doit aussi proposer l’identifiant de la génération A.
6. Importer une autre partie absente, ou changer à nouveau la langue.
7. Toucher l’identifiant de la génération A, puis `Remplacer mes données`. Après restauration, le contenu doit être celui de A, pas celui de B ni le changement de l’étape 6.
8. Toucher `Restaurer une sauvegarde`, puis `Remplacer mes données`. Après restauration, le contenu doit être celui de B.
9. Position sans coups : Parties, `Importer un PGN / FEN`, `Coller un FEN`, coller `rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1`. L’analyseur s’ouvre sur cette position. Toucher `Sauvegarder`. La partie doit apparaître dans la bibliothèque, sans coups. Créer une sauvegarde : la création ne doit pas échouer. Importer ensuite une autre partie absente, puis restaurer la génération qui contient la FEN. La position FEN doit revenir sans coups ajoutés, et la partie importée après cette sauvegarde doit disparaître.
10. Pendant une création ou une restauration, l’écran reste utilisable ensuite : pas de bibliothèque vide, pas de message de base inaccessible.

`Annuler` dans l’aperçu de restauration doit laisser les données en place.

## Arrêt de recette

Arrêter et noter le motif si :

- l’installation par-dessus la vc6 est refusée ;
- l’espace est recréé ou les données notées avant la mise à jour ont disparu ;
- une sauvegarde ou une restauration échoue alors que l’espace invité est intact ;
- une restauration laisse le changement fait après la sauvegarde, ou fait disparaître un repère présent au moment de cette sauvegarde ;
- la génération précédente n’est plus proposable après une seconde sauvegarde ;
- une position FEN enregistrée sans coups empêche la création de la sauvegarde ;
- le plateau classique ne suit plus les coups ;
- un écran historique produit est absent ou remplacé ;
- un compte, une sauvegarde personnelle `.anychess` ou une synchronisation s’ouvre.

## Hors recette vc7

Les mesures à 1 000 et 10 000 parties, l’optimisation des instantanés complets, la restitution des anciens compteurs dans Records, l’export d’un fichier hors de l’application, et la preuve `fsync` Android restent pour les lots suivants.

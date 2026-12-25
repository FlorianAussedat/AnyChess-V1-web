# AnyChess 0.1.0 — Recette Pixel lots 03 et 04

Cette recette se fait sur le Pixel 8 Pro, avec AnyChess Preview. AnyChess Dev reste installée et n’est pas désinstallée.

APK : AnyChess Preview `com.anychess.next.preview`, version `0.1.0`, versionCode `1`.
SHA embarqué : `b5f88c472d851949dd43fe718222980033594ac6`.
SHA-256 de l’APK : `69f7f7dc4f64619fc60df9d281c82d631aed55fe62a23a03687c9a32cf10f8e6`.
Certificat : `93:68:95:39:C5:DF:31:60:47:0B:C5:A0:BC:D0:EF:3A:6B:E2:FA:5B:8D:29:30:36:E1:E0:E1:2E:74:35:A3:4B`.

Cette APK contient le lot 03 et le lot 04. La synchronisation métier reste désactivée. Ne pas installer un fichier dont le SHA-256 diffère.

Preview et Dev sont deux applications. Les données locales de Dev ne passent pas dans Preview. Une sauvegarde cloud Preview n’apparaît pas dans Dev.

La réinstallation de Preview efface seulement les données locales de Preview. Elle n’est faite qu’après l’étape 8, lorsque la sauvegarde cloud est listée.

Ne pas confirmer, récupérer ni supprimer `marie.beloeuvre@hotmail.com`. Le compte confirmé déjà utilisé est `marie.beloeuvre@hotmail.fr`.

## Avant de commencer

1. Vérifier que le SHA-256 du fichier téléchargé correspond à celui annoncé.
2. Laisser AnyChess Dev en place.
3. Si AnyChess Preview est déjà installée avec le certificat Preview 0.1.0, installer par-dessus. Sinon installer Preview à côté de Dev.

## Comptes et persistance locale

4. Ouvrir AnyChess Preview, sans Metro.
5. Sans compte, ouvrir Mes sauvegardes. La partie cloud indique qu’il faut se connecter. Aucune sauvegarde cloud n’est proposée.
6. Se connecter avec le compte confirmé. Vérifier le pseudo et la mascotte déjà connus, le statut de sauvegarde locale, et la mention que la synchronisation distante est désactivée.
7. Sur Preview, créer une donnée locale reconnaissable, par exemple un dossier ou une partie. Fermer l’application, la rouvrir, et vérifier que cette donnée est encore là.

## Sauvegarde cloud

8. Ouvrir Mes sauvegardes. Toucher « Créer une sauvegarde cloud ». Attendre « Sauvegarde cloud créée et vérifiée. » Si le même contenu a déjà été copié, le message est « Une sauvegarde cloud identique existe déjà. »
9. Vérifier que la copie apparaît dans la liste, avec une date et une taille. Tant que cette ligne n’est pas visible, ne pas désinstaller Preview.
10. Toucher une seconde fois « Créer une sauvegarde cloud » sans modifier les données. Le message attendu est celui de la copie identique. La liste ne doit pas gagner une seconde copie du même contenu.
11. Toucher « Restaurer cette sauvegarde cloud », puis annuler. La donnée de l’étape 7 reste en place.

## Restauration après réinstallation

12. Relire l’étape 9. La sauvegarde cloud doit être listée. Noter la donnée reconnaissable de l’étape 7.
13. Désinstaller uniquement AnyChess Preview. AnyChess Dev reste installée.
14. Réinstaller la même APK Preview, vérifiée par le même SHA-256.
15. Se reconnecter au même compte. La donnée locale de l’étape 7 peut avoir disparu, parce que la réinstallation a effacé les données de Preview.
16. Ouvrir Mes sauvegardes. La sauvegarde cloud de l’étape 9 doit être listée.
17. Restaurer cette sauvegarde et confirmer. Vérifier le message de restauration, puis que la donnée notée à l’étape 12 est revenue.
18. Fermer Preview, la rouvrir, et vérifier que la donnée restaurée est toujours là.

## Séparation

19. Ouvrir AnyChess Dev. Les données locales de Dev sont celles laissées avant cette recette. La sauvegarde cloud créée dans Preview n’y est pas proposée.

Si une étape échoue, s’arrêter et noter le message affiché. Ne pas réessayer une désinstallation.

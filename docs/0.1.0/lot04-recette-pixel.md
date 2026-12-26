# AnyChess 0.1.0 — Recette Pixel lots 03 et 04

Cette recette se fait sur le Pixel 8 Pro, avec AnyChess Preview. AnyChess Dev reste installée et n’est pas désinstallée.

APK : AnyChess Preview `com.anychess.next.preview`, version `0.1.0`, versionCode `2`.
SHA embarqué : `12a356d2bbf40321e8faac5d8df88cb854fb2bf0`.
SHA-256 de l’APK : `f71af3728d1eff90ff5a5c33a085c180ee790a64356d8c9b60c5384a2e48d351`.
Certificat : `93:68:95:39:C5:DF:31:60:47:0B:C5:A0:BC:D0:EF:3A:6B:E2:FA:5B:8D:29:30:36:E1:E0:E1:2E:74:35:A3:4B`.

Cette APK contient le lot 03 et le lot 04. Elle s’installe par-dessus la Preview vc1, avec le même paquet et le même certificat. Les données locales de la vc1 doivent rester en place. La synchronisation métier reste désactivée. Ne pas installer un fichier dont le SHA-256 diffère.

Preview et Dev sont deux applications. Les données locales de Dev ne passent pas dans Preview. Une sauvegarde cloud Preview n’apparaît pas dans Dev.

La réinstallation de Preview efface seulement les données locales de Preview. Elle n’est faite qu’après l’étape 10, lorsque la sauvegarde cloud est listée.

Ne pas confirmer, récupérer ni supprimer `marie.beloeuvre@hotmail.com`. Le compte confirmé déjà utilisé est `marie.beloeuvre@hotmail.fr`.

## Avant de commencer

1. Vérifier que le SHA-256 du fichier téléchargé correspond à celui annoncé.
2. Laisser AnyChess Dev en place.
3. Installer cette APK par-dessus la Preview vc1 déjà présente. Ne pas désinstaller Preview.

## Comptes et persistance locale

4. Ouvrir AnyChess Preview, sans Metro. Vérifier que le dossier, la partie et les annotations déjà créés sur la vc1 sont encore là.
5. Sans se déconnecter, ouvrir Mes sauvegardes. La sauvegarde locale du 26 décembre reste visible, avec « Sauvegarde valide ».
6. Vérifier le pseudo, la mascotte, le statut de sauvegarde locale, et la mention que la synchronisation distante est désactivée.

## Sauvegarde cloud

7. Dans Mes sauvegardes, le bloc Sauvegarde cloud ne doit plus afficher « La sauvegarde cloud est indisponible pour le moment. » Si un échec apparaît, il est dans ce bloc, avec l’étape, le code, la date et l’heure. Le bouton « Copier le diagnostic » ne doit contenir ni jeton ni mot de passe.
8. Toucher « Créer une sauvegarde cloud ». Attendre « Sauvegarde cloud créée et vérifiée. » Si le même contenu a déjà été copié, le message est « Une sauvegarde cloud identique existe déjà. »
9. Vérifier que la copie apparaît dans la liste, avec une date et une taille. Tant que cette ligne n’est pas visible, ne pas désinstaller Preview.
10. Toucher une seconde fois « Créer une sauvegarde cloud » sans modifier les données. Le message attendu est celui de la copie identique. La liste ne doit pas gagner une seconde copie du même contenu.
11. Toucher « Restaurer cette sauvegarde cloud », puis annuler. Les données locales de l’étape 4 restent en place.

## Restauration après réinstallation

12. Relire l’étape 9. La sauvegarde cloud doit être listée. Noter la donnée reconnaissable de l’étape 4.
13. Désinstaller uniquement AnyChess Preview. AnyChess Dev reste installée.
14. Réinstaller la même APK Preview, vérifiée par le même SHA-256.
15. Se reconnecter au même compte. La donnée locale de l’étape 4 peut avoir disparu, parce que la réinstallation a effacé les données de Preview.
16. Ouvrir Mes sauvegardes. La sauvegarde cloud de l’étape 9 doit être listée.
17. Restaurer cette sauvegarde et confirmer. Vérifier le message de restauration, puis que la donnée notée à l’étape 12 est revenue.
18. Fermer Preview, la rouvrir, et vérifier que la donnée restaurée est toujours là.

## Séparation

19. Ouvrir AnyChess Dev. Les données locales de Dev sont celles laissées avant cette recette. La sauvegarde cloud créée dans Preview n’y est pas proposée.

Si une étape échoue, s’arrêter et noter le message affiché, ainsi que l’étape, le code et l’heure du diagnostic cloud. Ne pas réessayer une désinstallation.

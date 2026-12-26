# AnyChess 0.1.0 — Recette Pixel Preview vc4, lots 03 et 04

Cette recette se fait sur le Pixel 8 Pro, avec AnyChess Preview. AnyChess Dev reste installée et n’est pas désinstallée.

APK : AnyChess Preview `com.anychess.next.preview`, version `0.1.0`, versionCode `4`.
SHA embarqué : `b57fa67da16103bb3322e48b88751f72b1d9a822`.
SHA-256 de l’APK : `a0421f40a4d4c508c86f6939435b0dbf671655f199d2b2d578bc8f36587749ba`.
Certificat : `93:68:95:39:C5:DF:31:60:47:0B:C5:A0:BC:D0:EF:3A:6B:E2:FA:5B:8D:29:30:36:E1:E0:E1:2E:74:35:A3:4B`.
Lien temporaire : https://situations-morgan-characteristics-preliminary.trycloudflare.com/AnyChess-Preview-0.1.0-vc4-b57fa67d.apk

Cette APK contient le lot 03, le lot 04, le renouvellement de session et l’envoi binaire corrigé. Elle s’installe par-dessus la Preview vc3, avec le même paquet et le même certificat. Les données locales de la vc3 doivent rester en place. La synchronisation métier reste désactivée. Ne pas installer un fichier dont le SHA-256 diffère.

Preview et Dev sont deux applications. Les données locales de Dev ne passent pas dans Preview. Une sauvegarde cloud Preview n’apparaît pas dans Dev.

Les étapes destructives n’utilisent que des données de test, et seulement après une sauvegarde cloud déjà listée et vérifiée. La réinstallation de Preview efface seulement les données locales de Preview. Elle n’est faite qu’après l’étape 14.

Ne pas confirmer, récupérer ni supprimer `marie.beloeuvre@hotmail.com`. Le compte confirmé déjà utilisé est `marie.beloeuvre@hotmail.fr`.

Lot 04 reste NO-GO tant que ce cycle réel n’est pas démontré.

## 1. Mise à jour sans perte de données

1. Vérifier que le SHA-256 du fichier téléchargé correspond à celui annoncé.
2. Laisser AnyChess Dev en place.
3. Installer cette APK par-dessus la Preview vc3 déjà présente. Ne pas désinstaller Preview.
4. Ouvrir AnyChess Preview, sans Metro. Vérifier que le dossier, la partie et les annotations déjà présents sur la vc3 sont encore là.
5. Sans se déconnecter, ouvrir Mes sauvegardes. La sauvegarde locale déjà créée reste visible, avec « Sauvegarde valide ».
6. Vérifier le pseudo, la mascotte, le statut de sauvegarde locale, et la mention que la synchronisation distante est désactivée.

Si ces données manquent, s’arrêter. Ne pas créer de sauvegarde cloud et ne pas désinstaller.

## 2. Session après une longue pause

7. Laisser Preview fermée ou en arrière-plan assez longtemps pour que le jeton d’accès expire, puis rouvrir Mes sauvegardes sans se déconnecter. La liste cloud doit s’afficher, ou demander une reconnexion si le renouvellement est réellement impossible. Elle ne doit pas afficher seulement `sqlite_cloud_backup_unavailable`.
8. Si une reconnexion est demandée, se reconnecter. Les données locales de l’étape 4 restent en place.

## 3. Création réelle d’une sauvegarde cloud

9. Dans Mes sauvegardes, le bloc Sauvegarde cloud ne doit pas afficher « La sauvegarde cloud est indisponible pour le moment. » Si un échec apparaît, le diagnostic copié contient la version, le versionCode, le SHA, la variante, l’étape, la sous-étape, le code, et l’heure UTC. Il ne contient ni jeton, ni mot de passe, ni e-mail.
10. Toucher « Créer une sauvegarde cloud ». Attendre « Sauvegarde cloud créée et vérifiée. » Si le même contenu a déjà été copié, le message est « Une sauvegarde cloud identique existe déjà. »

## 4. Vérification distante et détection des doublons

11. Vérifier que la copie apparaît dans la liste, avec une date et une taille. Tant que cette ligne n’est pas visible, ne pas désinstaller Preview.
12. Toucher une seconde fois « Créer une sauvegarde cloud » sans modifier les données. Le message attendu est celui de la copie identique. La liste ne doit pas gagner une seconde copie du même contenu.
13. Toucher « Restaurer cette sauvegarde cloud », puis annuler. Les données locales de l’étape 4 restent en place.

## 5. Deuxième sauvegarde après modification

14. Relire l’étape 11. La première sauvegarde cloud doit être listée. Noter le dossier, la partie et les annotations de l’étape 4.
15. Créer un dossier de test reconnaissable, par exemple `Essai vc4`, avec une partie et une annotation. Ne pas modifier les données déjà présentes avant cette recette, sauf pour cette donnée de test.
16. Créer une seconde sauvegarde cloud. Elle doit apparaître comme une nouvelle ligne, distincte de la première.

## 6. Restauration après réinstallation

17. Relire l’étape 16. La seconde sauvegarde cloud doit être listée.
18. Désinstaller uniquement AnyChess Preview. AnyChess Dev reste installée.
19. Réinstaller la même APK Preview, vérifiée par le même SHA-256.
20. Se reconnecter au même compte. Les données locales de Preview peuvent avoir disparu, parce que la réinstallation a effacé les données de Preview.
21. Ouvrir Mes sauvegardes. Les sauvegardes cloud des étapes 11 et 16 doivent être listées.
22. Restaurer la sauvegarde de l’étape 16 et confirmer.

## 7. Comparaison des répertoires, parties et annotations

23. Vérifier que le dossier de test, sa partie et son annotation sont revenus.
24. Vérifier aussi que le dossier, la partie et les annotations notés à l’étape 14 sont revenus.

## 8. Persistance après redémarrage

25. Fermer Preview, la rouvrir, et vérifier que le dossier de test, la partie et l’annotation sont toujours là.

## 9. Interruption réseau pendant la sauvegarde et la restauration

Ces deux essais utilisent uniquement la donnée de test de l’étape 15, et seulement après les sauvegardes cloud déjà listées.

26. Couper le réseau, puis toucher « Créer une sauvegarde cloud ». L’échec doit s’afficher dans le bloc Sauvegarde cloud, avec un code de réseau ou d’indisponibilité. Les données locales restent en place. Rétablir le réseau, puis réessayer. La sauvegarde doit alors se terminer, ou signaler une copie identique si le contenu n’a pas changé.
27. Couper le réseau pendant « Restaurer cette sauvegarde cloud », après confirmation. L’échec doit s’afficher. Les données locales présentes avant cet essai doivent rester lisibles. Rétablir le réseau.

## 10. Les données locales survivent à une restauration échouée

28. Noter le dossier de test, la partie et l’annotation encore présents après l’étape 27.
29. Lancer une restauration de la sauvegarde de l’étape 11, puis couper le réseau ou annuler si l’écran le permet avant la fin. Si la restauration échoue, rouvrir Preview et vérifier que la donnée notée à l’étape 28 est toujours là.
30. Si la restauration de l’étape 29 a réussi et a remplacé les données de test, restaurer ensuite la sauvegarde de l’étape 16, vérifiée à l’étape 17, pour retrouver la donnée de test.

## Séparation

31. Ouvrir AnyChess Dev. Les données locales de Dev sont celles laissées avant cette recette. Les sauvegardes cloud créées dans Preview n’y sont pas proposées.

Si une étape échoue, s’arrêter et noter le message affiché, ainsi que l’étape, la sous-étape, le code et l’heure du diagnostic cloud. Ne pas réessayer une désinstallation.

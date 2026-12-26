# AnyChess 0.1.0 — Recette Pixel Preview vc3, lots 03 et 04

Cette recette se fait sur le Pixel 8 Pro, avec AnyChess Preview. AnyChess Dev reste installée et n’est pas désinstallée.

APK : AnyChess Preview `com.anychess.next.preview`, version `0.1.0`, versionCode `3`.
SHA embarqué : `38c6a26c6cd786a5eb0fb9dbd5bfa6e181c26ee7`.
SHA-256 de l’APK : `3b205d34b33f664052e8e7e073331eacdd58058fd6aede71194b83c4fbabd697`.
Certificat : `93:68:95:39:C5:DF:31:60:47:0B:C5:A0:BC:D0:EF:3A:6B:E2:FA:5B:8D:29:30:36:E1:E0:E1:2E:74:35:A3:4B`.
Lien temporaire : https://bones-analyze-confidential-vegetable.trycloudflare.com/AnyChess-Preview-0.1.0-vc3-38c6a26c.apk

Cette APK contient le lot 03, le lot 04, et les corrections de restauration interrompue. Elle s’installe par-dessus la Preview vc2, avec le même paquet et le même certificat. Les données locales de la vc2 doivent rester en place. La synchronisation métier reste désactivée. Ne pas installer un fichier dont le SHA-256 diffère.

Preview et Dev sont deux applications. Les données locales de Dev ne passent pas dans Preview. Une sauvegarde cloud Preview n’apparaît pas dans Dev.

Les étapes destructives n’utilisent que des données de test, et seulement après une sauvegarde cloud déjà listée et vérifiée. La réinstallation de Preview efface seulement les données locales de Preview. Elle n’est faite qu’après l’étape 12.

Ne pas confirmer, récupérer ni supprimer `marie.beloeuvre@hotmail.com`. Le compte confirmé déjà utilisé est `marie.beloeuvre@hotmail.fr`.

Lot 04 reste NO-GO tant que ce cycle réel n’est pas démontré.

## 1. Mise à jour sans perte de données

1. Vérifier que le SHA-256 du fichier téléchargé correspond à celui annoncé.
2. Laisser AnyChess Dev en place.
3. Installer cette APK par-dessus la Preview vc2 déjà présente. Ne pas désinstaller Preview.
4. Ouvrir AnyChess Preview, sans Metro. Vérifier que le dossier, la partie et les annotations déjà présents sur la vc2 sont encore là.
5. Sans se déconnecter, ouvrir Mes sauvegardes. La sauvegarde locale déjà créée reste visible, avec « Sauvegarde valide ».
6. Vérifier le pseudo, la mascotte, le statut de sauvegarde locale, et la mention que la synchronisation distante est désactivée.

Si ces données manquent, s’arrêter. Ne pas créer de sauvegarde cloud et ne pas désinstaller.

## 2. Création réelle d’une sauvegarde cloud

7. Dans Mes sauvegardes, le bloc Sauvegarde cloud ne doit pas afficher « La sauvegarde cloud est indisponible pour le moment. » Si un échec apparaît, il est dans ce bloc, avec l’étape, le code, la date et l’heure. Le bouton « Copier le diagnostic » ne doit contenir ni jeton ni mot de passe.
8. Toucher « Créer une sauvegarde cloud ». Attendre « Sauvegarde cloud créée et vérifiée. » Si le même contenu a déjà été copié, le message est « Une sauvegarde cloud identique existe déjà. »

## 3. Vérification distante et détection des doublons

9. Vérifier que la copie apparaît dans la liste, avec une date et une taille. Tant que cette ligne n’est pas visible, ne pas désinstaller Preview.
10. Toucher une seconde fois « Créer une sauvegarde cloud » sans modifier les données. Le message attendu est celui de la copie identique. La liste ne doit pas gagner une seconde copie du même contenu.
11. Toucher « Restaurer cette sauvegarde cloud », puis annuler. Les données locales de l’étape 4 restent en place.

## 4. Deuxième sauvegarde après modification

12. Relire l’étape 9. La première sauvegarde cloud doit être listée. Noter le dossier, la partie et les annotations de l’étape 4.
13. Créer un dossier de test reconnaissable, par exemple `Essai vc3`, avec une partie et une annotation. Ne pas modifier les données déjà présentes avant cette recette, sauf pour cette donnée de test.
14. Créer une seconde sauvegarde cloud. Elle doit apparaître comme une nouvelle ligne, distincte de la première.

## 5. Restauration après réinstallation

15. Relire l’étape 14. La seconde sauvegarde cloud doit être listée.
16. Désinstaller uniquement AnyChess Preview. AnyChess Dev reste installée.
17. Réinstaller la même APK Preview, vérifiée par le même SHA-256.
18. Se reconnecter au même compte. Les données locales de Preview peuvent avoir disparu, parce que la réinstallation a effacé les données de Preview.
19. Ouvrir Mes sauvegardes. Les sauvegardes cloud des étapes 9 et 14 doivent être listées.
20. Restaurer la sauvegarde de l’étape 14 et confirmer.

## 6. Comparaison des répertoires, parties et annotations

21. Vérifier que le dossier de test, sa partie et son annotation sont revenus.
22. Vérifier aussi que le dossier, la partie et les annotations notés à l’étape 12 sont revenus.

## 7. Persistance après redémarrage

23. Fermer Preview, la rouvrir, et vérifier que le dossier de test, la partie et l’annotation sont toujours là.

## 8. Interruption réseau pendant la sauvegarde et la restauration

Ces deux essais utilisent uniquement la donnée de test de l’étape 13, et seulement après les sauvegardes cloud déjà listées.

24. Couper le réseau, puis toucher « Créer une sauvegarde cloud ». L’échec doit s’afficher dans le bloc Sauvegarde cloud. Les données locales restent en place. Rétablir le réseau, puis réessayer. La sauvegarde doit alors se terminer, ou signaler une copie identique si le contenu n’a pas changé.
25. Couper le réseau pendant « Restaurer cette sauvegarde cloud », après confirmation. L’échec doit s’afficher. Les données locales présentes avant cet essai doivent rester lisibles. Rétablir le réseau.

## 9. Les données locales survivent à une restauration échouée

26. Noter le dossier de test, la partie et l’annotation encore présents après l’étape 25.
27. Lancer une restauration de la sauvegarde de l’étape 9, puis couper le réseau ou annuler si l’écran le permet avant la fin. Si la restauration échoue, rouvrir Preview et vérifier que la donnée notée à l’étape 26 est toujours là.
28. Si la restauration de l’étape 27 a réussi et a remplacé les données de test, restaurer ensuite la sauvegarde de l’étape 14, vérifiée à l’étape 15, pour retrouver la donnée de test.

## Séparation

29. Ouvrir AnyChess Dev. Les données locales de Dev sont celles laissées avant cette recette. Les sauvegardes cloud créées dans Preview n’y sont pas proposées.

Si une étape échoue, s’arrêter et noter le message affiché, ainsi que l’étape, le code et l’heure du diagnostic cloud. Ne pas réessayer une désinstallation.

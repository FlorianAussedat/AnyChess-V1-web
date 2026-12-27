# AnyChess 0.1.0 — Recette Pixel Preview vc5, lots 03 et 04

Cette recette se fait sur le Pixel 8 Pro, avec AnyChess Preview. AnyChess Dev reste installée et n’est pas désinstallée.

APK : AnyChess Preview `com.anychess.next.preview`, version `0.1.0`, versionCode `5`.
SHA embarqué : `1b35f08f217795f6c2ed7ce8223f5a05e55d9e89`.
SHA-256 de l’APK : `b3dedcb1aa1933d2b9ce50ac603d25fd7cf56d2cfdbac753beba5152a68cbc9e`.
Certificat : `93:68:95:39:C5:DF:31:60:47:0B:C5:A0:BC:D0:EF:3A:6B:E2:FA:5B:8D:29:30:36:E1:E0:E1:2E:74:35:A3:4B`.
Lien temporaire : https://scott-rocky-original-appropriations.trycloudflare.com/AnyChess-Preview-0.1.0-vc5-1b35f08f.apk

Cette APK contient le lot 03, le lot 04, le renouvellement de session, l’envoi binaire, la détection logique des sauvegardes identiques, et le journal local d’une opération cloud interrompue. Elle s’installe par-dessus la Preview vc4, avec le même paquet et le même certificat. Les données locales de la vc4 doivent rester en place. La synchronisation métier reste désactivée. Ne pas installer un fichier dont le SHA-256 diffère.

Preview et Dev sont deux applications. Les données locales de Dev ne passent pas dans Preview. Une sauvegarde cloud Preview n’apparaît pas dans Dev.

Les étapes destructives n’utilisent que des données de test, et seulement après une sauvegarde cloud déjà listée et vérifiée. La réinstallation de Preview efface seulement les données locales de Preview. Elle n’est faite qu’après l’étape 16.

Ne pas confirmer, récupérer ni supprimer `marie.beloeuvre@hotmail.com`. Le compte confirmé déjà utilisé est `marie.beloeuvre@hotmail.fr`.

Le test d’isolation des comptes de la vc4 est déjà validé. Cette recette ne le refait pas comme s’il avait échoué. Il suffit de vérifier, à l’étape 32, que Mes sauvegardes affiche la liste du compte connecté après un changement de compte.

Lot 04 reste NO-GO tant que ce cycle réel n’est pas démontré.

## 1. Mise à jour sans perte de données

1. Vérifier que le SHA-256 du fichier téléchargé correspond à celui annoncé.
2. Laisser AnyChess Dev en place.
3. Installer cette APK par-dessus la Preview vc4 déjà présente. Ne pas désinstaller Preview.
4. Ouvrir AnyChess Preview, sans Metro. Vérifier que le dossier, la partie et les annotations déjà présents sur la vc4 sont encore là.
5. Sans se déconnecter, ouvrir Mes sauvegardes. La sauvegarde locale déjà créée reste visible, avec « Sauvegarde valide ».
6. Vérifier le pseudo, la mascotte, le statut de sauvegarde locale, et la mention que la synchronisation distante est désactivée.
7. Sur une carte de sauvegarde locale, les compteurs suivent le français : `0 partie` ou `1 partie`, `1 dossier de parties`, `1 dossier d’ouverture`, `1 ligne`. Le pluriel n’apparaît qu’à partir de 2.

Si ces données manquent, s’arrêter. Ne pas créer de sauvegarde cloud et ne pas désinstaller.

## 2. Session après une longue pause

8. Laisser Preview fermée ou en arrière-plan assez longtemps pour que le jeton d’accès expire, puis rouvrir Mes sauvegardes sans se déconnecter. La liste cloud doit s’afficher, ou demander une reconnexion si le renouvellement est réellement impossible. Elle ne doit pas afficher seulement `sqlite_cloud_backup_unavailable`.
9. Si une reconnexion est demandée, se reconnecter. Les données locales de l’étape 4 restent en place.

## 3. Création réelle d’une sauvegarde cloud

10. Dans Mes sauvegardes, le bloc Sauvegarde cloud ne doit pas afficher « La sauvegarde cloud est indisponible pour le moment. » Si un échec apparaît, le diagnostic copié contient la version, le versionCode, le SHA, la variante, l’étape, la sous-étape, le code, et l’heure UTC. Il ne contient ni jeton, ni mot de passe, ni e-mail.
11. Toucher « Créer une sauvegarde cloud ». Attendre « Sauvegarde cloud créée et vérifiée. » Si le contenu restaurable n’a pas changé depuis une copie déjà listée, le message est « Une sauvegarde identique existe déjà. » La liste ne gagne alors aucune ligne.

## 4. Vérification distante et détection des doublons

12. Vérifier que la copie apparaît dans la liste, avec une date et une taille. Tant que cette ligne n’est pas visible, ne pas désinstaller Preview. Les sauvegardes vc4 déjà présentes restent listées. Elles ne sont pas supprimées.
13. Toucher une seconde fois, puis une troisième fois, « Créer une sauvegarde cloud » sans modifier les données. Le message attendu est « Une sauvegarde identique existe déjà. » La liste ne doit pas gagner une nouvelle copie du même contenu restaurable.
14. Toucher « Restaurer cette sauvegarde cloud », puis annuler. Les données locales de l’étape 4 restent en place.

## 5. Deuxième sauvegarde après modification

15. Relire l’étape 12. Noter le dossier, la partie et les annotations de l’étape 4.
16. Créer un dossier de test reconnaissable, par exemple `Essai vc5`, avec une partie et une annotation. Ne pas modifier les données déjà présentes avant cette recette, sauf pour cette donnée de test.
17. Créer une nouvelle sauvegarde cloud. Elle doit apparaître comme une nouvelle ligne, distincte des précédentes.

## 6. Restauration après réinstallation

18. Relire l’étape 17. La sauvegarde de test doit être listée.
19. Désinstaller uniquement AnyChess Preview. AnyChess Dev reste installée.
20. Réinstaller la même APK Preview, vérifiée par le même SHA-256.
21. Se reconnecter au même compte. Les données locales de Preview peuvent avoir disparu, parce que la réinstallation a effacé les données de Preview.
22. Ouvrir Mes sauvegardes. Les sauvegardes cloud des étapes 12 et 17 doivent être listées.
23. Restaurer la sauvegarde de l’étape 17 et confirmer.

## 7. Comparaison des répertoires, parties et annotations

24. Vérifier que le dossier de test, sa partie et son annotation sont revenus.
25. Vérifier aussi que le dossier, la partie et les annotations notés à l’étape 15 sont revenus.

## 8. Persistance après redémarrage

26. Fermer Preview, la rouvrir, et vérifier que le dossier de test, la partie et l’annotation sont toujours là.
27. Créer une sauvegarde cloud sans autre modification. Le message attendu est « Une sauvegarde identique existe déjà. »

## 9. Interruption réseau pendant la sauvegarde et la restauration

Ces deux essais utilisent uniquement la donnée de test de l’étape 16, et seulement après les sauvegardes cloud déjà listées.

28. Couper le réseau, puis toucher « Créer une sauvegarde cloud ». L’échec doit s’afficher dans le bloc Sauvegarde cloud, avec un code de réseau ou d’indisponibilité. Les données locales restent en place. Rétablir le réseau, puis réessayer. La sauvegarde doit alors se terminer, ou signaler une copie identique si le contenu n’a pas changé.
29. Ouvrir Mes sauvegardes, choisir une sauvegarde cloud, confirmer la restauration, puis couper le réseau pendant le téléchargement. L’application ne doit pas se fermer. Un message compréhensible doit s’afficher. Les données locales présentes avant cet essai doivent rester lisibles. Le bouton de restauration doit pouvoir être retouché après le rétablissement du réseau, sans redémarrage forcé.
30. Si l’application s’est fermée, la rouvrir. Mes sauvegardes doit proposer « Copier le diagnostic de la dernière opération » lorsque le journal indique une opération arrêtée avant la fin. Ce journal n’est pas une preuve de crash. Il ne contient ni jeton, ni mot de passe, ni e-mail, ni contenu de la base.

## 10. Les données locales survivent à une restauration échouée

31. Noter le dossier de test, la partie et l’annotation encore présents après l’étape 29.
32. Si un second compte de test est déjà disponible, se déconnecter puis se connecter à ce compte. Mes sauvegardes doit afficher les sauvegardes de ce compte, et non celles du compte précédent. Revenir ensuite au compte de la recette. Les données locales de ce compte restent celles de l’étape 31.

## Séparation

33. Ouvrir AnyChess Dev. Les données locales de Dev sont celles laissées avant cette recette. Les sauvegardes cloud créées dans Preview n’y sont pas proposées.

Si une étape échoue, s’arrêter et noter le message affiché, ainsi que l’étape, la sous-étape, le code et l’heure du diagnostic cloud. Ne pas réessayer une désinstallation.

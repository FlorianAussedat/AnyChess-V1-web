# AnyChess 0.1.0 — Recette physique de fin du lot 05

**À exécuter après le lot 05 et un nouveau GO de compilation.** Garder la vc5 sur le Pixel. Une seule mise à jour utilisateur est prévue pour 04 bis, 05B et 05C. Les essais instrumentés se déroulent séparément sur matériel de test. Aucun numéro de build réservé.

Le tag annoté `checkpoint/0.1.0-lot05b` fixe l’intégration de #269 à `981a26f8c765f0505a9723e782f4c1d701252ced`. À ce stade la synchronisation distante est désactivée et l’outbox désarmée. Le lot 05C reste à autoriser. Cette feuille ne déclenche aucune opération distante.

## Avant la mise à jour

1. Relever modèle, Android, espace libre, version, compte anonymisé et espace invité. Photographier les totaux et quelques dossiers, parties, variantes, commentaires, annotations et progressions repères. Mesurer une écriture de référence.
2. Dans chaque espace utilisé, faire une sauvegarde locale vc5, conserver une copie indépendante hors des données de l’application et vérifier sa lisibilité, sa date et sa taille. Pour un compte de test, vérifier aussi la présence d’une copie cloud vc5. Un export PGN seul ne couvre pas tout. Conserver les originaux sans les écraser. Si la récupération n’est pas assurée, suspendre la mise à jour.
3. Avant installation, vérifier sur l’APK autonome le paquet `com.anychess.next.preview`, le certificat identique à la vc5, le versionCode disponible et supérieur à 5, le SHA embarqué et le SHA-256 du fichier. Arrêter si Android ne propose pas une mise à jour.

## Pixel — parcours manuel

| Essai | Action et résultat attendu |
| --- | --- |
| P1 | Mettre à jour sur place. Ouvrir hors ligne sans Metro, comparer tous les repères après migration, fermer puis rouvrir deux fois. Aucun espace vierge, perte ou mélange de propriétaires. Confirmer le schéma 1 → 2 par diagnostic ou instrumentation. |
| P2 | Dans un espace jetable, sauvegarder deux fois à contenu constant puis modifier seulement une annotation. Vérifier la reconnaissance du doublon puis la création d’une version distincte. Ne pas exiger la même empreinte entre schémas 1 et 2. |
| P3 | Restaurer deux fois chacune des copies locales vc5 et schéma 2, puis répéter avec les copies cloud du compte de test. Comparer dossiers, annotations et totaux après chaque restauration et deux redémarrages. Mesurer durée et réactivité sur bibliothèque représentative. |
| P4 | Sur données jetables, couper le réseau pendant le transfert, le rétablir et reprendre. Interrompre aussi le processus pendant chaque type de restauration. Après deux démarrages, vérifier un état cohérent ou un blocage explicite. Changer de compte après interruption, vérifier l’isolation des données et des copies. Si la fenêtre est manquée, répéter en instrumentation. |
| P5 | Sur deux appareils de test, même compte, transférer par sauvegarde un dossier, une partie et une annotation de A vers B. Redémarrer B, modifier seulement l’annotation, revenir sur A par restauration et comparer. Vérifier qu’un autre compte ne voit aucune de ces copies. |

## Appareil instrumenté — données jetables

- Tracer les trois phases du journal cloud. Arrêter pendant l’écriture temporaire puis, séparément, après publication de `swapped`. Retrouver respectivement l’ancienne et la nouvelle famille après deux démarrages. Simuler un manque de place pendant la préparation et sur le temporaire, vérifier original lisible, diagnostic copiable et reprise après libération. Simuler l’échec de réouverture après adoption, vérifier le message et l’absence de seconde restauration.
- En local puis cloud, contrôler que la base reste physiquement intacte jusqu’à clôture du journal de fichier. Supprimer uniquement le journal de réconciliation à cette étape. Avec `.sync-required` présent, les deux ouvertures doivent être refusées sans altération. Vérifier aussi la suppression finale du marqueur sur reprise normale.
- Vérifier migration unique, refus d’une base étrangère, absence d’envoi et de nouvelles opérations en mode désarmé. Sur jeux synthétiques, répéter trois restaurations divergentes et contrôler identifiant, preuve, digest, conflits, séquences uniques, cohérence des révisions et stabilité du volume. Relever mémoire, taille du journal et durée à 1 000 et 5 000 opérations.

## Volet 05C réservé à la campagne future

Après validation du contrat et autorisation distincte, compléter les résultats attendus selon la [stratégie intégrale](lot05-strategie-tests.md). En environnement isolé, couvrir deux installations puis deux appareils, convergence, comptes distincts, pertes réseau, reprise après acquittement perdu, concurrence, suppressions et restauration. Vérifier l’absence de double application, d’écrasement silencieux et de publication destructive depuis une base vide. Mesurer temps, requêtes et octets pour 100, 1 000, 5 000 et 10 000 parties. Tant que ce volet est indisponible, le signaler non testé.

## Preuves, réserves et récupération

Les 340 tests Node SQLite/Android et 8 tests Metro rejoués sur #269 couvrent notamment migration, reprise simulée, preuves divergentes, révisions et collisions de séquences. Ils ne qualifient ni Android réel ni le futur contrat distant. Conserver les obligations des [lots 04](lot04-validation-pixel-vc5-et-audit-lot05.md), [04 bis](lot04bis-stockage.md) et [05B](lot05b-fiabilisation.md). Restent à qualifier les performances natives, le quota et la rétention. Expo Legacy ne garantit pas fsync en cas de coupure électrique. La perte simultanée du marqueur et du journal reste indétectable.

En cas d’échec, arrêter les écritures, rester hors ligne, conserver les copies et recueillir le diagnostic expurgé. Ne jamais désinstaller, effacer les données, supprimer les journaux sur le Pixel ou forcer une rétrogradation. Si l’installation est refusée, conserver la vc5. Si l’ouverture est bloquée, attendre une mise à jour corrective compatible de même signature. Tester la récupération sur un espace isolé avant toute restauration sur le Pixel, puis recompter et redémarrer deux fois.

Pour chaque essai consigner date, appareil, SHA, scénario, attendu, observé, durée, preuve anonymisée et verdict réussi / échoué / non testé. Toute perte, fuite entre comptes, duplication ou reprise incohérente bloque la qualification. Aucun scénario non exécuté ne vaut validation.

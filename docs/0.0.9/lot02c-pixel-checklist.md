# 02C · Conditions de recette sur Pixel

**Protocole préparé, aucune exécution sur téléphone dans le lot 02C métier.** La validation native reste obligatoire avant toute activation réelle. Le laboratoire Android dédié **AnyChess Storage Lab** (`com.anychess.storagelab`) est préparé séparément — voir [lot02c-storage-lab.md](lot02c-storage-lab.md) et [lot02c-storage-lab-checklist.md](lot02c-storage-lab-checklist.md). Ne jamais lever les protections dans une Preview distribuée pour réaliser cette recette.

## Préparation indépendante

- [ ] Consigner le SHA 02C, le merge #229 `6761a35ee01140b7fbeb7cde0c82b44c88d7fa91`, la variante du client de laboratoire, la version Android et la version SQLite. Utiliser un profil isolé sans compte, archive ni répertoire personnel de Florian. Interdire les connexions distantes et substituer les services par des doubles.
- [ ] Vérifier l’emplacement Expo, les droits, la taille du fichier avant ouverture et les annexes SQLite. Relever les modes de journal, synchronisation et clés étrangères. Exiger une vraie fermeture et une réouverture avec un nouveau handle.
- [ ] Préparer hors appareil les manifestes synthétiques invité, A et B. Conserver indépendamment les JSON originaux, empreintes, ordre, IDs, textes, relations, suppressions et champs inconnus. Fournir aussi une sauvegarde dont la restauration a été démontrée sur une autre fixture.
- [ ] Relever l’espace libre avant et pendant le test. Appliquer l’estimation `recommendedFreeBytes` du labo comme plancher documenté (pas comme seuil produit). Prévoir source + cible + index + journaux + marge. Ne pas remplir le disque physique. Simuler quota, ENOSPC et verrouillage par injection.
- [ ] Mesurer le pic mémoire du décodage JSON monolithique (PSS / heap JS) sur la plus grosse fixture acceptée. Si le pic menace le process Android, documenter l’échec et ne pas activer ; évaluer parse incrémental hors 02C.

## Séquence manuelle à autoriser ultérieurement

1. Vérifier le comportement par défaut sans migration et sans écriture de préparation. Simuler un démarrage hors ligne sur profils v1, v2, invité et comptes séparés. Confirmer le refus des versions futures et des propriétaires incertains.
2. Dans le laboratoire seulement, tester 0, 100, 1 000, 10 000 puis 50 000 parties si les mesures le permettent. Inclure blocs compressés, fragments historiques, PGN très long, annotations Unicode, doublons distincts, dossier parent placé après l’enfant, analyses et tombstones.
3. Interdire chaque écriture AsyncStorage puis injecter les limites CursorWindow, un bloc manquant, un JSON invalide et une lecture intermittente. Contrôler les codes anonymisés, la préservation des sources et l’absence d’envoi réseau. Distinguer fichier absent et lecture refusée.
4. Interrompre le processus avant et après réservation, dans plusieurs lots, autour du commit, à la fermeture, à la réouverture, durant les contrôles et autour du commit de publication. Enchaîner plusieurs interruptions sur la **même** migration. Effectuer deux reprises à froid par point. Comparer le curseur, les compteurs, les digests par lot et la génération visible. Confirmer l’absence de duplication.
5. Provoquer une concurrence et une bascule A → B → A, y compris pendant une lecture différée. S’assurer qu’un résultat ancien ne s’affiche pas et qu’aucun ancien dépôt ne peut écrire. Vérifier indépendamment le retour vers l’invité et les comptes stationnés.
6. Pendant `migration_lock`, tenter lecture et écriture de la clé bibliothèque via le chemin KV legacy → refus. Après publication, même contrôle. Reprendre les consommateurs autorisés uniquement via `bindLibrary` / dépôt génération. Modifier une partie en SQL, rendre la source historique inaccessible et redémarrer.
7. Mesurer durée par phase, temps de reprise et de premier rendu, PSS, mémoire JS (surtout decode JSON), gel du fil JS, E/S, volume maximal du journal et espace résiduel. Comparer les manifestes complets et contrôler integrity_check et foreign_key_check sur une copie indépendante. Conserver les sources historiques en cas d’échec.

## Critères de refus

Écart de contenu même unique, attribution ambiguë, mutation de la source, double écriture, publication incomplète, dépôt obsolète accepté, restauration non démontrée, régression inexpliquée ou budgets non approuvés interdisent l’activation. Geler l’espace concerné et conserver toutes les représentations. Aucune désinstallation, rétrogradation, purge, réinitialisation ou resynchronisation forcée.

## Passe 4 · future recette des services AnyChess isolés

**Aucune exécution autorisée par cette passe.** vc13 qualifie le moteur Storage Lab. Elle ne contient pas ces chemins. Aucun besoin de réinstaller le Lab. Ne jamais sélectionner le répertoire de données d’AnyChess ou un compte personnel.

### Avant de demander une APK de recette

- [ ] Revue indépendante des accès natifs. Garder `ANDROID_PRODUCT_REHEARSAL=false` dans les clients distribués. Préparer une cible exclusivement de recette avec identité, répertoire privé, KV préfixés et bases corpus et score synthétiques disjoints. Vérifier les refus sur client ordinaire, namespace inconnu et base sans sceau.
- [ ] Brancher une fabrique unique des stores et de la session isolée dans les écrans concernés. Aucun singleton global, fournisseur de profil ou transport réel. Préparer des comptes mémoire et une sentinelle qui échoue sur tout accès réseau.
- [ ] Préparer les écrans de statut et de reprise explicite, l’exclusion des lecteurs et écrivains concurrents de tous les moteurs, le contrôle des fichiers après redémarrage et une estimation de l’espace pour deux archives, générations, corpus stationnés et journaux SQLite.
- [ ] Faire valider la liste des échecs préexistants et les limites connues. L’autorisation de construire une APK de recette doit être distincte de toute activation.

### Séquence à exécuter ultérieurement

1. Noter SHA, variante, version Android, identités synthétiques, empreintes par document et espace disponible. Démarrer en mode avion en invité, puis ouvrir les vraies vues bibliothèque, recherche, dossiers, lecteur, analyseur et sélecteur. Vérifier qu’une erreur ne donne jamais une liste vide publiée.
2. Préparer des espaces déjà liés avec PGN annotés, variantes, analyses, score, historique mensuel, SRS et préférences distinctes. Comparer les archives v1 et v2 avant et après les éditions, vérifier les tombstones, le retour invité, A → B → A, puis un jeton expiré. Retarder une lecture et une écriture de A jusqu’au retour à A. Elles doivent être refusées.
3. Restaurer avec une sauvegarde de sécurité confirmée. Arrêter le processus Android à chaque point contrôlé dans des essais distincts, après préparation, lot validé, publication SQL, écriture KV, commit du score, puis décision finale. Consigner le changement de PID et le curseur à la reprise. Après publication seule, les écrans doivent encore rester bloqués.
4. Rouvrir sans jeton, lire l’état, reprendre explicitement, fermer et relire indépendamment. Contrôler digests, relations, contenu et ordre, projections, compteurs, score, absence de doublons et de source réécrite, `integrity_check` et `foreign_key_check`. Refaire la coupure pendant une transition de compte.
5. Injecter sur copies de travail un segment manquant, une archive altérée, un conflit de préférence et de score, une lecture native impossible et un budget disque insuffisant. Conserver preuves et sauvegardes. Mesurer durée, mémoire observée et croissance disque par édition. Aucune réussite partielle, aucune synchronisation et aucun nettoyage.

Un écart de propriétaire, un accès au stockage distribué, une perte de champ, une reprise ambiguë ou un envoi réseau arrête la recette. Conserver les fichiers isolés pour analyse.

## Passe 5 · préparation sans APK

Voir [lot02c-android-rehearsal.md](lot02c-android-rehearsal.md). Checklist logicielle initiale ; à l’époque package Expo / écrans / frontiers encore ouverts. `ANDROID_PRODUCT_REHEARSAL=false`. Verdict B historique.

## Passe 6 · prêt logiciel, APK sur accord uniquement

Voir [lot02c-android-rehearsal.md](lot02c-android-rehearsal.md) et [rapport](lot02c-readiness-report.md). **Verdict A** : config Expo `rehearsal`, injection écrans, gates score/prefs et harnais physiques sont en place sous Node. **Ne pas construire l’APK** tant que Florian n’a pas donné son accord explicite.

### Après accord et install (à exécuter plus tard)

- [ ] Mode avion ; confirmer package `com.anychess.storage.rehearsal` et absence de secrets.
- [ ] Boot : bibliothèque synthétique visible dans les écrans parties / import / sélecteur.
- [ ] Armer chaque frontier ; force-stop Android ; rouvrir ; comparer `verifyIndependentlyAfterReopen` et digests.
- [ ] Pendant restore exclusive : écriture score / préférences refusée.
- [ ] Exporter le rapport anonymisé ; aucun envoi réseau.
